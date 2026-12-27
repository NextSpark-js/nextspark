/**
 * Core Stripe Webhook Handler
 *
 * Provides handleStripeWebhook() — a reusable function that handles the full
 * Stripe subscription lifecycle. Themes/projects call this from their route file
 * and can extend it with onOneTimePaymentCompleted for their custom one-time purchases.
 *
 * Usage in route.ts:
 *   import { handleStripeWebhook } from '@nextsparkjs/core/lib/billing/stripe-webhook'
 *   export async function POST(request: NextRequest) {
 *     return handleStripeWebhook(request)
 *   }
 *
 * With theme extension:
 *   export async function POST(request: NextRequest) {
 *     return handleStripeWebhook(request, {
 *       onOneTimePaymentCompleted: async (session, { teamId, userId }) => {
 *         // theme-specific one-time payment logic
 *       }
 *     })
 *   }
 */

import { NextRequest } from 'next/server'
import { builtInWebhookRouteClosed } from './gateways/webhook-routes'
import { getBillingGateway } from './gateways/factory'
import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { query, queryOne } from '../db'
import { endDefaultPlanForPaid, fallbackToDefaultPlan } from './default-plan'
import { processWebhookEventOnce, webhookOutcomeResponse, isPaidSubscriptionOnDeletedTeamError } from './webhook-events'
import { planRowOf } from './plan-row'
import { subscriptionRowForNewSubscription } from './subscription-binding'
import type Stripe from 'stripe'
import type { InvoiceStatus, OneTimePaymentContext } from './types'

export type { OneTimePaymentContext }

/**
 * Provider-agnostic representation of a Stripe checkout session.
 * Avoids leaking `Stripe.Checkout.Session` SDK type to project code.
 */
export interface StripeSessionData {
  id: string
  amountTotal: number | null
  currency: string | null
  customerId: string | null
  subscriptionId: string | null
  metadata: Record<string, string>
  clientReferenceId: string | null
}

export interface StripeWebhookExtensions {
  /**
   * Called when the payment of a Stripe checkout session succeeds (checkout.session.completed, or
   * checkout.session.async_payment_succeeded for a delayed payment method), for a session
   * that is NOT a subscription checkout (no planSlug in metadata).
   * Use this for credit packs, one-time purchases, etc.
   */
  onOneTimePaymentCompleted?: (
    session: StripeSessionData,
    context: OneTimePaymentContext
  ) => Promise<void>
}

export async function handleStripeWebhook(
  request: NextRequest,
  extensions?: StripeWebhookExtensions
): Promise<Response> {
  // Provider 'none', a custom gateway, or a built-in name a registered gateway replaces: this route is closed
  if (builtInWebhookRouteClosed('stripe')) return Response.json({ error: 'Not found' }, { status: 404 })
  // 1. Get raw body and signature
  const payload = await request.text()
  const signature = request.headers.get('stripe-signature')

  if (!signature) {
    return Response.json({ error: 'No signature provided' }, { status: 400 })
  }

  // 2. Verify webhook signature (MANDATORY for security)
  // We use the factory singleton to avoid creating a new instance per request.
  // The result is cast to Stripe.Event since this is the Stripe-specific handler
  // and verifyWebhookSignature internally uses Stripe SDK's constructEvent.
  let event: Stripe.Event
  try {
    const gateway = await getBillingGateway()
    const verified = gateway.verifyWebhookSignature(payload, signature)
    // The webhook event data contains the full Stripe event structure
    // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
    event = { id: verified.id, type: verified.type, data: verified.data } as Stripe.Event
  } catch (error) {
    console.error('[stripe-webhook] Signature verification failed:', error)
    return Response.json({ error: 'Invalid signature' }, { status: 400 })
  }

  // 3. Claim the event and handle it once (see webhook-events.ts)
  try {
    const outcome = await processWebhookEventOnce('stripe', event.id, event.type, async () => {
      console.log(`[stripe-webhook] Processing event type: ${event.type}`)

      switch (event.type) {
        case 'checkout.session.completed': {
          // A bank debit or transfer completes the session days before the money arrives, or does not arrive: the
          // plan or the purchase waits for async_payment_succeeded
          const session = event.data.object as Stripe.Checkout.Session
          if (session.payment_status === 'unpaid') {
            console.warn(`[stripe-webhook] Checkout ${session.id} is not paid yet: it is applied on checkout.session.async_payment_succeeded, which this endpoint must receive`)
            break
          }
          await handleCheckoutCompleted(session, event.id, extensions)
          break
        }

        case 'checkout.session.async_payment_succeeded':
          await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session, event.id, extensions)
          break

        case 'invoice.paid':
          await handleInvoicePaid(event.data.object as Stripe.Invoice)
          break

        case 'invoice.payment_failed':
          await handlePaymentFailed(event.data.object as Stripe.Invoice)
          break

        case 'customer.subscription.updated':
          await handleSubscriptionUpdated(event.data.object as Stripe.Subscription)
          break

        case 'customer.subscription.deleted':
          await handleSubscriptionDeleted(event.data.object as Stripe.Subscription)
          break

        default:
          console.log(`[stripe-webhook] Unhandled event type: ${event.type}`)
      }
    }, isPaidSubscriptionOnDeletedTeamError)
    if (outcome !== 'processed') console.log(`[stripe-webhook] Event ${event.id}: ${outcome}, skipping`)
    return webhookOutcomeResponse(outcome)
  } catch (error) {
    console.error('[stripe-webhook] Handler error:', error)
    return Response.json({ error: 'Handler failed' }, { status: 500 })
  }
}

/**
 * Handle a checkout session whose payment succeeded
 * - If session has a planSlug → subscription checkout, update subscription in DB
 * - Otherwise → one-time payment, delegate to extensions.onOneTimePaymentCompleted
 */
async function handleCheckoutCompleted(
  session: Stripe.Checkout.Session,
  eventId: string,
  extensions?: StripeWebhookExtensions
) {
  const teamId = session.metadata?.teamId || session.client_reference_id
  if (!teamId) {
    console.warn('[stripe-webhook] checkout.session.completed has no teamId in metadata — skipping (likely a test/synthetic event)')
    return
  }

  const planSlug = session.metadata?.planSlug
  const userId = session.metadata?.userId || 'system'

  // One-time payment (no planSlug = not a subscription checkout)
  if (!planSlug) {
    if (extensions?.onOneTimePaymentCompleted) {
      console.log(`[stripe-webhook] One-time payment for team ${teamId}, delegating to theme extension`)
      const sessionData: StripeSessionData = {
        id: session.id,
        amountTotal: session.amount_total,
        currency: session.currency,
        customerId: typeof session.customer === 'string' ? session.customer : session.customer?.id ?? null,
        subscriptionId: typeof session.subscription === 'string' ? session.subscription : null,
        metadata: (session.metadata ?? {}) as Record<string, string>,
        clientReferenceId: session.client_reference_id ?? null,
      }
      await extensions.onOneTimePaymentCompleted(sessionData, { teamId, userId })
    } else {
      console.log(`[stripe-webhook] One-time payment for team ${teamId} — no handler registered, skipping`)
    }
    return
  }

  // Subscription checkout
  const subscriptionId = session.subscription as string
  const customerId = session.customer as string
  const billingPeriod = session.metadata?.billingPeriod || 'monthly'

  console.log(`[stripe-webhook] Checkout completed for team ${teamId}, plan: ${planSlug}`)

  // Get plan ID from slug (CRITICAL: must update plan after checkout!)
  const planId = (await planRowOf(planSlug))?.id ?? null

  if (!planId) {
    console.warn(`[stripe-webhook] Plan ${planSlug} not found in database, keeping current plan`)
  }

  // The team's current row, or its latest one when its subscription ended (#300)
  const row = await subscriptionRowForNewSubscription(teamId, {
    gateway: 'stripe',
    eventId,
    // a plan that is not ours may be a project's own subscription: never canceled
    bind: subscriptionId && planId ? { provider: 'stripe', externalSubscriptionId: subscriptionId, replacesOtherProvider: true } : undefined,
    newRow: { planSlug, billingInterval: billingPeriod },
  })
  if (!row) return

  // Update subscription with Stripe IDs AND new plan (direct query - webhook has no user context)
  if (planId) {
    await query(
      `UPDATE subscriptions
       SET "externalSubscriptionId" = $1,
           "externalCustomerId" = $2,
           "paymentProvider" = 'stripe',
           "planId" = $3,
           "billingInterval" = $4,
           status = 'active',
           "canceledAt" = NULL,
           "cancelAtPeriodEnd" = false,
           "updatedAt" = NOW()
       WHERE id = $5`,
      [subscriptionId, customerId, planId, billingPeriod, row.id]
    )
  } else {
    // Fallback: update without changing plan (should not happen normally)
    await query(
      `UPDATE subscriptions
       SET "externalSubscriptionId" = $1,
           "externalCustomerId" = $2,
           "paymentProvider" = 'stripe',
           status = 'active',
           "canceledAt" = NULL,
           "cancelAtPeriodEnd" = false,
           "updatedAt" = NOW()
       WHERE id = $3`,
      [subscriptionId, customerId, row.id]
    )
  }

  // Log billing event
  await logBillingEvent({
    subscriptionId: row.id,
    type: 'payment',
    status: 'succeeded',
    amount: session.amount_total || 0,
    currency: session.currency || 'usd',
    stripeEventId: session.id,
  })
}

/** A Stripe subscription reference: the id, or the expanded object. */
type SubscriptionRef = string | { id?: string } | null | undefined

const refId = (ref: SubscriptionRef) => (typeof ref === 'string' ? ref : ref?.id) || null

/**
 * The subscription an invoice belongs to. With the pinned `2025-08-27.basil` API it is
 * `invoice.parent.subscription_details.subscription`; the pre-basil `invoice.subscription` is still accepted, and
 * the lines (`parent.subscription_item_details.subscription`) are the last resort. Each is an id or an object.
 */
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const loose = invoice as unknown as {
    parent?: { subscription_details?: { subscription?: SubscriptionRef } | null } | null
    subscription?: SubscriptionRef
    lines?: { data?: Array<{
      subscription?: SubscriptionRef
      parent?: { subscription_item_details?: { subscription?: SubscriptionRef } | null } | null
    }> }
  }
  const direct = refId(loose.parent?.subscription_details?.subscription) ?? refId(loose.subscription)
  if (direct) return direct
  for (const line of loose.lines?.data ?? []) {
    const id = refId(line.parent?.subscription_item_details?.subscription) ?? refId(line.subscription)
    if (id) return id
  }
  return null
}

/**
 * Handle invoice.paid
 * Subscription payment succeeded, update period dates and sync invoice
 */
async function handleInvoicePaid(invoice: Stripe.Invoice) {
  const subscriptionId = invoiceSubscriptionId(invoice)

  if (!subscriptionId) {
    console.log('[stripe-webhook] Invoice has no subscription ID, skipping')
    return
  }

  console.log(`[stripe-webhook] Invoice paid for subscription ${subscriptionId}`)

  // An old invoice can be paid after its subscription was canceled: it is recorded, and nothing comes back
  await endDefaultPlanForPaid(subscriptionId)
  if (invoice.lines?.data?.[0]) {
    const line = invoice.lines.data[0]
    await query(
      `UPDATE subscriptions
       SET status = 'active',
           "currentPeriodStart" = to_timestamp($1),
           "currentPeriodEnd" = to_timestamp($2),
           "updatedAt" = NOW()
       WHERE "externalSubscriptionId" = $3 AND status <> 'canceled'`,
      [line.period.start, line.period.end, subscriptionId]
    )
  } else {
    await query(
      `UPDATE subscriptions
       SET status = 'active',
           "updatedAt" = NOW()
       WHERE "externalSubscriptionId" = $1 AND status <> 'canceled'`,
      [subscriptionId]
    )
  }

  await syncInvoiceToDatabase(invoice, 'paid')
}

/**
 * Handle invoice.payment_failed
 * Payment failed, mark subscription as past_due and sync invoice
 */
async function handlePaymentFailed(invoice: Stripe.Invoice) {
  const subscriptionId = invoiceSubscriptionId(invoice)

  if (!subscriptionId) {
    console.log('[stripe-webhook] Invoice has no subscription ID, skipping')
    return
  }

  console.log(`[stripe-webhook] Payment failed for subscription ${subscriptionId}`)

  await query(
    `UPDATE subscriptions
     SET status = 'past_due',
         "updatedAt" = NOW()
     WHERE "externalSubscriptionId" = $1 AND status <> 'canceled'`,
    [subscriptionId]
  )

  await syncInvoiceToDatabase(invoice, 'failed')
}

/**
 * Handle customer.subscription.updated
 * Subscription status or settings changed (including plan changes)
 */
async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  const statusMap: Record<string, string> = {
    trialing: 'trialing',
    active: 'active',
    past_due: 'past_due',
    canceled: 'canceled',
    unpaid: 'past_due',
    incomplete: 'past_due',
    incomplete_expired: 'expired',
    paused: 'paused',
  }

  const ourStatus = statusMap[subscription.status] || 'active'

  console.log(
    `[stripe-webhook] Subscription updated ${subscription.id}, status: ${subscription.status} -> ${ourStatus}`
  )

  // basil moved the period from the subscription to its items; the pre-basil field is the fallback.
  const expandedSubscription = subscription as Stripe.Subscription & { current_period_end?: number }
  const firstItem = subscription.items.data[0] as (Stripe.SubscriptionItem & { current_period_end?: number }) | undefined

  const periodEnd = firstItem?.current_period_end ?? expandedSubscription.current_period_end ?? null
  const priceId = subscription.items.data[0]?.price.id

  // Build dynamic SET clause and params
  let paramIdx = 1
  const setClauses: string[] = [
    `status = $${paramIdx++}`,
    `"cancelAtPeriodEnd" = $${paramIdx++}`,
  ]
  const params: (string | number | boolean | null)[] = [
    ourStatus,
    subscription.cancel_at_period_end,
  ]

  // Only update currentPeriodEnd if available (basil keeps it on the items)
  if (periodEnd !== null) {
    setClauses.push(`"currentPeriodEnd" = to_timestamp($${paramIdx++})`)
    params.push(periodEnd)
  }

  setClauses.push(`"updatedAt" = NOW()`)

  if (priceId) {
    // Find plan by price ID from billing registry (providerPriceIds)
    const planConfig = BILLING_REGISTRY.plans.find(p =>
      p.providerPriceIds?.monthly === priceId || p.providerPriceIds?.yearly === priceId
    )

    if (planConfig) {
      const planResult = await planRowOf(planConfig.slug)

      if (planResult) {
        setClauses.push(`"planId" = $${paramIdx++}`)
        params.push(planResult.id)
      }
    }
  }

  if (ourStatus === 'active') await endDefaultPlanForPaid(subscription.id)

  // subscriptionId is always the last param for the WHERE clause. A canceled subscription is over for good in Stripe:
  // an older event that arrives late does not bring it back
  const subIdIdx = paramIdx++
  params.push(subscription.id)

  await query(
    `UPDATE subscriptions
     SET ${setClauses.join(', ')}
     WHERE "externalSubscriptionId" = $${subIdIdx} AND status <> 'canceled'`,
    params
  )
}

/**
 * Handle customer.subscription.deleted
 * Subscription was canceled: the team goes back to the default plan (none in the paid model, #739)
 */
async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  console.log(`[stripe-webhook] Subscription deleted ${subscription.id}`)

  const ended = await query<{ id: string; teamId: string }>(
    `SELECT id, "teamId" FROM subscriptions WHERE "externalSubscriptionId" = $1`,
    [subscription.id]
  )
  for (const row of ended.rows) {
    await fallbackToDefaultPlan(row.teamId, { endSubscriptionId: row.id, endStatus: 'canceled' })
  }
}

/**
 * Log billing event for audit trail
 * Uses direct query (bypasses RLS) since webhooks have no user context
 */
async function logBillingEvent(params: {
  subscriptionId: string
  type: string
  status: string
  amount: number
  currency: string
  stripeEventId: string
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
      JSON.stringify({ stripeEventId: params.stripeEventId }),
    ]
  )
}

/**
 * Sync Stripe invoice to local database
 * Uses direct query (bypasses RLS) since webhooks have no user context
 */
async function syncInvoiceToDatabase(invoice: Stripe.Invoice, status: InvoiceStatus) {
  const subscriptionId = invoiceSubscriptionId(invoice)

  if (!subscriptionId) {
    console.warn('[stripe-webhook] Invoice has no subscription, cannot sync to invoices table')
    return
  }

  const subResult = await query<{ teamId: string }>(
    `SELECT "teamId" FROM subscriptions WHERE "externalSubscriptionId" = $1`,
    [subscriptionId]
  )

  if (!subResult.rows[0]) {
    console.warn(`[stripe-webhook] No subscription found for ${subscriptionId}, cannot sync invoice`)
    return
  }

  const teamId = subResult.rows[0].teamId
  const invoiceNumber = invoice.number || invoice.id
  const amountInDollars = invoice.total / 100

  await query(
    `INSERT INTO invoices (
      id, "teamId", "invoiceNumber", date, amount, currency, status, "pdfUrl", description
    ) VALUES (
      gen_random_uuid()::text, $1, $2, to_timestamp($3), $4, $5, $6::invoice_status, $7, $8
    )
    ON CONFLICT ("teamId", "invoiceNumber") DO UPDATE SET
      status = EXCLUDED.status,
      "pdfUrl" = EXCLUDED."pdfUrl",
      "updatedAt" = NOW()`,
    [
      teamId,
      invoiceNumber,
      invoice.created,
      amountInDollars,
      invoice.currency.toUpperCase(),
      status,
      invoice.invoice_pdf || invoice.hosted_invoice_url || null,
      invoice.description || `Invoice ${invoiceNumber}`,
    ]
  )

  console.log(`[stripe-webhook] Invoice ${invoiceNumber} synced for team ${teamId} with status ${status}`)
}
