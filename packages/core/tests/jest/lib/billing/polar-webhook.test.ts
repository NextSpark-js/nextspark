/**
 * The Polar webhook against a real PostgreSQL with core's migrations (#755, #803). The bodies are Polar's own, in its
 * wire format, signed with the secret; only the calls to Polar's API are mocked.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { Client } from 'pg'
import { HAS_POSTGRES, startCluster, type ThrowawayCluster } from '../../../support/throwaway-postgres'

const plan = (slug: string, type: string) => ({
  slug, name: slug, type, visibility: 'public', price: { monthly: 1000, yearly: 10000 }, features: [], limits: {},
  ...(type === 'paid' && { providerPriceIds: { monthly: `prod_${slug}_m`, yearly: `prod_${slug}_y` } }),
})
jest.mock('@nextsparkjs/registries/billing-registry', () => ({
  BILLING_REGISTRY: { provider: 'polar', currency: 'usd', defaultPlan: 'free', plans: [], limits: {}, features: {} },
}))

const mockSubscriptionGet = jest.fn()
jest.mock('@polar-sh/sdk', () => ({ Polar: jest.fn(() => ({ subscriptions: { get: mockSubscriptionGet } })) }))

const CORE = path.resolve(__dirname, '../../../..')
const SECRET = 'polar_whs_test'
const T0 = Date.parse('2026-12-01T10:00:00Z')
/** Polar's clock, in minutes. */
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString()

const customer = {
  id: 'cus_1', created_at: at(0), modified_at: null, metadata: {}, external_id: 'ext-1', email: 'a@example.test', email_verified: true,
  name: 'A', billing_address: null, tax_id: null, organization_id: 'org', deleted_at: null, avatar_url: 'https://example.test/a.png',
}
const product = {
  id: 'prod', created_at: at(0), modified_at: null, trial_interval: null, trial_interval_count: null, name: 'P', description: null, visibility: 'public',
  recurring_interval: 'month', recurring_interval_count: 1, is_recurring: true, is_archived: false, organization_id: 'org', metadata: {}, prices: [], benefits: [],
  medias: [], attached_custom_fields: [],
}
type Wire = Record<string, unknown>
const subscription = (id: string, teamId: string | null, over: Wire = {}): Wire => ({
  id, created_at: at(0), modified_at: null, amount: 1000, currency: 'usd', recurring_interval: 'month', recurring_interval_count: 1, status: 'active',
  current_period_start: at(0), current_period_end: '2027-01-01T10:00:00.000Z', trial_start: null, trial_end: null, cancel_at_period_end: false, canceled_at: null,
  started_at: at(0), ends_at: null, ended_at: null, customer_id: 'cus_1', product_id: 'prod_pro_m', discount_id: null, checkout_id: 'co_1',
  customer_cancellation_reason: null, customer_cancellation_comment: null, metadata: teamId ? { teamId, planSlug: 'pro', billingPeriod: 'monthly' } : {},
  customer, product, discount: null, prices: [], meters: [], ...over,
})
const order = (id: string, over: Wire = {}): Wire => ({
  id, created_at: at(0), modified_at: null, status: 'paid', paid: true, subtotal_amount: 1000, discount_amount: 0, net_amount: 1000, tax_amount: 210, total_amount: 1210,
  applied_balance_amount: 0, due_amount: 1210, refunded_amount: 0, refunded_tax_amount: 0, currency: 'usd', billing_reason: 'purchase', billing_name: null,
  billing_address: null, invoice_number: 'I-1', is_invoice_generated: false, customer_id: 'cus_1', product_id: 'prod', discount_id: null, subscription_id: null,
  checkout_id: null, metadata: {}, platform_fee_amount: 0, platform_fee_currency: null, customer, user_id: 'u', product, discount: null, subscription: null, items: [],
  description: 'd', ...over,
})

const describeWithPostgres = HAS_POSTGRES ? describe : describe.skip

describeWithPostgres('Polar webhook', () => {
  let cluster: ThrowawayCluster
  let db: Client
  let createHandler: typeof import('@nextsparkjs/core/routes/_internal/polar-webhook').createPolarWebhookHandler
  let cancel: jest.SpyInstance
  let subscriptionAtPolar: jest.Mock
  const onOneTimePaymentCompleted = jest.fn(async (..._args: unknown[]) => {})
  let deliveries = 0

  /** Sends one signed delivery; the same `id` is Polar's retry of one event. */
  async function send(type: string, data: Wire, id = `evt_${++deliveries}`) {
    const body = JSON.stringify({ type, timestamp: at(0), data })
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = `v1,${createHmac('sha256', SECRET).update(`${id}.${timestamp}.${body}`).digest('base64')}`
    const headers = new Map(Object.entries({ 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature }))
    const response = await createHandler(async () => ({ onOneTimePaymentCompleted }))({ text: async () => body, headers } as never)
    return response.status
  }
  const rows = async (teamId: string) => (await db.query(
    `SELECT s.status, s."externalSubscriptionId" AS sub, s."externalCustomerId" AS customer, s."cancelAtPeriodEnd" AS ending, s."canceledAt" IS NOT NULL AS canceled,
            s."billingInterval" AS every, s."currentPeriodEnd" AS until, p.slug
     FROM subscriptions s JOIN plans p ON p.id = s."planId" WHERE s."teamId" = $1 ORDER BY s."createdAt"`, [teamId])).rows
  const live = async (teamId: string) => (await rows(teamId)).filter(row => ['active', 'trialing', 'past_due'].includes(row.status))

  let teams = 0
  /** A team on the free plan, as every new one. */
  async function newTeam() {
    const id = `team-${++teams}`
    await db.query(`INSERT INTO teams (id, name, slug, "ownerId") VALUES ($1, $1, $1, 'u1')`, [id])
    await db.query(`INSERT INTO subscriptions ("teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd") VALUES ($1, 'plan-free', 'active', now(), now() + interval '100 years')`, [id])
    return id
  }

  beforeAll(async () => {
    const { BILLING_REGISTRY } = require('@nextsparkjs/registries/billing-registry')
    BILLING_REGISTRY.plans.push(plan('free', 'free'), plan('pro', 'paid'), plan('business', 'paid'))
    cluster = await startCluster('polar-webhook-pg')
    const url = `postgresql://owner@127.0.0.1:${cluster.port}/postgres?sslmode=disable`
    db = new Client({ connectionString: url })
    db.on('error', () => {})
    await db.connect()
    for (const file of fs.readdirSync(path.join(CORE, 'migrations')).filter(f => f.endsWith('.sql') && f !== '090_sample_data.sql').sort()) {
      await db.query(fs.readFileSync(path.join(CORE, 'migrations', file), 'utf8'))
    }
    await db.query(`
      INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('u1', 'u1@example.test', 'U1', 'member', true);
      INSERT INTO plans (id, slug, name, type) VALUES ('plan-free', 'free', 'Free', 'free') ON CONFLICT (slug) DO UPDATE SET id = 'plan-free', type = 'free';
    `)
    process.env.DATABASE_URL = url
    delete process.env.DATABASE_SERVICE_URL
    process.env.POLAR_WEBHOOK_SECRET = SECRET
    process.env.POLAR_ACCESS_TOKEN = 'polar_test'
    createHandler = require('@nextsparkjs/core/routes/_internal/polar-webhook').createPolarWebhookHandler
    const { PolarGateway } = require('@nextsparkjs/core/lib/billing/gateways/polar')
    cancel = jest.spyOn(PolarGateway.prototype, 'cancelSubscriptionImmediately').mockResolvedValue({} as never)
    subscriptionAtPolar = mockSubscriptionGet.mockRejectedValue(new Error('not expected'))
    for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {})
  }, 120000)
  afterAll(async () => {
    await require('@nextsparkjs/core/lib/db').pool.end()
    await db?.end()
    cluster?.stop()
    delete process.env.POLAR_WEBHOOK_SECRET
    delete process.env.POLAR_ACCESS_TOKEN
  })
  beforeEach(() => { cancel.mockClear(); subscriptionAtPolar.mockClear(); onOneTimePaymentCompleted.mockClear() })

  test.each([
    ['created first', ['subscription.created', 'subscription.active', 'subscription.updated']],
    ['created last', ['subscription.updated', 'subscription.active', 'subscription.created']],
  ])('a purchase leaves the team its plan and the subscription id, %s', async (_name, types) => {
    const team = await newTeam()
    const id = `sub_${team}`
    for (const type of types) expect(await send(type, subscription(id, team))).toBe(200)
    expect(await rows(team)).toMatchObject([{ status: 'active', sub: id, customer: 'cus_1', slug: 'pro', every: 'monthly', until: new Date('2027-01-01T10:00:00Z') }])
  })

  test('nothing is given while the first payment is not in', async () => {
    const team = await newTeam()
    expect(await send('subscription.created', subscription('sub_wait', team, { status: 'incomplete' }))).toBe(200)
    expect(await rows(team)).toMatchObject([{ status: 'active', sub: null, slug: 'free' }])
    expect(await send('subscription.active', subscription('sub_wait', team, { modified_at: at(5) }))).toBe(200)
    expect(await rows(team)).toMatchObject([{ status: 'active', sub: 'sub_wait', slug: 'pro' }])
  })

  describe('a cancellation', () => {
    const scheduled = { modified_at: at(10), cancel_at_period_end: true, canceled_at: at(10), ends_at: '2027-01-01T10:00:00Z' }
    const over = { ...scheduled, modified_at: at(20), status: 'canceled', ended_at: at(20) }

    test('keeps the plan until the paid period ends, and then the team is on the free one', async () => {
      const team = await newTeam()
      await send('subscription.created', subscription('sub_c1', team))
      for (const type of ['subscription.updated', 'subscription.canceled']) await send(type, subscription('sub_c1', team, scheduled))
      expect(await rows(team)).toMatchObject([{ status: 'active', ending: true, canceled: true, slug: 'pro' }])
      for (const type of ['subscription.updated', 'subscription.revoked']) await send(type, subscription('sub_c1', team, over))
      expect(await rows(team)).toMatchObject([{ status: 'canceled', sub: 'sub_c1', ending: false }, { status: 'active', sub: null, slug: 'free' }])
      // the events of the cancellation, late: they change nothing
      for (const type of ['subscription.updated', 'subscription.canceled']) expect(await send(type, subscription('sub_c1', team, scheduled))).toBe(200)
      expect(await live(team)).toMatchObject([{ slug: 'free' }])
      // and the team can buy again
      await send('subscription.created', subscription('sub_c1b', team, { created_at: at(30) }))
      expect(await live(team)).toMatchObject([{ sub: 'sub_c1b', slug: 'pro' }])
      expect(cancel).not.toHaveBeenCalled()
    })

    test('taken back leaves it as it was', async () => {
      const team = await newTeam()
      await send('subscription.created', subscription('sub_c2', team))
      await send('subscription.canceled', subscription('sub_c2', team, scheduled))
      await send('subscription.uncanceled', subscription('sub_c2', team, { modified_at: at(11) }))
      expect(await rows(team)).toMatchObject([{ status: 'active', ending: false, canceled: false }])
    })

    test('of a team that was canceled too early before the fix ends on the free plan', async () => {
      const team = await newTeam()
      await db.query(`UPDATE subscriptions SET status = 'canceled', "externalSubscriptionId" = 'sub_c3', "paymentProvider" = 'polar' WHERE "teamId" = $1`, [team])
      await send('subscription.updated', subscription('sub_c3', team, scheduled))
      expect(await live(team)).toMatchObject([{ sub: 'sub_c3', ending: true, slug: 'pro' }])
      await send('subscription.revoked', subscription('sub_c3', team, over))
      expect(await live(team)).toMatchObject([{ slug: 'free' }])
    })
  })

  test('a plan change in the portal changes the plan and the interval; a product that is no plan does not', async () => {
    const team = await newTeam()
    await send('subscription.created', subscription('sub_p', team))
    await send('subscription.updated', subscription('sub_p', team, { modified_at: at(5), product_id: 'prod_business_y' }))
    expect(await rows(team)).toMatchObject([{ slug: 'business', every: 'yearly' }])
    await send('subscription.updated', subscription('sub_p', team, { modified_at: at(6), product_id: 'prod_other' }))
    expect(await rows(team)).toMatchObject([{ slug: 'business', every: 'yearly', status: 'active' }])
    // the change of plan arrives before an older renewal
    await send('subscription.updated', subscription('sub_p', team, { modified_at: at(4) }))
    expect(await rows(team)).toMatchObject([{ slug: 'business' }])
  })

  test('a failed payment is past_due; without payment the team is on the free plan, and a late payment brings it back', async () => {
    const team = await newTeam()
    await send('subscription.created', subscription('sub_f', team))
    await send('subscription.updated', subscription('sub_f', team, { modified_at: at(5), status: 'past_due' }))
    expect(await rows(team)).toMatchObject([{ status: 'past_due', slug: 'pro' }])
    await send('subscription.revoked', subscription('sub_f', team, { modified_at: at(6), status: 'unpaid' }))
    expect(await live(team)).toMatchObject([{ slug: 'free' }])
    // still not paid: the free plan stays
    await send('subscription.updated', subscription('sub_f', team, { modified_at: at(7), status: 'past_due' }))
    expect(await live(team)).toMatchObject([{ slug: 'free' }])
    expect(await send('subscription.active', subscription('sub_f', team, { modified_at: at(8) }))).toBe(200)
    expect(await live(team)).toMatchObject([{ sub: 'sub_f', slug: 'pro' }])
  })

  test('a second subscription of the team is canceled at Polar, and the first stays', async () => {
    const team = await newTeam()
    await Promise.all(['sub_two_a', 'sub_two_b'].map(id => send('subscription.created', subscription(id, team))))
    const [kept, ...rest] = await live(team)
    expect(rest).toEqual([])
    expect(cancel.mock.calls).toEqual([[kept.sub === 'sub_two_a' ? 'sub_two_b' : 'sub_two_a']])
  })

  test('two teams of one customer do not touch each other', async () => {
    const [one, two] = [await newTeam(), await newTeam()]
    await send('subscription.created', subscription('sub_one', one))
    await db.query(`UPDATE subscriptions SET "externalSubscriptionId" = NULL WHERE "teamId" = $1`, [one])
    await send('subscription.created', subscription('sub_two', two))
    expect((await rows(one))[0].sub).toBeNull()
    // and the row that had lost its id gets it back with the next event
    await send('subscription.updated', subscription('sub_one', one, { modified_at: at(5) }))
    expect((await rows(one))[0].sub).toBe('sub_one')
  })

  test('a subscription that names no team, or no plan, is neither applied nor canceled', async () => {
    const team = await newTeam()
    expect(await send('subscription.created', subscription('sub_n1', null))).toBe(200)
    expect(await send('subscription.created', subscription('sub_n2', team, { product_id: 'prod_other', metadata: { teamId: team } }))).toBe(200)
    expect(await rows(team)).toMatchObject([{ sub: null, slug: 'free' }])
    expect(cancel).not.toHaveBeenCalled()
  })

  describe('payments', () => {
    const payments = async (team: string) => (await db.query(
      `SELECT e.amount FROM billing_events e JOIN subscriptions s ON s.id = e."subscriptionId" WHERE s."teamId" = $1`, [team])).rows

    test('one of a subscription is recorded once with what was charged, also when it arrives first', async () => {
      const team = await newTeam()
      const paid = order('ord_s', { subscription_id: 'sub_o', billing_reason: 'subscription_create', metadata: { teamId: team, planSlug: 'pro' } })
      expect(await send('order.paid', paid, 'evt_order_retry')).toBe(200)
      expect(await rows(team)).toMatchObject([{ slug: 'free', sub: null }])
      await send('subscription.created', subscription('sub_o', team))
      // Polar's retry of the same event
      expect(await send('order.paid', paid, 'evt_order_retry')).toBe(200)
      expect(await payments(team)).toEqual([{ amount: 1210 }])
    })

    test('a one-time purchase reaches the project once, and the subscription of the team stays as it was', async () => {
      const team = await newTeam()
      await send('subscription.created', subscription('sub_k', team))
      const before = await rows(team)
      const pack = order('ord_pack', { metadata: { teamId: team, type: 'credit_pack' } })
      for (let i = 0; i < 2; i++) expect(await send('order.paid', pack, 'evt_pack_retry')).toBe(200)
      expect(onOneTimePaymentCompleted.mock.calls).toEqual([[expect.objectContaining({ id: 'ord_pack', amount: 1210, externalCustomerId: 'ext-1' }), { teamId: team, userId: '' }]])
      expect(await rows(team)).toEqual(before)
    })
  })

  describe('a subscription that is live again after it ended', () => {
    const ended = { modified_at: at(10), status: 'canceled', ended_at: at(10) }
    test('takes its plan back from the free one', async () => {
      const team = await newTeam()
      await send('subscription.created', subscription('sub_r1', team))
      await send('subscription.revoked', subscription('sub_r1', team, ended))
      expect(await send('subscription.active', subscription('sub_r1', team, { modified_at: at(20) }))).toBe(200)
      expect(await live(team)).toMatchObject([{ sub: 'sub_r1', slug: 'pro', canceled: false }])
    })
    test('also when its payment is late', async () => {
      const team = await newTeam()
      await send('subscription.created', subscription('sub_r0', team))
      await send('subscription.revoked', subscription('sub_r0', team, ended))
      expect(await send('subscription.updated', subscription('sub_r0', team, { modified_at: at(20), status: 'past_due' }))).toBe(200)
      expect(await live(team)).toMatchObject([{ sub: 'sub_r0', status: 'past_due' }])
    })
    test('is a second one when the team pays another since', async () => {
      const team = await newTeam()
      await send('subscription.created', subscription('sub_r2', team))
      await send('subscription.revoked', subscription('sub_r2', team, ended))
      await send('subscription.created', subscription('sub_r3', team, { created_at: at(15) }))
      expect(await send('subscription.active', subscription('sub_r2', team, { modified_at: at(20) }))).toBe(200)
      expect(await live(team)).toMatchObject([{ sub: 'sub_r3' }])
      expect(cancel.mock.calls).toEqual([['sub_r2']])
    })
  })

  test.each(['paused', 'trial_ended'])('a subscription %s at Polar gives no paid plan until it is paid again', async status => {
    const team = await newTeam()
    await send('subscription.created', subscription(`sub_${status}`, team))
    expect(await send('subscription.updated', subscription(`sub_${status}`, team, { modified_at: at(5), status }))).toBe(200)
    expect((await live(team)).filter(row => row.slug !== 'free')).toEqual([])
    expect(await send('subscription.updated', subscription(`sub_${status}`, team, { modified_at: at(6) }))).toBe(200)
    expect(await live(team)).toMatchObject([{ sub: `sub_${status}`, slug: 'pro' }])
  })

  test('a status core does not know changes nothing', async () => {
    const team = await newTeam()
    await send('subscription.created', subscription('sub_u', team))
    expect(await send('subscription.updated', subscription('sub_u', team, { modified_at: at(5), status: 'another' }))).toBe(200)
    expect(await live(team)).toMatchObject([{ sub: 'sub_u', status: 'active' }])
  })

  test('a plan nobody knows does not take the row of the one the team pays', async () => {
    const team = await newTeam()
    await send('subscription.created', subscription('sub_good', team))
    expect(await send('subscription.created', subscription('sub_seats', team, { product_id: 'prod_other', metadata: { teamId: team, planSlug: 'seats' } }))).toBe(200)
    expect(await send('subscription.updated', subscription('sub_good', team, { modified_at: at(5) }))).toBe(200)
    expect(await live(team)).toMatchObject([{ sub: 'sub_good', slug: 'pro' }])
    expect(cancel).not.toHaveBeenCalled()
  })

  test('two first events at once leave the newest state', async () => {
    for (let i = 0; i < 5; i++) {
      const team = await newTeam()
      await Promise.all([
        send('subscription.updated', subscription(`sub_at_once_${i}`, team, { modified_at: at(9), cancel_at_period_end: true, canceled_at: at(9) })),
        send('subscription.created', subscription(`sub_at_once_${i}`, team)),
      ])
      expect(await live(team)).toMatchObject([{ sub: `sub_at_once_${i}`, ending: true }])
    }
  })

  describe('rows an earlier version left', () => {
    /** The team's row as it was before: paid with Polar, with the subscription id it had, or none. */
    async function oldRow(sub: string | null) {
      const team = await newTeam()
      await db.query(`UPDATE subscriptions SET "planId" = (SELECT id FROM plans WHERE slug = 'pro'), "paymentProvider" = 'polar', "externalCustomerId" = 'cus_1', "externalSubscriptionId" = $2 WHERE "teamId" = $1`, [team, sub])
      return team
    }

    test('without the id: the end of the subscription ends it', async () => {
      const team = await oldRow(null)
      await send('subscription.revoked', subscription('sub_old1', team, { modified_at: at(5), status: 'canceled', customer_id: 'cus_other' }))
      expect(await live(team)).toMatchObject([{ slug: 'pro' }])
      await send('subscription.revoked', subscription('sub_old1', team, { modified_at: at(5), status: 'canceled' }))
      expect(await live(team)).toMatchObject([{ slug: 'free' }])
    })

    test.each([['on both teams', true], ['on the wrong team only', false]])('with the subscription of another team %s: neither is canceled', async (_name, both) => {
      const [ours, theirs] = [`sub_ours_${both}`, `sub_theirs_${both}`]
      const other = await oldRow(both ? theirs : null)
      const team = await oldRow(theirs)
      subscriptionAtPolar.mockResolvedValueOnce({ status: 'active', metadata: { teamId: other } })
      expect(await send('subscription.updated', subscription(ours, team, { modified_at: at(5) }))).toBe(200)
      expect(await send('subscription.updated', subscription(theirs, other, { modified_at: at(6) }))).toBe(200)
      expect([(await live(team))[0].sub, (await live(other))[0].sub]).toEqual([ours, theirs])
      await send('subscription.revoked', subscription(theirs, other, { modified_at: at(7), status: 'canceled' }))
      expect([(await live(team))[0].slug, (await live(other))[0].slug]).toEqual(['pro', 'free'])
      expect(cancel).not.toHaveBeenCalled()
    })

    test('the event of the other team first gives each its own', async () => {
      const [team, other] = [await oldRow('sub_b'), await oldRow(null)]
      await send('subscription.updated', subscription('sub_b', other, { modified_at: at(5) }))
      await send('subscription.updated', subscription('sub_a', team, { modified_at: at(6) }))
      expect([(await live(team))[0].sub, (await live(other))[0].sub]).toEqual(['sub_a', 'sub_b'])
      expect(subscriptionAtPolar).not.toHaveBeenCalledWith({ id: 'sub_b' })
      expect(cancel).not.toHaveBeenCalled()
    })

    test('the end of its own, while it holds the one of another team', async () => {
      const team = await oldRow('sub_not_ours')
      subscriptionAtPolar.mockResolvedValueOnce({ status: 'active', metadata: { teamId: 'another' } })
      await send('subscription.revoked', subscription('sub_ours_ended', team, { modified_at: at(5), status: 'canceled' }))
      expect(await live(team)).toMatchObject([{ slug: 'free' }])
    })

    test('a 404 that is not about the subscription keeps it, and Polar sends the event again', async () => {
      const team = await oldRow('sub_kept_404')
      subscriptionAtPolar.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 404 }))
      expect(await send('subscription.created', subscription('sub_404_new', team))).toBe(500)
      expect(await live(team)).toMatchObject([{ sub: 'sub_kept_404' }])
    })

    test.each([
      ['over, in a status the SDK does not know', (team: string) => ({ rawValue: { status: 'trial_ended', metadata: { teamId: team } } })],
      ['gone', () => ({ statusCode: 404, error: 'ResourceNotFound' })],
    ])('with one that is %s: a new purchase is applied', async (name, answer) => {
      const [team, id] = [await oldRow(`sub_stale_${name}`), `sub_bought_${name}`]
      subscriptionAtPolar.mockRejectedValueOnce(Object.assign(new Error('x'), answer(team)))
      expect(await send('subscription.created', subscription(id, team))).toBe(200)
      expect(await live(team)).toMatchObject([{ sub: id }])
      expect(cancel).not.toHaveBeenCalled()
    })

    test('with its own subscription: a second one is still canceled', async () => {
      const team = await oldRow('sub_first')
      subscriptionAtPolar.mockResolvedValueOnce({ status: 'active', metadata: { teamId: team } })
      expect(await send('subscription.created', subscription('sub_later', team))).toBe(200)
      expect(await live(team)).toMatchObject([{ sub: 'sub_first' }])
      expect(cancel.mock.calls).toEqual([['sub_later']])
    })
  })

  test('an event type core does not know is answered 200, and a wrong signature 400', async () => {
    expect(await send('subscription.cycled', { id: 'x' })).toBe(200)
    process.env.POLAR_WEBHOOK_SECRET = 'another'
    try { expect(await send('subscription.cycled', { id: 'x' })).toBe(400) } finally { process.env.POLAR_WEBHOOK_SECRET = SECRET }
  })
})
