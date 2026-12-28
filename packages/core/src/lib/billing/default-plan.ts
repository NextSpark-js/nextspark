/**
 * Fall back to the default plan (#739)
 *
 * A team that loses its paid subscription (`customer.subscription.deleted`, the end of a trial, the end of the
 * past_due grace period) goes back to the plan of `billingConfig.defaultPlan`, so quota checks keep a plan to read.
 * Nothing is created when a subscription is read: only these paths write.
 *
 * A non-null `defaultPlan` must be a free plan (the build checks it, and so does this helper).
 * `defaultPlan: null` is the `paid` model: without payment there is no plan, and no fallback.
 */

import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { query, queryOne, withServiceTransactionOrJoin, type getServiceTransactionClient } from '../db'
import { planRowOf } from './plan-row'
import type { Subscription } from './types'

/**
 * Hands the usage of an ended subscription to the one that replaces it: the quota is the team's, and what it created on
 * the paid plan still counts. Added to what the other row already had, since each use is recorded in one row only.
 * `usage_events` keep the subscription they happened under; the reports by user read them by team.
 */
async function moveUsage(fromId: string, toId: string): Promise<void> {
  if (fromId === toId) return
  await query(
    `WITH moved AS (
       DELETE FROM "usage" WHERE "subscriptionId" = $1
       RETURNING "limitSlug", "periodKey", "currentValue", "lastIncrementAt"
     )
     INSERT INTO "usage" ("subscriptionId", "limitSlug", "periodKey", "currentValue", "lastIncrementAt")
     SELECT $2, "limitSlug", "periodKey", "currentValue", "lastIncrementAt" FROM moved
     ON CONFLICT ("subscriptionId", "limitSlug", "periodKey") DO UPDATE
     SET "currentValue" = "usage"."currentValue" + EXCLUDED."currentValue",
         "lastIncrementAt" = GREATEST("usage"."lastIncrementAt", EXCLUDED."lastIncrementAt")`,
    [fromId, toId]
  )
}

/**
 * Gives a team that is being created its subscription to `defaultPlan`, in the transaction that creates it. In the paid
 * model (`defaultPlan: null`) a team has no plan until it pays.
 */
export async function subscribeNewTeam(tx: Awaited<ReturnType<typeof getServiceTransactionClient>>, teamId: string): Promise<void> {
  const defaultSlug = BILLING_REGISTRY.defaultPlan
  const plan = defaultSlug ? await planRowOf(defaultSlug, tx.queryOne) : null
  if (!plan) return
  // A string default is the free floor: a plan of another type is never handed out without payment
  if (plan.type !== 'free') {
    console.warn(`[billing] defaultPlan "${defaultSlug}" is not a free plan: team ${teamId} starts without a plan`)
    return
  }
  await tx.query(
    `INSERT INTO "subscriptions" ("teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "billingInterval")
     VALUES ($1, $2, 'active', NOW(), NOW() + INTERVAL '100 years', 'monthly')`,
    [teamId, plan.id]
  )
}

export interface FallbackOptions {
  /** The subscription that just ended: it is closed in the same transaction as the fallback. */
  endSubscriptionId?: string
  /** The status the ended subscription takes. Default `canceled`. */
  endStatus?: 'canceled' | 'expired'
}

/**
 * Ends `endSubscriptionId` (when given) and leaves the team with a live subscription to the default plan.
 * Idempotent and transactional: a team that already has a live subscription (`active`, `trialing`, `past_due`, the
 * ones the unique index allows one of) keeps it, so a late event for an old subscription never replaces a newer
 * one; an old subscription to the default plan is reactivated instead of a second row being created. The usage of the
 * ended subscription goes with the team.
 *
 * @returns the live subscription, or `null` when the model has no default plan, the plan is not in the database, or
 *   the team does not exist
 */
export async function fallbackToDefaultPlan(teamId: string, options: FallbackOptions = {}): Promise<Subscription | null> {
  if (!teamId || teamId.trim() === '') {
    throw new Error('Team ID is required')
  }
  const defaultSlug = BILLING_REGISTRY.defaultPlan
  const { endSubscriptionId, endStatus = 'canceled' } = options

  return withServiceTransactionOrJoin(async () => {
    // Serializes concurrent fallbacks of one team, so the unique index of live subscriptions is never hit
    // A deleted team keeps its ended subscription closed but gets no default plan
    const team = await queryOne<{ id: string }>(`SELECT id FROM "teams" WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`, [teamId])

    if (endSubscriptionId) {
      await query(
        `UPDATE "subscriptions"
         SET status = $2,
             "canceledAt" = CASE WHEN $2 = 'canceled' THEN NOW() ELSE "canceledAt" END,
             "updatedAt" = NOW()
         WHERE id = $1`,
        [endSubscriptionId, endStatus]
      )
    }

    if (!team || !defaultSlug) return null

    const live = await queryOne<Subscription>(
      `SELECT * FROM "subscriptions" WHERE "teamId" = $1 AND status IN ('active', 'trialing', 'past_due') LIMIT 1`,
      [teamId]
    )
    if (live) return live

    const plan = await planRowOf(defaultSlug)
    if (!plan) {
      console.warn(`[billing] defaultPlan "${defaultSlug}" is neither in the billing config nor in the plans table: team ${teamId} stays without a plan`)
      return null
    }
    // A string default is the free floor; a paid plan is never handed out without payment (the paid model uses null)
    if (plan.type !== 'free') {
      console.warn(`[billing] defaultPlan "${defaultSlug}" is not a free plan: team ${teamId} stays without a plan`)
      return null
    }

    const previous = await queryOne<{ id: string }>(
      `SELECT id FROM "subscriptions" WHERE "teamId" = $1 AND "planId" = $2 ORDER BY "updatedAt" DESC LIMIT 1`,
      [teamId, plan.id]
    )
    if (previous) {
      const reactivated = await query<Subscription>(
        `UPDATE "subscriptions"
         SET status = 'active', "canceledAt" = NULL, "cancelAtPeriodEnd" = false, "trialEndsAt" = NULL,
             "externalSubscriptionId" = NULL, "currentPeriodStart" = NOW(),
             "currentPeriodEnd" = NOW() + INTERVAL '100 years', "updatedAt" = NOW()
         WHERE id = $1
         RETURNING *`,
        [previous.id]
      )
      if (endSubscriptionId) await moveUsage(endSubscriptionId, previous.id)
      return reactivated.rows[0]
    }

    const created = await query<Subscription>(
      `INSERT INTO "subscriptions" ("teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "billingInterval")
       VALUES ($1, $2, 'active', NOW(), NOW() + INTERVAL '100 years', 'monthly')
       RETURNING *`,
      [teamId, plan.id]
    )
    if (endSubscriptionId) await moveUsage(endSubscriptionId, created.rows[0].id)
    return created.rows[0]
  })
}

/**
 * The way back of the fallback: call it before a webhook sets subscription `externalSubscriptionId` active. When our
 * grace period expired it and the provider then collects the payment, the team's live row is the default plan, and
 * idx_subscriptions_unique_active allows one: that row is closed and its usage goes back with the team. Only an
 * `expired` subscription comes back; a `canceled` one was ended by the provider. `from` widens that for a provider that
 * reinstates a canceled one, and whose events carry a time that tells a late one apart (Polar).
 */
export async function endDefaultPlanForPaid(externalSubscriptionId: string, from: string[] = ['expired']): Promise<void> {
  await withServiceTransactionOrJoin(async () => {
    const paid = await queryOne<{ id: string; teamId: string }>(
      `SELECT id, "teamId" FROM "subscriptions" WHERE "externalSubscriptionId" = $1 AND status = ANY($2) LIMIT 1`,
      [externalSubscriptionId, from]
    )
    if (!paid) return
    await queryOne(`SELECT id FROM "teams" WHERE id = $1 FOR UPDATE`, [paid.teamId])
    const ended = await query<{ id: string }>(
      `UPDATE "subscriptions" s
       SET status = 'canceled', "canceledAt" = NOW(), "updatedAt" = NOW()
       FROM "plans" p
       WHERE p.id = s."planId" AND p.type = 'free' AND s."teamId" = $1 AND s."externalSubscriptionId" IS NULL
         AND s.status IN ('active', 'trialing', 'past_due')
       RETURNING s.id`,
      [paid.teamId]
    )
    for (const row of ended.rows) await moveUsage(row.id, paid.id)
  })
}
