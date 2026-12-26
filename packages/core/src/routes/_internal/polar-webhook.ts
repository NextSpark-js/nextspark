/**
 * Polar.sh Webhook Handler
 *
 * Processes Polar webhook events for subscription lifecycle management.
 * CRITICAL: Verifies webhook signatures using ALL request headers.
 *
 * Polar event types:
 * - checkout.created / checkout.updated
 * - subscription.created / subscription.updated / subscription.canceled
 * - order.created / order.paid
 *
 * NOTE: This handler uses direct query() calls (bypassing RLS) because:
 * 1. Webhooks have no user context (no session, no auth)
 * 2. RLS policies require user membership which webhooks can't satisfy
 * 3. Webhook signature verification provides security at the API level
 */

import { NextRequest, NextResponse } from 'next/server'
import { query, queryOne } from '@nextsparkjs/core/lib/db'

// Polar webhook verification - import from gateway
import { builtInWebhookRouteClosed } from '@nextsparkjs/core/lib/billing/gateways/webhook-routes'
import { getBillingGateway } from '@nextsparkjs/core/lib/billing/gateways/factory'
import { processWebhookEventOnce, webhookOutcomeResponse, isPaidSubscriptionOnDeletedTeamError } from '@nextsparkjs/core/lib/billing/webhook-events'
import { planRowOf } from '@nextsparkjs/core/lib/billing/plan-row'
import { subscriptionRowForNewSubscription } from '@nextsparkjs/core/lib/billing/subscription-binding'
import type { PolarWebhookExtensions } from '@nextsparkjs/core/lib/billing/polar-webhook'
import { endDefaultPlanForPaid } from '@nextsparkjs/core/lib/billing/default-plan'

/** Loads a project's Polar webhook extensions; core's route passes none. */
export type PolarWebhookExtensionsLoader = () => Promise<PolarWebhookExtensions>

const noExtensions: PolarWebhookExtensionsLoader = async () => ({})

/**
 * The Polar webhook Route Handler, before rate limiting. The project hook for
 * one-time payments (`extensions.onOneTimePaymentCompleted`) comes from
 * `loadExtensions`, called only for `order.paid`.
 */
export function createPolarWebhookHandler(loadExtensions: PolarWebhookExtensionsLoader = noExtensions) {
  return (request: NextRequest) => handlePolarWebhook(request, loadExtensions)
}

async function handlePolarWebhook(request: NextRequest, loadExtensions: PolarWebhookExtensionsLoader): Promise<NextResponse> {
  // Provider 'none', a custom gateway, or a built-in name a registered gateway replaces: this route is closed
  if (builtInWebhookRouteClosed('polar')) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // 1. Get raw body and ALL headers (Polar needs full headers for verification)
  const payload = await request.text()
  const headers: Record<string, string> = {}

  request.headers.forEach((value, key) => {
    headers[key] = value
  })

  // Verify required Polar webhook headers
  if (!headers['webhook-id'] || !headers['webhook-signature'] || !headers['webhook-timestamp']) {
    return NextResponse.json(
      { error: 'Missing required webhook headers (webhook-id, webhook-signature, webhook-timestamp)' },
      { status: 400 }
    )
  }

  // 2. Verify webhook signature (MANDATORY for security)
  let event: { id: string; type: string; data: Record<string, unknown> }
  try {
    const gateway = await getBillingGateway()
    event = gateway.verifyWebhookSignature(payload, headers)
  } catch (error) {
    console.error('[polar-webhook] Signature verification failed:', error)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  // 3. Claim the event and handle it once (see lib/billing/webhook-events.ts)
  const eventId = event.id || headers['webhook-id']

  try {
    const outcome = await processWebhookEventOnce('polar', eventId, event.type, async () => {
      console.log(`[polar-webhook] Processing event type: ${event.type}`)

      switch (event.type) {
        case 'checkout.updated':
          await handleCheckoutUpdated(event.data, eventId)
          break

        case 'subscription.created':
          await handleSubscriptionCreated(event.data)
          break

        case 'subscription.updated':
          await handleSubscriptionUpdated(event.data)
          break

        case 'subscription.canceled':
          await handleSubscriptionCanceled(event.data)
          break

        case 'order.paid':
          await handleOrderPaid(event.data, eventId, await loadExtensions())
          break

        default:
          console.log(`[polar-webhook] Unhandled event type: ${event.type}`)
      }
    }, isPaidSubscriptionOnDeletedTeamError)
    if (outcome !== 'processed') console.log(`[polar-webhook] Event ${eventId}: ${outcome}, skipping`)
    return webhookOutcomeResponse(outcome) as NextResponse
  } catch (error) {
    console.error('[polar-webhook] Handler error:', error)
    return NextResponse.json({ error: 'Handler failed' }, { status: 500 })
  }
}

// ===========================================
// POLAR EVENT HANDLERS
// ===========================================

/**
 * Handle checkout.updated
 * Polar fires this when a checkout session is completed (status changes to 'succeeded')
 */
async function handleCheckoutUpdated(data: Record<string, unknown>, eventId: string) {
  const status = data.status as string
  if (status !== 'succeeded') {
    console.log(`[polar-webhook] Checkout status: ${status}, ignoring (only process succeeded)`)
    return
  }

  const metadata = data.metadata as Record<string, string> | undefined
  const teamId = metadata?.teamId
  if (!teamId) {
    console.warn('[polar-webhook] No teamId in checkout metadata')
    return
  }

  const subscriptionId = data.subscriptionId as string | undefined
  const customerId = data.customerId as string | undefined
  const planSlug = metadata?.planSlug
  const billingPeriod = metadata?.billingPeriod || 'monthly'

  console.log(`[polar-webhook] Checkout completed for team ${teamId}, plan: ${planSlug}`)

  // Get plan ID from slug
  const planId = planSlug ? (await planRowOf(planSlug))?.id ?? null : null

  if (!planId) {
    console.warn(`[polar-webhook] Plan ${planSlug} not found in database, keeping current plan`)
  }

  // The team's current row, or its latest one when its subscription ended (#300)
  const row = await subscriptionRowForNewSubscription(teamId, {
    gateway: 'polar',
    eventId,
    // without a plan it may be a project's own subscription: never canceled
    bind: subscriptionId && planSlug ? { provider: 'polar', externalSubscriptionId: subscriptionId, replacesOtherProvider: true } : undefined,
    newRow: planSlug ? { planSlug, billingInterval: billingPeriod } : undefined,
  })
  if (!row) return

  // Update subscription with Polar IDs
  if (planId) {
    await query(
      `UPDATE subscriptions
       SET "externalSubscriptionId" = $1,
           "externalCustomerId" = $2,
           "paymentProvider" = 'polar',
           "planId" = $3,
           "billingInterval" = $4,
           status = 'active',
           "canceledAt" = NULL,
           "cancelAtPeriodEnd" = false,
           "updatedAt" = NOW()
       WHERE id = $5`,
      [subscriptionId || null, customerId || null, planId, billingPeriod, row.id]
    )
  } else {
    await query(
      `UPDATE subscriptions
       SET "externalSubscriptionId" = $1,
           "externalCustomerId" = $2,
           "paymentProvider" = 'polar',
           status = 'active',
           "canceledAt" = NULL,
           "cancelAtPeriodEnd" = false,
           "updatedAt" = NOW()
       WHERE id = $3`,
      [subscriptionId || null, customerId || null, row.id]
    )
  }

  // Log billing event
  const amount = data.amount as number | undefined
  const currency = data.currency as string | undefined
  await logBillingEvent({
    subscriptionId: row.id,
    type: 'payment',
    status: 'succeeded',
    amount: amount || 0,
    currency: currency || 'usd',
    polarEventId: eventId,
  })
}

/**
 * Handle subscription.created
 * New subscription was created in Polar
 */
async function handleSubscriptionCreated(data: Record<string, unknown>) {
  const polarSubId = data.id as string
  const polarCustomerId = data.customerId as string | undefined
  const status = mapPolarStatus(data.status as string)

  console.log(`[polar-webhook] Subscription created: ${polarSubId}, status: ${status}`)

  // Try to find existing subscription by customer ID
  if (polarCustomerId) {
    await query(
      `UPDATE subscriptions
       SET "externalSubscriptionId" = $1,
           status = $2,
           "paymentProvider" = 'polar',
           "updatedAt" = NOW()
       WHERE "externalCustomerId" = $3 AND ("externalSubscriptionId" IS NULL OR "externalSubscriptionId" = $1)`,
      [polarSubId, status, polarCustomerId]
    )
  }
}

/**
 * Handle subscription.updated
 * Subscription status or plan changed
 */
async function handleSubscriptionUpdated(data: Record<string, unknown>) {
  const polarSubId = data.id as string
  const status = mapPolarStatus(data.status as string)
  const cancelAtPeriodEnd = (data.cancelAtPeriodEnd as boolean) ?? false

  console.log(`[polar-webhook] Subscription updated ${polarSubId}, status: ${status}`)

  if (status === 'active') await endDefaultPlanForPaid(polarSubId)

  // Update subscription status
  await query(
    `UPDATE subscriptions
     SET status = $1,
         "cancelAtPeriodEnd" = $2,
         "updatedAt" = NOW()
     WHERE "externalSubscriptionId" = $3`,
    [status, cancelAtPeriodEnd, polarSubId]
  )
}

/**
 * Handle subscription.canceled
 * Subscription was canceled (revoked) in Polar
 */
async function handleSubscriptionCanceled(data: Record<string, unknown>) {
  const polarSubId = data.id as string

  console.log(`[polar-webhook] Subscription canceled ${polarSubId}`)

  await query(
    `UPDATE subscriptions
     SET status = 'canceled',
         "canceledAt" = NOW(),
         "updatedAt" = NOW()
     WHERE "externalSubscriptionId" = $1`,
    [polarSubId]
  )
}

/**
 * Handle order.paid
 * Payment was completed for an order (Polar's equivalent of invoice.paid).
 * - With subscriptionId: recurring subscription payment → mark active, log billing event
 * - Without subscriptionId: one-time purchase → delegate to extensions.onOneTimePaymentCompleted
 */
async function handleOrderPaid(
  data: Record<string, unknown>,
  eventId: string,
  extensions?: PolarWebhookExtensions
) {
  const subscriptionId = data.subscriptionId as string | undefined
  const amount = data.amount as number | undefined
  const currency = data.currency as string | undefined

  console.log(`[polar-webhook] Order paid: ${eventId}`)

  if (subscriptionId) {
    // Recurring subscription payment — mark active and log
    await endDefaultPlanForPaid(subscriptionId)
    await query(
      `UPDATE subscriptions
       SET status = 'active',
           "updatedAt" = NOW()
       WHERE "externalSubscriptionId" = $1 AND status <> 'canceled'`,
      [subscriptionId]
    )

    const sub = await queryOne<{ id: string }>(
      `SELECT id FROM subscriptions WHERE "externalSubscriptionId" = $1 LIMIT 1`,
      [subscriptionId]
    )
    if (sub) {
      await query(
        `INSERT INTO "billing_events" ("subscriptionId", type, status, amount, currency, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          sub.id,
          'payment',
          'succeeded',
          amount || 0,
          currency || 'usd',
          JSON.stringify({ polarEventId: eventId })
        ]
      )
    }
  } else {
    // One-time purchase — log it, then delegate to project-level extension.
    // Retries are deduplicated by the claim in handlePolarWebhook.
    const metadata = (data.metadata as Record<string, string>) ?? {}
    const teamId = metadata.teamId ?? ''
    const userId = metadata.userId ?? ''

    const subForIdempotency = teamId
      ? await queryOne<{ id: string }>(
          `SELECT id FROM subscriptions WHERE "teamId" = $1 LIMIT 1`,
          [teamId]
        )
      : null

    if (subForIdempotency) {
      await query(
        `INSERT INTO "billing_events" ("subscriptionId", type, status, amount, currency, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          subForIdempotency.id,
          'payment',
          'succeeded',
          amount ?? 0,
          currency ?? 'usd',
          JSON.stringify({ polarEventId: eventId }),
        ]
      )
    } else {
      console.warn(`[polar-webhook] One-time order ${eventId}: no subscription found for teamId "${teamId}", idempotency record skipped`)
    }

    if (extensions?.onOneTimePaymentCompleted) {
      await extensions.onOneTimePaymentCompleted(
        {
          id: (data.id as string) ?? eventId,
          amount: amount ?? 0,
          currency: currency ?? 'usd',
          metadata,
          customerId: data.customerId as string | undefined,
          externalCustomerId: data.externalCustomerId as string | undefined,
          productId: data.productId as string | undefined,
        },
        { teamId, userId }
      )
    } else {
      console.log(`[polar-webhook] One-time order ${eventId} — no extension handler configured`)
    }
  }
}

// ===========================================
// HELPERS
// ===========================================

/**
 * Map Polar subscription status to our internal status
 */
function mapPolarStatus(polarStatus: string): string {
  const statusMap: Record<string, string> = {
    active: 'active',
    trialing: 'trialing',
    past_due: 'past_due',
    canceled: 'canceled',
    incomplete: 'past_due',
    incomplete_expired: 'expired',
    unpaid: 'past_due',
    revoked: 'canceled',
  }
  return statusMap[polarStatus] || polarStatus
}

/**
 * Log billing event for audit trail.
 * Also serves as idempotency record (polarEventId in metadata).
 */
async function logBillingEvent(params: {
  subscriptionId: string
  type: string
  status: string
  amount: number
  currency: string
  polarEventId: string
}) {
  await query(
    `INSERT INTO "billing_events" ("subscriptionId", type, status, amount, currency, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      params.subscriptionId,
      params.type,
      params.status,
      params.amount,
      params.currency,
      JSON.stringify({ polarEventId: params.polarEventId })
    ]
  )
}
