/**
 * The subscription row a gateway applies a NEW paid subscription to (#300).
 *
 * A team keeps its subscription rows: when one ends (an expired trial, a cancelled or expired subscription) it stays
 * with that status, and a later checkout must still activate the team. So the row is the team's current one (active,
 * trialing or past_due), else its latest one, locked for the caller's update. Setting the latest row active cannot
 * conflict with idx_subscriptions_unique_active: the team has no current row then.
 *
 * A team with no row at all (the paid model, `defaultPlan: null`: no plan until it pays) gets its first one here.
 *
 * Only for binding a new subscription to a team (Stripe checkout.session.completed, the first event of a Polar subscription, Lemon
 * Squeezy subscription_created, ...). Events about a subscription that is already bound look it up by its external id.
 * Call it inside the webhook's transaction (processWebhookEventOnce), so the lock holds until the update commits.
 */

import { queryOne } from '../db'
import { planRowOf } from './plan-row'
import { cancelAtProvider } from './unpaid-subscription'

export interface BindableSubscriptionRow {
  id: string
  teamId: string
  status: string
  paymentProvider: string | null
  externalSubscriptionId: string | null
  metadata: Record<string, unknown> | null
}

const CURRENT_STATUSES = ['active', 'trialing', 'past_due']

/**
 * The team's row for a new paid subscription, or null when it cannot be applied (logged as an error with the event id).
 *
 * `newRow` is the plan the event pays for: a team with no row gets one, ended, that the caller's update activates.
 * Throws when that plan is unknown, so the gateway delivers the event again and the payment is not lost. Without
 * `newRow`, or when the team does not exist, there is nothing to create and the result is null.
 *
 * `bind`, when given, refuses a current row that is already bound to another subscription (logged as an error):
 * - Of the same provider: the first live subscription stays, and the second (two checkouts open in two tabs, both paid)
 *   is canceled at the provider, unless it has `ended` there. Nothing is refunded: the error asks a person to. When the
 *   provider does not confirm the cancellation this throws, so the event is delivered again.
 * - Of another provider: a team switching providers cancels the old subscription first, and a later event of the new
 *   one binds it. A gateway with no such later event (Stripe) sets `replacesOtherProvider` and takes the row.
 * An ended row is always reused.
 *
 * `notOlderThan`, when given, refuses an ENDED row whose last applied change of that provider is newer than the event
 * (`at`): the provider's own stamp in `metadata[metadataKey]`, the event time of the last event it applied to the row.
 * A late delivery of an older subscription's event then cannot reactivate a row that a newer subscription has since
 * bound and ended. A row without the stamp is not refused: no event of this provider ever ended it. "updatedAt" is not
 * used: it is our clock, and the trial job moves it, so a paid subscription whose webhook arrives after the job
 * expired the trial would be refused. A current row is not checked: its own bind rules apply.
 */
export async function subscriptionRowForNewSubscription(
  teamId: string,
  context: {
    gateway: string
    eventId: string
    bind?: { provider: string; externalSubscriptionId: string; ended?: boolean; replacesOtherProvider?: boolean }
    notOlderThan?: { at: string; metadataKey: string }
    newRow?: { planSlug: string; billingInterval?: string }
  }
): Promise<BindableSubscriptionRow | null> {
  const find = () => queryOne<BindableSubscriptionRow & { olderThanRow: boolean | null }>(
    `SELECT id, "teamId", status, "paymentProvider", "externalSubscriptionId", metadata,
            $3::timestamptz < (metadata->>$4::text)::timestamptz AS "olderThanRow"
     FROM subscriptions
     WHERE "teamId" = $1
     ORDER BY (status = ANY($2::text[])) DESC, "createdAt" DESC
     LIMIT 1
     FOR UPDATE`,
    [teamId, CURRENT_STATUSES, context.notOlderThan?.at ?? null, context.notOlderThan?.metadataKey ?? null]
  )
  let found = await find()
  if (!found && context.newRow) {
    // Two first events of a team create one row. A lock of its own, not the team's row: the trigger of migration 054
    // locks that one after the subscription's when a paid plan is activated, and the two orders would deadlock
    await queryOne(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`subscription-row:${teamId}`])
    found = await find()
    if (!found && await queryOne(`SELECT id FROM "teams" WHERE id = $1`, [teamId])) found = await createEndedRow(teamId, context.newRow)
  }
  if (!found) {
    console.error(`[${context.gateway}-webhook] Event ${context.eventId}: team ${teamId} has no subscription row, the subscription is not applied`)
    return null
  }
  const { olderThanRow, ...row } = found
  if (context.notOlderThan && olderThanRow && !CURRENT_STATUSES.includes(row.status)) {
    console.warn(
      `[${context.gateway}-webhook] Event ${context.eventId}: team ${teamId}'s subscription row ended after this event ` +
      `(${row.paymentProvider ?? 'no provider'} ${row.externalSubscriptionId ?? 'no subscription'}, ${row.status}); a late event is not applied`
    )
    return null
  }
  const bind = context.bind
  if (bind && CURRENT_STATUSES.includes(row.status) && row.externalSubscriptionId) {
    if (row.paymentProvider !== bind.provider) {
      if (bind.replacesOtherProvider) return row
      console.error(
        `[${context.gateway}-webhook] Event ${context.eventId}: team ${teamId} has a live ${row.paymentProvider ?? 'unknown'} subscription ` +
        `${row.externalSubscriptionId}; ${bind.provider} subscription ${bind.externalSubscriptionId} is not applied (cancel the ${row.paymentProvider ?? 'other'} one first)`
      )
      return null
    }
    if (row.externalSubscriptionId !== bind.externalSubscriptionId) {
      console.error(
        `[${context.gateway}-webhook] Event ${context.eventId}: team ${teamId} already has live subscription ${row.externalSubscriptionId}, ` +
        `${bind.externalSubscriptionId} is not applied` +
        (bind.ended ? '' : '. It is being canceled at the provider: refund there what the customer paid for it')
      )
      if (!bind.ended) await cancelAtProvider(teamId, bind.externalSubscriptionId)
      return null
    }
  }
  return row
}

async function createEndedRow(teamId: string, { planSlug, billingInterval }: { planSlug: string; billingInterval?: string }) {
  const plan = await planRowOf(planSlug)
  if (!plan) throw new Error(`Team ${teamId} paid for plan "${planSlug}", which is neither in the billing config nor in the plans table`)
  const interval = billingInterval === 'yearly' ? 'yearly' : 'monthly'
  return queryOne<BindableSubscriptionRow & { olderThanRow: boolean | null }>(
    `INSERT INTO subscriptions ("teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "billingInterval")
     VALUES ($1, $2, 'expired', NOW(), NOW() + $3::interval, $4)
     RETURNING id, "teamId", status, "paymentProvider", "externalSubscriptionId", metadata, NULL::boolean AS "olderThanRow"`,
    [teamId, plan.id, interval === 'yearly' ? '1 year' : '1 month', interval]
  )
}
