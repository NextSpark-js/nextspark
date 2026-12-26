/**
 * A subscription our grace period ended is still alive at the provider, which keeps retrying its payment. A team that
 * subscribes again would then pay for both, so the checkout route cancels the old one at the provider before it hands out
 * the new payment page.
 */

import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { queryOneWithRLS, queryWithRLS } from '../db'
import { getBillingGateway } from './gateways/factory'
import { isBillingOperationNotSupported } from './gateways/errors'

/**
 * The subscription is already over at the provider, or it does not exist there: Stripe answers 404, Polar
 * AlreadyCanceledSubscription, Paddle subscription_is_canceled_action_invalid. Any other refusal is not an answer.
 */
function isAlreadyOver(error: unknown): boolean {
  const { statusCode, name, message } = (error ?? {}) as { statusCode?: number; name?: string; message?: string }
  return statusCode === 404 || /already.?cancell?ed|is_canceled/i.test(`${name} ${message}`)
}

/**
 * Cancels a subscription at the provider, so it is not charged again. Lemon Squeezy has no immediate cancellation: there
 * it runs to the end of the paid period, which `endScheduled` says is already arranged.
 *
 * @throws when the provider does not confirm it (network, 5xx, permissions)
 */
export async function cancelAtProvider(teamId: string, externalSubscriptionId: string, endScheduled = false): Promise<void> {
  const gateway = await getBillingGateway()
  try {
    await gateway.cancelSubscriptionImmediately(externalSubscriptionId).catch(error => {
      if (!isBillingOperationNotSupported(error)) throw error
      if (!endScheduled) return gateway.cancelSubscriptionAtPeriodEnd(externalSubscriptionId)
    })
  } catch (error) {
    if (!isAlreadyOver(error)) throw error
    console.warn(`[billing] Subscription ${externalSubscriptionId} of team ${teamId} could not be canceled, it is over at the provider`)
  }
}

/** The customer the team last had at the configured provider: with it Stripe gives no second free trial. */
export async function previousCustomerId(teamId: string): Promise<string | null> {
  const row = await queryOneWithRLS<{ externalCustomerId: string }>(
    `SELECT "externalCustomerId" FROM "subscriptions"
     WHERE "teamId" = $1 AND "externalCustomerId" IS NOT NULL AND ("paymentProvider" IS NULL OR "paymentProvider" = $2)
     ORDER BY "createdAt" DESC LIMIT 1`,
    [teamId, BILLING_REGISTRY.provider]
  )
  return row?.externalCustomerId ?? null
}

/**
 * Cancels the team's unpaid subscriptions at the provider and closes their rows. Call it before the customer can pay a
 * new checkout.
 *
 * @throws when the provider does not confirm it (network, 5xx, permissions): a checkout is not safe then
 */
export async function cancelUnpaidSubscriptions(teamId: string): Promise<void> {
  // An `expired` row with "canceledAt" and no scheduled cancellation was ended by the provider, not by the grace period
  const unpaid = await queryWithRLS<{ id: string; externalSubscriptionId: string; cancelAtPeriodEnd: boolean }>(
    `SELECT id, "externalSubscriptionId", "cancelAtPeriodEnd" FROM "subscriptions"
     WHERE "teamId" = $1 AND status = 'expired' AND ("canceledAt" IS NULL OR "cancelAtPeriodEnd") AND "externalSubscriptionId" IS NOT NULL
       AND ("paymentProvider" IS NULL OR "paymentProvider" = $2)
     ORDER BY "createdAt" DESC`,
    [teamId, BILLING_REGISTRY.provider]
  )
  for (const { id, externalSubscriptionId, cancelAtPeriodEnd } of unpaid) {
    await cancelAtProvider(teamId, externalSubscriptionId, cancelAtPeriodEnd)
    await queryWithRLS(
      `UPDATE "subscriptions" SET status = 'canceled', "canceledAt" = NOW(), "updatedAt" = NOW() WHERE id = $1 AND status = 'expired'`,
      [id]
    )
  }
}
