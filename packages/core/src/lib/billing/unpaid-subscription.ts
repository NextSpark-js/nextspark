/**
 * A subscription our grace period ended is still alive at the provider, which keeps retrying its payment. A team that
 * subscribes again would then pay for both, so the checkout cancels the old one at the provider first.
 */

import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { queryWithRLS } from '../db'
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
 * Cancels the team's unpaid subscriptions at the provider and closes their rows. Call it before a new checkout.
 *
 * @returns the customer they belong to at the provider, for the new checkout to reuse; null when there is none
 * @throws when the provider does not confirm it (network, 5xx, permissions): a checkout is not safe then
 */
export async function cancelUnpaidSubscriptions(teamId: string): Promise<string | null> {
  // An `expired` row with "canceledAt" and no scheduled cancellation was ended by the provider, not by the grace period
  const unpaid = await queryWithRLS<{ id: string; externalSubscriptionId: string; externalCustomerId: string | null }>(
    `SELECT id, "externalSubscriptionId", "externalCustomerId" FROM "subscriptions"
     WHERE "teamId" = $1 AND status = 'expired' AND ("canceledAt" IS NULL OR "cancelAtPeriodEnd") AND "externalSubscriptionId" IS NOT NULL
       AND ("paymentProvider" IS NULL OR "paymentProvider" = $2)
     ORDER BY "createdAt" DESC`,
    [teamId, BILLING_REGISTRY.provider]
  )
  if (unpaid.length === 0) return null

  const gateway = await getBillingGateway()
  for (const { id, externalSubscriptionId } of unpaid) {
    try {
      await gateway.cancelSubscriptionImmediately(externalSubscriptionId).catch(error => {
        // Lemon Squeezy: its cancellation stops the future payments, which is what matters here
        if (isBillingOperationNotSupported(error)) return gateway.cancelSubscriptionAtPeriodEnd(externalSubscriptionId)
        throw error
      })
    } catch (error) {
      if (!isAlreadyOver(error)) throw error
      console.warn(`[billing] Subscription ${externalSubscriptionId} of team ${teamId} could not be canceled, it is over at the provider`)
    }
    await queryWithRLS(
      `UPDATE "subscriptions" SET status = 'canceled', "canceledAt" = NOW(), "updatedAt" = NOW() WHERE id = $1 AND status = 'expired'`,
      [id]
    )
  }
  return unpaid.find(row => row.externalCustomerId)?.externalCustomerId ?? null
}
