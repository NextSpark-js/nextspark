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
import { query, queryOne, withServiceTransactionOrJoin } from '../db'
import type { Subscription } from './types'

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
 * one; an old subscription to the default plan is reactivated instead of a second row being created.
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

    const plan = await queryOne<{ id: string; type: string }>(`SELECT id, type FROM "plans" WHERE slug = $1`, [defaultSlug])
    if (!plan) {
      console.warn(`[billing] defaultPlan "${defaultSlug}" is not in the plans table: team ${teamId} stays without a plan`)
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
      return reactivated.rows[0]
    }

    const created = await query<Subscription>(
      `INSERT INTO "subscriptions" ("teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "billingInterval")
       VALUES ($1, $2, 'active', NOW(), NOW() + INTERVAL '100 years', 'monthly')
       RETURNING *`,
      [teamId, plan.id]
    )
    return created.rows[0]
  })
}
