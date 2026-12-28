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
import { subscriptionRowForNewSubscription, type BindableSubscriptionRow } from '@nextsparkjs/core/lib/billing/subscription-binding'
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

const LIVE = ['active', 'trialing', 'past_due']

interface SubscriptionRow {
  id: string
  teamId: string
  status: string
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
    if (data.status === 'incomplete') console.log(`[polar-webhook] Subscription ${externalId} is waiting for its first payment`)
    else console.error(`[polar-webhook] Event ${eventId}: subscription ${externalId} has a status core does not know (${data.status}); not applied`)
    return
  }
  const live = LIVE.includes(status)
  const ended = status === 'canceled' || status === 'expired'
  const customerId = (data.customerId as string | undefined) ?? null
  const modifiedAt = isoDate(data.modifiedAt) ?? isoDate(data.createdAt)
  const metadata = (data.metadata ?? {}) as Record<string, string | undefined>
  const teamId = metadata.teamId
  const isLate = (row: SubscriptionRow) => {
    const applied = row.metadata?.[STAMP_KEY]
    if (!modifiedAt || typeof applied !== 'string' || Date.parse(modifiedAt) >= Date.parse(applied)) return false
    console.log(`[polar-webhook] Event ${eventId} is older than the state applied to subscription ${externalId}, ignoring`)
    return true
  }

  if (teamId) await releaseFromOtherTeams(externalId, teamId)
  let bound = await queryOne<SubscriptionRow>(
    `SELECT id, "teamId", status, metadata FROM subscriptions
     WHERE "externalSubscriptionId" = $1 AND ("paymentProvider" IS NULL OR "paymentProvider" = 'polar')
     ORDER BY (status = ANY($2::text[])) DESC, "createdAt" DESC LIMIT 1 FOR UPDATE`,
    [externalId, LIVE]
  )
  if (bound && isLate(bound)) return
  if (!bound && !live && teamId) {
    await releaseWrongSubscription(teamId, externalId)
    // A row of 0.1.0-beta.212 or earlier can lack the subscription id: the end of the subscription is its end
    bound = await queryOne<SubscriptionRow>(
      `SELECT id, "teamId", status, metadata FROM subscriptions
       WHERE "teamId" = $1 AND "paymentProvider" = 'polar' AND "externalSubscriptionId" IS NULL AND status = ANY($2::text[])
         AND ("externalCustomerId" IS NULL OR "externalCustomerId" = $3)
       LIMIT 1 FOR UPDATE`,
      [teamId, LIVE, customerId]
    )
  }

  // The product is the plan the customer has now; the checkout's metadata is the one they first bought
  const product = planForProduct(data.productId)
  const planSlug = product?.slug ?? (bound ? undefined : metadata.planSlug)
  const planId = planSlug ? (await planRowOf(planSlug))?.id ?? null : null

  // An ended subscription that is live again is a new one for the team when it pays another since
  const replaced = bound && live && !LIVE.includes(bound.status) && await paysAnother(bound)
  let row: SubscriptionRow | null = bound
  if (!row || replaced) {
    if (!live) {
      console.log(`[polar-webhook] Subscription ${externalId} is ${data.status} and no team has it, ignoring`)
      return
    }
    const team = row?.teamId ?? teamId
    // Without them it may be a subscription of the project's own: never applied, never canceled
    if (!team || !planSlug || !planId) {
      console.error(`[polar-webhook] Event ${eventId}: subscription ${externalId} names no team, or no plan of the billing config; not applied`)
      return
    }
    await releaseWrongSubscription(team, externalId)
    row = await subscriptionRowForNewSubscription(team, {
      gateway: 'polar',
      eventId,
      bind: { provider: 'polar', externalSubscriptionId: externalId },
      notOlderThan: modifiedAt ? { at: modifiedAt, metadataKey: STAMP_KEY } : undefined,
      newRow: { planSlug, billingInterval: product?.interval ?? metadata.billingPeriod },
    })
    // Another first event of this subscription may have bound it while this one waited for the row
    if (!row || ((row as BindableSubscriptionRow).externalSubscriptionId === externalId && isLate(row))) return
  }
  if (!planId) console.warn(`[polar-webhook] Subscription ${externalId}: product ${data.productId} is no plan of the billing config, keeping the current plan`)

  // It had ended, and the team may be on the default plan since. An expired one stays expired while it is past_due
  if (bound && live) await endDefaultPlanForPaid(externalId, status === 'past_due' ? ['canceled', 'paused'] : ['expired', 'canceled', 'paused'])

  const cancelAtPeriodEnd = live && data.cancelAtPeriodEnd === true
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
      customerId,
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

/** Whether the team has another live subscription at a provider: `ended` is not the one it pays now. */
async function paysAnother(ended: SubscriptionRow): Promise<boolean> {
  return Boolean(await queryOne(
    `SELECT id FROM subscriptions WHERE "teamId" = $1 AND id <> $2 AND status = ANY($3::text[]) AND "externalSubscriptionId" IS NOT NULL`,
    [ended.teamId, ended.id, LIVE]
  ))
}

/*
 * 0.1.0-beta.212 and earlier found the row by the customer, so with one customer paying for two teams a row can hold
 * the subscription of the other team. The next two undo it, only on rows this handler has not written yet.
 */

/** Takes the subscription off the rows of teams it is not for, when the team it is for has a Polar row of its own. */
async function releaseFromOtherTeams(externalId: string, teamId: string) {
  await query(
    `UPDATE subscriptions SET "externalSubscriptionId" = NULL
     WHERE "externalSubscriptionId" = $1 AND "teamId" <> $2 AND "paymentProvider" = 'polar' AND metadata->>'${STAMP_KEY}' IS NULL
       AND EXISTS (SELECT 1 FROM subscriptions own WHERE own."teamId" = $2 AND own."paymentProvider" = 'polar')`,
    [externalId, teamId]
  )
}

/** Takes off the team's live row a subscription that Polar says is over or for another team: this one is not a second one then. */
async function releaseWrongSubscription(teamId: string, externalId: string) {
  const held = await queryOne<{ id: string; externalSubscriptionId: string }>(
    `SELECT id, "externalSubscriptionId" FROM subscriptions
     WHERE "teamId" = $1 AND status = ANY($2::text[]) AND "paymentProvider" = 'polar' AND "externalSubscriptionId" <> $3
       AND metadata->>'${STAMP_KEY}' IS NULL
     FOR UPDATE`,
    [teamId, LIVE, externalId]
  )
  if (!held) return
  const { isLivePolarSubscriptionOf } = await import('@nextsparkjs/core/lib/billing/gateways/polar')
  if (!await isLivePolarSubscriptionOf(held.externalSubscriptionId, teamId)) await query(`UPDATE subscriptions SET "externalSubscriptionId" = NULL WHERE id = $1`, [held.id])
}

/**
 * Polar's subscription status -> ours, or null when it changes nothing: the first payment is not in (`incomplete`), or
 * the status is newer than this code. `unpaid` (Polar gave up on the payment) and `trial_ended` (a trial without a
 * payment method) are `expired`, as our own grace period and trial job leave them: a payment brings them back.
 */
function mapPolarStatus(status: string): 'active' | 'trialing' | 'past_due' | 'paused' | 'canceled' | 'expired' | null {
  switch (status) {
    case 'active': return 'active'
    case 'trialing': return 'trialing'
    case 'past_due': return 'past_due'
    case 'paused': return 'paused'
    case 'canceled': return 'canceled'
    case 'trial_ended':
    case 'unpaid':
    case 'incomplete_expired': return 'expired'
    default: return null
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

function isoDate(value: unknown): string | null {
  const date = typeof value === 'string' && value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null
}
