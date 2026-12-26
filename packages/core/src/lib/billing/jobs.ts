/**
 * Billing Lifecycle Jobs
 *
 * Background jobs for automatic subscription lifecycle management:
 * - Expire trials when trial period ends
 * - Handle grace period for past_due subscriptions
 * The monthly usage reset is UsageService.processMonthlyReset.
 *
 * P1: Lifecycle Management
 */

import { queryWithRLS, queryOne, withServiceTransactionOrJoin } from '../db'
import { fallbackToDefaultPlan } from './default-plan'

export interface JobResult {
  processed: number
  errors: string[]
}

const TRIAL_DUE = `status = 'trialing' AND "trialEndsAt" < NOW() AND "externalSubscriptionId" IS NULL`
// Grace period: 3 days (hardcoded for security), from the first failed payment: a trigger keeps "pastDueSince" (055)
const PAST_DUE_DUE = `status = 'past_due' AND "pastDueSince" < NOW() - INTERVAL '3 days'`

/**
 * Expires a subscription the job listed, and the team goes back to the default plan (none in the paid model, #739).
 * It looks at it again first: a payment can arrive between the list and its turn, and a paid one stays as it is. The
 * team is locked before the subscription, the order fallbackToDefaultPlan has.
 *
 * @returns whether it expired
 */
async function expireIfStillDue(sub: { id: string; teamId: string }, due: string): Promise<boolean> {
  return withServiceTransactionOrJoin(async () => {
    await queryOne(`SELECT id FROM "teams" WHERE id = $1 FOR UPDATE`, [sub.teamId])
    if (!(await queryOne(`SELECT id FROM "subscriptions" WHERE id = $1 AND ${due} FOR UPDATE`, [sub.id]))) return false
    await fallbackToDefaultPlan(sub.teamId, { endSubscriptionId: sub.id, endStatus: 'expired' })
    return true
  })
}

/**
 * Expire trials that have passed their trial end date
 * Trial -> Expired (if no payment method) or Active (if payment processed by provider)
 */
export async function expireTrials(): Promise<JobResult> {
  const result: JobResult = { processed: 0, errors: [] }

  // Find trials that should expire
  const expiredTrials = await queryWithRLS<{ id: string; teamId: string }>(
    `SELECT id, "teamId" FROM subscriptions
     WHERE ${TRIAL_DUE}
     FOR UPDATE SKIP LOCKED`
  )

  console.log(`[lifecycle-job] Found ${expiredTrials.length} trials to expire`)

  for (const trial of expiredTrials) {
    try {
      if (!(await expireIfStillDue(trial, TRIAL_DUE))) continue

      // Log event
      await logLifecycleEvent(trial.id, 'trial_expired')
      result.processed++
    } catch (error) {
      result.errors.push(`Failed to expire trial ${trial.id}: ${error}`)
    }
  }

  return result
}

/**
 * Handle past_due subscriptions - expire after grace period (3 days)
 */
export async function handlePastDueGracePeriod(): Promise<JobResult> {
  const result: JobResult = { processed: 0, errors: [] }

  const expiredPastDue = await queryWithRLS<{ id: string; teamId: string }>(
    `SELECT id, "teamId" FROM subscriptions
     WHERE ${PAST_DUE_DUE}
     FOR UPDATE SKIP LOCKED`
  )

  console.log(`[lifecycle-job] Found ${expiredPastDue.length} past_due subscriptions to expire`)

  for (const sub of expiredPastDue) {
    try {
      if (!(await expireIfStillDue(sub, PAST_DUE_DUE))) continue

      await logLifecycleEvent(sub.id, 'past_due_expired')
      result.processed++
    } catch (error) {
      result.errors.push(`Failed to expire past_due ${sub.id}: ${error}`)
    }
  }

  return result
}

/**
 * Log lifecycle event for audit trail
 */
async function logLifecycleEvent(subscriptionId: string, eventType: string) {
  await queryWithRLS(
    `INSERT INTO "billing_events" ("subscriptionId", type, status, amount, currency, metadata)
     VALUES ($1, 'lifecycle', 'succeeded', 0, 'usd', $2)`,
    [subscriptionId, JSON.stringify({ event: eventType, timestamp: new Date().toISOString() })]
  )
}
