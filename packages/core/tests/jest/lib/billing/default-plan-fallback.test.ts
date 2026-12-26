/**
 * #739: a team that loses its paid plan falls back to `billingConfig.defaultPlan`, against a real PostgreSQL with
 * core's migrations. `customer.subscription.deleted` (signed event through the webhook handler) and the two expiry
 * jobs (trial end, past_due grace period) leave the team on the default plan with a real subscription row, and
 * `fallbackToDefaultPlan` is idempotent and respects the unique index of live subscriptions. In the `paid` model
 * (`defaultPlan: null`) a team without payment has no plan and nothing is created.
 *
 * Only the signature check is mocked. The test starts a throwaway cluster with initdb and pg_ctl.
 */
import fs from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import type { Subscription } from '@nextsparkjs/core/lib/billing/types'
import { HAS_POSTGRES, startCluster, type ThrowawayCluster } from '../../../support/throwaway-postgres'

const mockCancel = jest.fn(async (_id: string) => ({}))
jest.mock('@nextsparkjs/core/lib/billing/gateways/factory', () => ({
  getBillingGateway: async () => ({ verifyWebhookSignature: (payload: string) => JSON.parse(payload), cancelSubscriptionImmediately: mockCancel }),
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

describeWithPostgres('billing: fall back to the default plan (#739)', () => {
  let cluster: ThrowawayCluster
  let db: Client
  let handleStripeWebhook: typeof import('@nextsparkjs/core/lib/billing/stripe-webhook').handleStripeWebhook
  let jobs: typeof import('@nextsparkjs/core/lib/billing/jobs')
  let PlanService: typeof import('@nextsparkjs/core/lib/services/plan.service').PlanService
  let TeamService: typeof import('@nextsparkjs/core/lib/services/team.service').TeamService
  let registry: { defaultPlan: string | null; plans: object[] }
  let closePool: () => Promise<void>
  let n = 0

  beforeAll(async () => {
    cluster = await startCluster('default-plan-fallback-pg')
    const url = `postgresql://owner@127.0.0.1:${cluster.port}/postgres?sslmode=disable`
    db = new Client({ connectionString: url })
    db.on('error', () => {})
    await db.connect()
    for (const file of fs.readdirSync(path.join(CORE, 'migrations')).filter(f => f.endsWith('.sql') && f !== '090_sample_data.sql').sort()) {
      await db.query(fs.readFileSync(path.join(CORE, 'migrations', file), 'utf8'))
    }
    await db.query(`
      INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('u1', 'u1@example.test', 'U1', 'member', true);
      INSERT INTO plans (id, slug, name, type) VALUES ('plan-free', 'free', 'Free', 'free'), ('plan-pro', 'pro', 'Pro', 'paid'), ('plan-basic', 'basic', 'Basic', 'free');
    `)
    process.env.DATABASE_URL = url
    delete process.env.DATABASE_SERVICE_URL
    handleStripeWebhook = require('@nextsparkjs/core/lib/billing/stripe-webhook').handleStripeWebhook
    jobs = require('@nextsparkjs/core/lib/billing/jobs')
    PlanService = require('@nextsparkjs/core/lib/services/plan.service').PlanService
    TeamService = require('@nextsparkjs/core/lib/services/team.service').TeamService
    registry = require('@nextsparkjs/registries/billing-registry').BILLING_REGISTRY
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

  beforeEach(() => { registry.defaultPlan = 'free' })

  test('a new team starts on the free plan of the config, also when the plans table does not have it yet', async () => {
    const plans = registry.plans
    registry.plans = [...plans, { slug: 'hobby', name: 'billing.plans.hobby.name', type: 'free', features: [], limits: {} }]
    registry.defaultPlan = 'hobby'
    try {
      const team = await TeamService.create('u1', 'Hobby team')
      expect((await db.query(`SELECT s.status, p.slug, p.type FROM subscriptions s JOIN plans p ON p.id = s."planId" WHERE s."teamId" = $1`, [team.id])).rows)
        .toEqual([{ status: 'active', slug: 'hobby', type: 'free' }])
    } finally {
      registry.plans = plans
    }
  })

  /** A team with one subscription to `plan-pro` in `status`; returns the ids. */
  async function teamOnPro(status: string, extra: { trialEndsAt?: string; pastDueSince?: string; external?: boolean } = {}) {
    const id = ++n
    const team = `team-${id}`
    const sub = `sub-${id}`
    const external = extra.external === false ? null : `sub_ext_${id}`
    await db.query(`INSERT INTO teams (id, name, slug, "ownerId") VALUES ($1, $1, $1, 'u1')`, [team])
    await db.query(
      `INSERT INTO subscriptions (id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "externalSubscriptionId", "trialEndsAt", "pastDueSince")
       VALUES ($1, $2, 'plan-pro', $3, now(), now() + interval '1 month', $4, $5, $6)`,
      [sub, team, status, external, extra.trialEndsAt ?? null, extra.pastDueSince ?? null]
    )
    return { team, sub, external }
  }

  const rowsOf = async (team: string) =>
    (await db.query(
      `SELECT s.id, s.status, p.slug, s."externalSubscriptionId", s."canceledAt" FROM subscriptions s JOIN plans p ON p.id = s."planId" WHERE s."teamId" = $1 ORDER BY s."createdAt", s.id`,
      [team]
    )).rows
  const liveOf = async (team: string) =>
    (await db.query(
      `SELECT s.id, s.status, p.slug FROM subscriptions s JOIN plans p ON p.id = s."planId" WHERE s."teamId" = $1 AND s.status IN ('active','trialing','past_due')`,
      [team]
    )).rows

  const deleted = async (external: string, eventId: string) => {
    const response = await handleStripeWebhook(stripeRequest({ id: eventId, type: 'customer.subscription.deleted', data: { object: { id: external } } }))
    expect(response.status).toBe(200)
  }

  test('customer.subscription.deleted: the paid subscription is canceled and the team is on the default plan with a real subscription', async () => {
    const { team, sub, external } = await teamOnPro('active')
    await deleted(external!, `evt_del_${team}`)

    const rows = await rowsOf(team)
    expect(rows.find(r => r.id === sub)).toMatchObject({ status: 'canceled', slug: 'pro' })
    const live = await liveOf(team)
    expect(live).toHaveLength(1)
    expect(live[0]).toMatchObject({ status: 'active', slug: 'free' })
    expect(live[0].id).toBeTruthy()
    expect(live[0].id).not.toBe(sub)
  })

  test('customer.subscription.deleted for an old subscription leaves a newer live subscription of the team alone', async () => {
    const { team, external } = await teamOnPro('canceled')
    await db.query(
      `INSERT INTO subscriptions (id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "externalSubscriptionId")
       VALUES ('sub-new-' || $1::text, $2, 'plan-pro', 'active', now(), now() + interval '1 month', 'sub_ext_new')`,
      [team, team]
    )
    await deleted(external!, `evt_del_old_${team}`)

    expect(await liveOf(team)).toEqual([expect.objectContaining({ slug: 'pro', status: 'active' })])
  })

  test('the grace period of a past_due subscription ends on the default plan', async () => {
    const { team, sub } = await teamOnPro('past_due', { pastDueSince: '2020-01-01T00:00:00Z' })
    const result = await jobs.handlePastDueGracePeriod()

    expect(result.errors).toEqual([])
    expect((await rowsOf(team)).find(r => r.id === sub)).toMatchObject({ status: 'expired' })
    expect(await liveOf(team)).toEqual([expect.objectContaining({ slug: 'free', status: 'active' })])
  })

  const stripeEvent = async (id: string, type: string, object: object) =>
    (await handleStripeWebhook(stripeRequest({ id, type, data: { object } }))).status

  test('the grace period counts from the first failed payment: cancelling, resuming or another failure does not restart it', async () => {
    const { team, sub, external } = await teamOnPro('active')
    expect(await stripeEvent(`evt_f1_${team}`, 'invoice.payment_failed', { id: `in_${team}`, subscription: external, created: 1798000000, total: 2900, currency: 'usd' })).toBe(200)
    const since = async () => (await db.query(`SELECT "pastDueSince" FROM subscriptions WHERE id = $1`, [sub])).rows[0].pastDueSince
    const first = await since()
    expect(first).toBeInstanceOf(Date)

    await db.query(`UPDATE subscriptions SET "cancelAtPeriodEnd" = true WHERE id = $1`, [sub])
    await db.query(`UPDATE subscriptions SET "cancelAtPeriodEnd" = false, "pastDueSince" = now() + interval '1 day' WHERE id = $1`, [sub])
    expect(await stripeEvent(`evt_f2_${team}`, 'invoice.payment_failed', { id: `in_${team}`, subscription: external, created: 1798000000, total: 2900, currency: 'usd' })).toBe(200)
    expect(await since()).toEqual(first)

    await db.query(`UPDATE subscriptions SET status = 'active' WHERE id = $1`, [sub])
    expect(await since()).toBeNull()
  })

  test('a payment that arrives after the grace period gives the paid plan back, with its usage', async () => {
    const { team, sub, external } = await teamOnPro('past_due', { pastDueSince: '2020-01-01T00:00:00Z' })
    await jobs.handlePastDueGracePeriod()
    const free = (await liveOf(team))[0]
    expect(free).toMatchObject({ slug: 'free' })
    await db.query(`INSERT INTO usage ("subscriptionId", "limitSlug", "periodKey", "currentValue") VALUES ($1, 'tasks', 'all_time', 7)`, [free.id])

    // the provider keeps retrying: one more failure does not bring the plan back
    expect(await stripeEvent(`evt_retry_${team}`, 'invoice.payment_failed', { id: `in_${team}`, subscription: external, created: 1798000000, total: 2900, currency: 'usd' })).toBe(200)
    expect(await stripeEvent(`evt_upd_${team}`, 'customer.subscription.updated', { id: external, status: 'past_due', cancel_at_period_end: false, items: { data: [] } })).toBe(200)
    expect(await liveOf(team)).toEqual([expect.objectContaining({ id: free.id })])

    expect(await stripeEvent(`evt_paid_${team}`, 'invoice.paid', { id: `in_${team}`, subscription: external, created: 1798000000, total: 2900, currency: 'usd' })).toBe(200)
    expect(await liveOf(team)).toEqual([expect.objectContaining({ id: sub, slug: 'pro', status: 'active' })])
    expect((await db.query(`SELECT "subscriptionId", "currentValue"::int AS used FROM usage WHERE "subscriptionId" IN ($1, $2)`, [free.id, sub])).rows).toEqual([{ subscriptionId: sub, used: 7 }])
  })

  test('subscribing again after the grace period cancels the unpaid subscription at the provider, once', async () => {
    const { team, sub, external } = await teamOnPro('past_due', { pastDueSince: '2020-01-01T00:00:00Z' })
    const other = await teamOnPro('canceled')
    const { cancelUnpaidSubscriptions } = require('@nextsparkjs/core/lib/billing/unpaid-subscription')
    await jobs.handlePastDueGracePeriod()

    await cancelUnpaidSubscriptions(team)
    await cancelUnpaidSubscriptions(team)
    await cancelUnpaidSubscriptions(other.team)
    expect(mockCancel.mock.calls).toEqual([[external]])
    expect((await rowsOf(team)).find(r => r.id === sub)).toMatchObject({ status: 'canceled' })
    expect(await liveOf(team)).toEqual([expect.objectContaining({ slug: 'free' })])

    // its old invoice, paid by hand: recorded, and the canceled subscription does not come back
    expect(await stripeEvent(`evt_old_${team}`, 'invoice.paid', { id: `in_${team}`, subscription: external, created: 1798000000, total: 2900, currency: 'usd' })).toBe(200)
    expect(await liveOf(team)).toEqual([expect.objectContaining({ slug: 'free' })])
    expect((await db.query(`SELECT status FROM invoices WHERE "teamId" = $1`, [team])).rows).toEqual([{ status: 'paid' }])
  })

  test('an expired trial ends on the default plan', async () => {
    const { team, sub } = await teamOnPro('trialing', { trialEndsAt: '2020-01-01T00:00:00Z', external: false })
    const result = await jobs.expireTrials()

    expect(result.errors).toEqual([])
    expect((await rowsOf(team)).find(r => r.id === sub)).toMatchObject({ status: 'expired' })
    expect(await liveOf(team)).toEqual([expect.objectContaining({ slug: 'free', status: 'active' })])
  })

  test('the lifecycle cron (processExpiredTrials) leaves an expired trial on the default plan, and a paid one active (#739)', async () => {
    const free = await teamOnPro('trialing', { trialEndsAt: '2020-01-01T00:00:00Z', external: false })
    const paid = await teamOnPro('trialing', { trialEndsAt: '2020-01-01T00:00:00Z' })
    const { SubscriptionService } = require('@nextsparkjs/core/lib/services/subscription.service')

    expect(await SubscriptionService.processExpiredTrials()).toBe(2)
    expect((await rowsOf(free.team)).find(r => r.id === free.sub)).toMatchObject({ status: 'expired' })
    expect(await liveOf(free.team)).toEqual([expect.objectContaining({ slug: 'free', status: 'active' })])
    expect(await liveOf(paid.team)).toEqual([expect.objectContaining({ id: paid.sub, slug: 'pro', status: 'active' })])
  })

  test.each([
    ['expireTrials', 'trialing', { trialEndsAt: '2020-01-01T00:00:00Z', external: false }],
    ['handlePastDueGracePeriod', 'past_due', { pastDueSince: '2020-01-01T00:00:00Z' }],
  ] as const)('%s leaves alone a subscription that is paid after the job listed it', async (job, status, options) => {
    const teams = [await teamOnPro(status, options), await teamOnPro(status, options)]
    // While the job expires the first one, the payment of the other arrives
    await db.query(`
      CREATE FUNCTION pay_the_other() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN UPDATE subscriptions SET status = 'active' WHERE status = OLD.status AND id <> OLD.id; RETURN NULL; END $$;
      CREATE TRIGGER pay_the_other AFTER UPDATE ON subscriptions FOR EACH ROW WHEN (NEW.status = 'expired') EXECUTE FUNCTION pay_the_other()`)
    try {
      expect(await jobs[job]()).toEqual({ processed: 1, errors: [] })
    } finally {
      await db.query(`DROP FUNCTION pay_the_other() CASCADE`)
    }
    const live = (await Promise.all(teams.map(({ team }) => liveOf(team)))).flat()
    expect(live.map(row => row.slug).sort()).toEqual(['free', 'pro'])
  })

  test('fallbackToDefaultPlan is idempotent: twice leaves one live subscription, and a later fallback reactivates the old default row', async () => {
    const { team } = await teamOnPro('canceled')
    const { fallbackToDefaultPlan } = require('@nextsparkjs/core/lib/billing/default-plan')

    const first = await fallbackToDefaultPlan(team)
    const second = await fallbackToDefaultPlan(team)
    expect(first).toMatchObject({ status: 'active' })
    expect(second.id).toBe(first.id)
    expect(await liveOf(team)).toHaveLength(1)

    // the team pays again and cancels again: the default row is reactivated, not duplicated
    await db.query(`UPDATE subscriptions SET status = 'canceled' WHERE id = $1`, [first.id])
    const third = await fallbackToDefaultPlan(team)
    expect(third.id).toBe(first.id)
    expect((await rowsOf(team)).filter(r => r.slug === 'free')).toHaveLength(1)
    expect(await liveOf(team)).toEqual([expect.objectContaining({ slug: 'free', status: 'active' })])
  })

  test('fallbackToDefaultPlan ends the previous subscription it is given and uses the configured default slug', async () => {
    registry.defaultPlan = 'basic'
    const { team, sub } = await teamOnPro('active')
    const { fallbackToDefaultPlan } = require('@nextsparkjs/core/lib/billing/default-plan')

    const result = await fallbackToDefaultPlan(team, { endSubscriptionId: sub, endStatus: 'canceled' })

    expect(result).toMatchObject({ status: 'active' })
    expect((await rowsOf(team)).find(r => r.id === sub)).toMatchObject({ status: 'canceled' })
    expect(await liveOf(team)).toEqual([expect.objectContaining({ slug: 'basic' })])
  })

  test('inside an open service transaction the fallback joins it: a rollback afterwards undoes it (#739)', async () => {
    const { team, sub } = await teamOnPro('active')
    const { fallbackToDefaultPlan } = require('@nextsparkjs/core/lib/billing/default-plan')
    const { withServiceTransaction } = require('@nextsparkjs/core/lib/db')
    const before = await rowsOf(team)

    await expect(withServiceTransaction(async () => {
      const result: Subscription = await fallbackToDefaultPlan(team, { endSubscriptionId: sub, endStatus: 'canceled' })
      expect(result).toMatchObject({ status: 'active' })
      throw new Error('claim lost')
    })).rejects.toThrow('claim lost')

    expect(await rowsOf(team)).toEqual(before)
    expect(await liveOf(team)).toEqual([expect.objectContaining({ id: sub, slug: 'pro' })])
  })

  test('withServiceTransaction alone is unchanged: a nested call is independent and its writes survive the outer rollback', async () => {
    const { team } = await teamOnPro('active')
    const { withServiceTransaction, query } = require('@nextsparkjs/core/lib/db')

    await expect(withServiceTransaction(async () => {
      await withServiceTransaction(async () => {
        await query(`UPDATE subscriptions SET status = 'paused' WHERE "teamId" = $1`, [team])
      })
      throw new Error('outer fails')
    })).rejects.toThrow('outer fails')

    expect((await rowsOf(team)).map(r => r.status)).toEqual(['paused'])
  })

  test('a late webhook for a deleted team ends the previous subscription and creates nothing (#739)', async () => {
    const { team, sub, external } = await teamOnPro('active')
    await db.query(`UPDATE teams SET "deletedAt" = now() WHERE id = $1`, [team])
    await deleted(external!, `evt_del_deleted_team_${team}`)

    expect((await rowsOf(team)).map(r => [r.id, r.status])).toEqual([[sub, 'canceled']])
    expect(await liveOf(team)).toEqual([])
  })

  test('a default plan that is not free creates nothing, in the fallback and in TeamService.create (#739)', async () => {
    registry.defaultPlan = 'pro'
    const { team, sub, external } = await teamOnPro('active')
    await deleted(external!, `evt_del_nonfree_${team}`)
    expect((await rowsOf(team)).map(r => [r.id, r.status])).toEqual([[sub, 'canceled']])
    expect(await liveOf(team)).toEqual([])

    const created = await TeamService.create('u1', 'Non-free default team')
    expect(await liveOf(created.id)).toEqual([])
  })

  test('a trial on the default plan that expires leaves the team on the default plan, active, on the same row (#739)', async () => {
    const id = ++n
    const team = `team-${id}`
    await db.query(`INSERT INTO teams (id, name, slug, "ownerId") VALUES ($1, $1, $1, 'u1')`, [team])
    await db.query(
      `INSERT INTO subscriptions (id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "trialEndsAt")
       VALUES ($1, $2, 'plan-free', 'trialing', now(), now() + interval '1 month', '2020-01-01T00:00:00Z')`,
      [`sub-${id}`, team]
    )
    const result = await jobs.expireTrials()

    expect(result.errors).toEqual([])
    expect(await rowsOf(team)).toEqual([expect.objectContaining({ id: `sub-${id}`, slug: 'free', status: 'active' })])
  })

  /** Usage of a subscription as `{ 'slug/period': value }`. */
  const usageOf = async (sub: string) =>
    Object.fromEntries((await db.query(`SELECT "limitSlug", "periodKey", "currentValue" FROM usage WHERE "subscriptionId" = $1`, [sub])).rows
      .map(r => [`${r.limitSlug}/${r.periodKey}`, r.currentValue]))
  const setUsage = (sub: string, limitSlug: string, periodKey: string, value: number) =>
    db.query(`INSERT INTO usage ("subscriptionId", "limitSlug", "periodKey", "currentValue", "lastIncrementAt") VALUES ($1, $2, $3, $4, now())`, [sub, limitSlug, periodKey, value])

  test('what the team used on the paid plan still counts on the default plan, once, however many times the event arrives (#739)', async () => {
    const { team, sub, external } = await teamOnPro('active')
    await setUsage(sub, 'tasks', 'all_time', 7)
    await setUsage(sub, 'api_calls', '2026-12', 5)

    await deleted(external!, `evt_del_usage_${team}`)
    const [live] = await liveOf(team)
    expect(live.slug).toBe('free')
    expect(await usageOf(live.id)).toEqual({ 'tasks/all_time': 7, 'api_calls/2026-12': 5 })
    expect(await usageOf(sub)).toEqual({})

    await deleted(external!, `evt_del_usage_again_${team}`)
    expect(await usageOf(live.id)).toEqual({ 'tasks/all_time': 7, 'api_calls/2026-12': 5 })
  })

  test('a reactivated default row adds the usage of the paid subscription to the one it already had (#739)', async () => {
    const { team, sub } = await teamOnPro('active')
    const { fallbackToDefaultPlan } = require('@nextsparkjs/core/lib/billing/default-plan')
    await db.query(
      `INSERT INTO subscriptions (id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd")
       VALUES ('sub-free-' || $1::text, $1, 'plan-free', 'canceled', now(), now())`,
      [team]
    )
    await setUsage(`sub-free-${team}`, 'tasks', 'all_time', 40)
    await setUsage(sub, 'tasks', 'all_time', 7)

    const live = await fallbackToDefaultPlan(team, { endSubscriptionId: sub })
    expect(live.id).toBe(`sub-free-${team}`)
    expect(await usageOf(live.id)).toEqual({ 'tasks/all_time': 47 })
  })

  test('the usage of a trial on the default plan stays as it was: it is the same row (#739)', async () => {
    const team = `team-${++n}`
    await db.query(`INSERT INTO teams (id, name, slug, "ownerId") VALUES ($1, $1, $1, 'u1')`, [team])
    await db.query(
      `INSERT INTO subscriptions (id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "trialEndsAt")
       VALUES ('sub-' || $1::text, $1, 'plan-free', 'trialing', now(), now() + interval '1 month', '2020-01-01T00:00:00Z')`,
      [team]
    )
    await setUsage(`sub-${team}`, 'tasks', 'all_time', 7)
    await jobs.expireTrials()

    expect(await usageOf(`sub-${team}`)).toEqual({ 'tasks/all_time': 7 })
  })

  test('paid model (defaultPlan null): a team that loses its subscription has no plan, and getDefault() is null', async () => {
    registry.defaultPlan = null
    const { team, sub, external } = await teamOnPro('active')
    const { fallbackToDefaultPlan } = require('@nextsparkjs/core/lib/billing/default-plan')

    await deleted(external!, `evt_del_paid_${team}`)

    expect((await rowsOf(team)).map(r => [r.id, r.status])).toEqual([[sub, 'canceled']])
    expect(await liveOf(team)).toEqual([])
    expect(await fallbackToDefaultPlan(team)).toBeNull()
    expect(await rowsOf(team)).toHaveLength(1)
    expect(await PlanService.getDefault()).toBeNull()
  })

  test('paid model: the grace period ends with no plan', async () => {
    registry.defaultPlan = null
    const { team } = await teamOnPro('past_due', { pastDueSince: '2020-01-01T00:00:00Z' })
    await jobs.handlePastDueGracePeriod()
    expect(await liveOf(team)).toEqual([])
    expect(await rowsOf(team)).toHaveLength(1)
  })

  test('TeamService.create subscribes the team to the configured default plan, and to none in the paid model', async () => {
    registry.defaultPlan = 'basic'
    const withBasic = await TeamService.create('u1', 'Basic team')
    expect(await liveOf(withBasic.id)).toEqual([expect.objectContaining({ slug: 'basic', status: 'active' })])

    registry.defaultPlan = null
    const paid = await TeamService.create('u1', 'Paid team')
    expect(await liveOf(paid.id)).toEqual([])
  })
})
