/**
 * Polar.sh Webhook Handler
 *
 * Processes Polar webhook events for subscription lifecycle management.
 * CRITICAL: Verifies webhook signatures using ALL request headers.
 *
 * Polar event types applied:
 * - subscription.created / active / updated / canceled / uncanceled / revoked: each carries the whole subscription
 * - order.paid: a payment, recorded; a one-time purchase also goes to the project's extension
 * checkout.updated is not: it comes without the id of the subscription it creates, and every subscription event carries
 * the checkout's metadata (the team and the plan).
 *
 * NOTE: This handler uses direct query() calls (bypassing RLS) because:
 * 1. Webhooks have no user context (no session, no auth)
 * 2. RLS policies require user membership which webhooks can't satisfy
 * 3. Webhook signature verification provides security at the API level
 */

import { NextRequest, NextResponse } from 'next/server'
import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { query, queryOne } from '@nextsparkjs/core/lib/db'

// Polar webhook verification - import from gateway
import { builtInWebhookRouteClosed } from '@nextsparkjs/core/lib/billing/gateways/webhook-routes'
import { getBillingGateway } from '@nextsparkjs/core/lib/billing/gateways/factory'
import { processWebhookEventOnce, webhookOutcomeResponse, isPaidSubscriptionOnDeletedTeamError } from '@nextsparkjs/core/lib/billing/webhook-events'
import { planRowOf } from '@nextsparkjs/core/lib/billing/plan-row'
import { subscriptionRowForNewSubscription } from '@nextsparkjs/core/lib/billing/subscription-binding'
import type { PolarWebhookExtensions } from '@nextsparkjs/core/lib/billing/polar-webhook'
import { endDefaultPlanForPaid, fallbackToDefaultPlan } from '@nextsparkjs/core/lib/billing/default-plan'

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
        case 'subscription.created':
        case 'subscription.active':
        case 'subscription.updated':
        case 'subscription.canceled':
        case 'subscription.uncanceled':
        case 'subscription.revoked':
          await handleSubscriptionEvent(event.data, eventId)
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

/** Where the row keeps Polar's `modified_at` of the last subscription state applied to it. */
const STAMP_KEY = 'polarModifiedAt'

interface SubscriptionRow {
  id: string
  teamId: string
  metadata: Record<string, unknown> | null
}

/**
 * Every subscription event carries the whole subscription, so the row is set from its state and not from the event's
 * name: a cancellation is `active` with `cancelAtPeriodEnd` until the paid period ends (`subscription.revoked`), and a
 * plan change is another `productId`. Polar does not guarantee the order: a state older than the one applied is ignored.
 */
async function handleSubscriptionEvent(data: Record<string, unknown>, eventId: string) {
  const externalId = data.id as string
  const status = mapPolarStatus(data.status as string)
  if (!status) {
    console.log(`[polar-webhook] Subscription ${externalId} is ${data.status}, waiting for its first payment`)
    return
  }
  const ended = status === 'canceled' || status === 'expired'
  const modifiedAt = isoDate(data.modifiedAt) ?? isoDate(data.createdAt)
  const metadata = (data.metadata ?? {}) as Record<string, string | undefined>

  const bound = await queryOne<SubscriptionRow>(
    `SELECT id, "teamId", metadata FROM subscriptions
     WHERE "externalSubscriptionId" = $1 AND ("paymentProvider" IS NULL OR "paymentProvider" = 'polar')
     ORDER BY "createdAt" DESC LIMIT 1 FOR UPDATE`,
    [externalId]
  )
  const applied = bound?.metadata?.[STAMP_KEY]
  if (modifiedAt && typeof applied === 'string' && Date.parse(modifiedAt) < Date.parse(applied)) {
    console.log(`[polar-webhook] Event ${eventId} is older than the state applied to subscription ${externalId}, ignoring`)
    return
  }

  // The product is the plan the customer has now; the checkout's metadata is the one they first bought
  const product = planForProduct(data.productId)
  const planSlug = product?.slug ?? (bound ? undefined : metadata.planSlug)
  const planId = planSlug ? (await planRowOf(planSlug))?.id ?? null : null

  let row: SubscriptionRow | null = bound
  if (!row) {
    if (ended) {
      console.log(`[polar-webhook] Subscription ${externalId} ended and no team has it, ignoring`)
      return
    }
    // Without them it may be a subscription of the project's own: never applied, never canceled
    if (!metadata.teamId || !planSlug) {
      console.warn(`[polar-webhook] Event ${eventId}: subscription ${externalId} names no team, or no plan of the billing config; not applied`)
      return
    }
    row = await subscriptionRowForNewSubscription(metadata.teamId, {
      gateway: 'polar',
      eventId,
      bind: planId ? { provider: 'polar', externalSubscriptionId: externalId } : undefined,
      notOlderThan: modifiedAt ? { at: modifiedAt, metadataKey: STAMP_KEY } : undefined,
      newRow: { planSlug, billingInterval: product?.interval ?? metadata.billingPeriod },
    })
    if (!row) return
  }
  if (!planId) console.warn(`[polar-webhook] Subscription ${externalId}: product ${data.productId} is no plan of the billing config, keeping the current plan`)

  // Our grace period may have ended it, and the team be on the default plan since. Not for past_due: it stays expired
  if (bound && (status === 'active' || status === 'trialing')) await endDefaultPlanForPaid(externalId)

  const cancelAtPeriodEnd = !ended && data.cancelAtPeriodEnd === true
  await query(
    `UPDATE subscriptions
     SET "externalSubscriptionId" = $1,
         "externalCustomerId" = COALESCE($2, "externalCustomerId"),
         "paymentProvider" = 'polar',
         -- fallbackToDefaultPlan ends it, below
         status = CASE WHEN $3 THEN status ELSE $4 END,
         "cancelAtPeriodEnd" = $5,
         "canceledAt" = CASE WHEN $3 OR $5 THEN COALESCE($6::timestamptz, "canceledAt", NOW()) ELSE NULL END,
         "currentPeriodStart" = COALESCE($7::timestamptz, "currentPeriodStart"),
         "currentPeriodEnd" = COALESCE($8::timestamptz, "currentPeriodEnd"),
         "trialEndsAt" = COALESCE($9::timestamptz, "trialEndsAt"),
         "planId" = COALESCE($10, "planId"),
         "billingInterval" = COALESCE($11, "billingInterval"),
         metadata = CASE WHEN $12::text IS NULL THEN metadata ELSE COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('${STAMP_KEY}', $12::text) END,
         "updatedAt" = NOW()
     WHERE id = $13`,
    [
      externalId,
      (data.customerId as string | undefined) ?? null,
      ended,
      status,
      cancelAtPeriodEnd,
      status === 'expired' ? null : isoDate(data.canceledAt),
      isoDate(data.currentPeriodStart),
      isoDate(data.currentPeriodEnd),
      isoDate(data.trialEnd),
      planId,
      product?.interval ?? (bound ? null : metadata.billingPeriod ?? null),
      modifiedAt,
      row.id,
    ]
  )
  if (ended) await fallbackToDefaultPlan(row.teamId, { endSubscriptionId: row.id, endStatus: status })
  console.log(`[polar-webhook] Subscription ${externalId} of team ${row.teamId}: ${data.status} -> ${status}`)
}

/**
 * Handle order.paid
 * Payment was completed for an order (Polar's equivalent of invoice.paid).
 * - With subscriptionId: recurring subscription payment → log billing event (its status comes with the subscription's own
 *   events, which Polar sends with every change)
 * - Without subscriptionId: one-time purchase → delegate to extensions.onOneTimePaymentCompleted
 */
async function handleOrderPaid(
  data: Record<string, unknown>,
  eventId: string,
  extensions?: PolarWebhookExtensions
) {
  const subscriptionId = data.subscriptionId as string | undefined
  // what the customer was charged, tax included; an order has no `amount`
  const amount = data.totalAmount as number | undefined
  const currency = data.currency as string | undefined

  console.log(`[polar-webhook] Order paid: ${eventId}`)

  if (subscriptionId) {
    // The first payment may arrive before the event that binds the subscription: the team's row then
    const teamId = [data, data.subscription as Record<string, unknown> | null | undefined]
      .map(source => (source?.metadata as Record<string, string> | undefined)?.teamId).find(Boolean) ?? null
    const sub = await queryOne<{ id: string }>(
      `SELECT id FROM subscriptions WHERE "externalSubscriptionId" = $1 OR "teamId" = $2
       ORDER BY ("externalSubscriptionId" IS NOT DISTINCT FROM $1) DESC, (status IN ('active', 'trialing', 'past_due')) DESC, "createdAt" DESC
       LIMIT 1`,
      [subscriptionId, teamId]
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
          externalCustomerId: (data.customer as { externalId?: string | null } | undefined)?.externalId ?? undefined,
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
 * Polar's subscription status -> ours, or null while the first payment is not in (`incomplete`): nothing is given yet.
 * `unpaid` is over (Polar gave up on the payment and revoked it), as our own grace period leaves it: `expired`, so a
 * payment that does arrive brings it back.
 */
function mapPolarStatus(status: string): 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' | null {
  switch (status) {
    case 'trialing': return 'trialing'
    case 'past_due': return 'past_due'
    case 'canceled': return 'canceled'
    case 'unpaid':
    case 'incomplete_expired': return 'expired'
    case 'incomplete': return null
    default: return 'active'
  }
}

/** The plan and interval whose `providerPriceIds` hold this product id (Polar's checkout takes products, not prices). */
function planForProduct(productId: unknown): { slug: string; interval: 'monthly' | 'yearly' } | null {
  if (!productId) return null
  for (const plan of BILLING_REGISTRY.plans) {
    if (plan.providerPriceIds?.monthly === productId) return { slug: plan.slug, interval: 'monthly' }
    if (plan.providerPriceIds?.yearly === productId) return { slug: plan.slug, interval: 'yearly' }
  }
  return null
}

/** The SDK gives dates as Date. */
function isoDate(value: unknown): string | null {
  const date = value instanceof Date ? value : typeof value === 'string' && value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null
}
