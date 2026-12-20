/**
 * Stripe webhook with the pinned `2025-08-27.basil` API (#737) against a real PostgreSQL with core's migrations.
 * In basil the subscription of an invoice is at `invoice.parent.subscription_details.subscription` and the period
 * of a subscription is on its items. Each event is posted in the basil shape and in the pre-basil shape, and the
 * test asserts the subscription row and the persisted invoice.
 *
 * Only the signature check is mocked (it returns the posted event). The test starts a throwaway cluster with
 * initdb and pg_ctl, and is skipped when they are not on the PATH.
 */
import fs from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import { HAS_POSTGRES, startCluster, type ThrowawayCluster } from '../../../support/throwaway-postgres'

jest.mock('@nextsparkjs/core/lib/billing/gateways/factory', () => ({
  getBillingGateway: async () => ({ verifyWebhookSignature: (payload: string) => JSON.parse(payload) }),
}))

const CORE = path.resolve(__dirname, '../../../..')
const describeWithPostgres = HAS_POSTGRES ? describe : describe.skip

function stripeRequest(event: object) {
  const map = new Map([['stripe-signature', 'sig']])
  return {
    text: async () => JSON.stringify(event),
    headers: { get: (name: string) => map.get(name) ?? null, forEach: (fn: (v: string, k: string) => void) => map.forEach(fn) },
  } as never
}

const PERIOD_START = 1_800_000_000 // 2027-01-15
const PERIOD_END = 1_802_592_000 // 30 days later
const epoch = (d: unknown) => Math.floor(new Date(d as string).getTime() / 1000)

describeWithPostgres('Stripe webhook: basil and pre-basil payload shapes (#737)', () => {
  let cluster: ThrowawayCluster
  let db: Client
  let handleStripeWebhook: typeof import('@nextsparkjs/core/lib/billing/stripe-webhook').handleStripeWebhook
  let closePool: () => Promise<void>

  beforeAll(async () => {
    cluster = await startCluster('stripe-basil-pg')
    const url = `postgresql://owner@127.0.0.1:${cluster.port}/postgres?sslmode=disable`
    db = new Client({ connectionString: url })
    db.on('error', () => {})
    await db.connect()
    for (const file of fs.readdirSync(path.join(CORE, 'migrations')).filter(f => f.endsWith('.sql') && f !== '090_sample_data.sql').sort()) {
      await db.query(fs.readFileSync(path.join(CORE, 'migrations', file), 'utf8'))
    }
    await db.query(`
      INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('u1', 'u1@example.test', 'U1', 'member', true);
      INSERT INTO plans (id, slug, name) VALUES ('plan-1', 'pro', 'Pro');
    `)
    for (const n of [1, 2, 3, 4, 5, 6]) {
      await db.query(`INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-${n}', 'Team ${n}', 'team-${n}', 'u1')`)
      await db.query(
        `INSERT INTO subscriptions (id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "externalSubscriptionId")
         VALUES ('sub-${n}', 'team-${n}', 'plan-1', 'active', now(), now() + interval '100 years', 'sub_basil_${n}')`
      )
    }
    process.env.DATABASE_URL = url
    delete process.env.DATABASE_SERVICE_URL
    handleStripeWebhook = require('@nextsparkjs/core/lib/billing/stripe-webhook').handleStripeWebhook
    closePool = () => require('@nextsparkjs/core/lib/db').pool.end()
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
  }, 120000)

  afterAll(async () => {
    await closePool?.()
    await db?.end()
    cluster?.stop()
  })

  const subscription = async (id: string) =>
    (await db.query(`SELECT status, "currentPeriodStart", "currentPeriodEnd", "cancelAtPeriodEnd" FROM subscriptions WHERE id = $1`, [id])).rows[0]
  const invoicesOf = async (teamId: string) =>
    (await db.query(`SELECT "invoiceNumber", status, amount, currency FROM invoices WHERE "teamId" = $1`, [teamId])).rows

  const line = { period: { start: PERIOD_START, end: PERIOD_END } }
  const baseInvoice = (number: string) => ({
    id: `in_${number}`, number, total: 2500, currency: 'usd', created: PERIOD_START,
    invoice_pdf: 'https://stripe.test/pdf', lines: { data: [line] },
  })
  /** basil: the subscription is under parent.subscription_details */
  const basilInvoice = (number: string, sub: string | { id: string }) => ({
    ...baseInvoice(number),
    parent: { type: 'subscription_details', subscription_details: { subscription: sub } },
  })
  /** pre-basil: the subscription is on the invoice itself */
  const oldInvoice = (number: string, sub: string) => ({ ...baseInvoice(number), subscription: sub })

  const post = async (id: string, type: string, object: object) => {
    const response = await handleStripeWebhook(stripeRequest({ id, type, data: { object } }))
    expect(response.status).toBe(200)
  }

  test.each([
    ['basil', 'sub_basil_1', 'team-1', () => basilInvoice('INV-B-PAID', 'sub_basil_1')],
    ['basil, subscription as an object', 'sub_basil_2', 'team-2', () => basilInvoice('INV-BO-PAID', { id: 'sub_basil_2' })],
    ['pre-basil', 'sub_basil_3', 'team-3', () => oldInvoice('INV-O-PAID', 'sub_basil_3')],
  ])('invoice.paid, %s shape: subscription is active with the invoice period and the invoice is stored', async (shape, _sub, teamId, make) => {
    await db.query(`UPDATE subscriptions SET status = 'past_due' WHERE "teamId" = $1`, [teamId])
    const invoice = make()
    await post(`evt_paid_${shape}`, 'invoice.paid', invoice)

    const sub = await subscription(`sub-${teamId.slice(-1)}`)
    expect(sub.status).toBe('active')
    expect(epoch(sub.currentPeriodEnd)).toBe(PERIOD_END)
    expect(epoch(sub.currentPeriodStart)).toBe(PERIOD_START)
    expect(await invoicesOf(teamId)).toEqual([
      { invoiceNumber: invoice.number, status: 'paid', amount: '25.00', currency: 'USD' },
    ])
  })

  test.each([
    ['basil', 'team-4', () => basilInvoice('INV-B-FAILED', 'sub_basil_4')],
    ['pre-basil', 'team-5', () => oldInvoice('INV-O-FAILED', 'sub_basil_5')],
  ])('invoice.payment_failed, %s shape: subscription is past_due and the invoice is stored as failed', async (shape, teamId, make) => {
    const invoice = make()
    await post(`evt_failed_${shape}`, 'invoice.payment_failed', invoice)

    expect((await subscription(`sub-${teamId.slice(-1)}`)).status).toBe('past_due')
    expect(await invoicesOf(teamId)).toEqual([
      { invoiceNumber: invoice.number, status: 'failed', amount: '25.00', currency: 'USD' },
    ])
  })

  test('invoice.payment_failed finds the subscription on a line when the invoice carries it nowhere else', async () => {
    const invoice = {
      ...baseInvoice('INV-LINE-FAILED'),
      lines: { data: [line, { ...line, parent: { type: 'subscription_item_details', subscription_item_details: { subscription: 'sub_basil_6' } } }] },
    }
    await post('evt_failed_line', 'invoice.payment_failed', invoice)

    expect((await subscription('sub-6')).status).toBe('past_due')
    expect((await invoicesOf('team-6')).map(i => i.invoiceNumber)).toEqual(['INV-LINE-FAILED'])
  })

  test.each([
    ['basil', 'sub_basil_1', { items: { data: [{ price: { id: 'price_x' }, current_period_start: PERIOD_START, current_period_end: PERIOD_END }] } }],
    ['pre-basil', 'sub_basil_2', { current_period_start: PERIOD_START, current_period_end: PERIOD_END, items: { data: [{ price: { id: 'price_x' } }] } }],
  ])('customer.subscription.updated, %s shape: status and currentPeriodEnd are updated', async (shape, externalId, periods) => {
    await post(`evt_upd_${shape}`, 'customer.subscription.updated', {
      id: externalId, status: 'active', cancel_at_period_end: true, ...periods,
    })

    const sub = await subscription(`sub-${externalId.slice(-1)}`)
    expect(epoch(sub.currentPeriodEnd)).toBe(PERIOD_END)
    expect(sub.cancelAtPeriodEnd).toBe(true)
    expect(sub.status).toBe('active')
  })
})
