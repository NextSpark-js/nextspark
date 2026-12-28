/**
 * Polar.sh Payment Gateway Implementation
 *
 * Implements BillingGateway interface for Polar.sh.
 * Wraps Polar SDK types into provider-agnostic result types.
 *
 * Key differences from Stripe:
 * - Checkout uses `products: [productId]` (Polar product IDs, not Stripe price IDs)
 * - Cancel = "revoke" in Polar terminology (immediate)
 * - Customer portal via "customer sessions" (not a hosted portal page)
 * - Webhook verification requires ALL headers, not just a signature string
 * - The signature is checked here, not with the SDK's `validateEvent`: the one core installs only knows the secrets
 *   created before 8 September 2026, and rejects a valid event with a status or an event type newer than itself
 *
 * NOTE: In billing.config.ts, Polar's `providerPriceIds` should contain Polar **product IDs**
 * (not price IDs). Polar associates prices with products, so the product ID is used for checkout
 * and subscription plan changes.
 *
 * NOTE: Polar also offers @polar-sh/better-auth for direct Better Auth integration.
 * That is an ALTERNATIVE approach to this gateway. If you want the simpler plugin-based
 * approach (auto-create customer on signup, client-side checkout helpers), use the
 * Better Auth plugin instead of this gateway. The two approaches are mutually exclusive
 * for the same project - pick one.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { Polar } from '@polar-sh/sdk'
import { HTTPClient } from '@polar-sh/sdk/lib/http'
import type { CheckoutCreate } from '@polar-sh/sdk/models/components/checkoutcreate'
import type { CustomerCreate } from '@polar-sh/sdk/models/components/customercreate'
import { PlanService } from '../../services/plan.service'
import type { BillingGateway } from './interface'
import type {
  CheckoutSessionResult,
  PortalSessionResult,
  SubscriptionResult,
  CustomerResult,
  WebhookEventResult,
  CreateCheckoutParams,
  CreatePortalParams,
  CreateCustomerParams,
  UpdateSubscriptionParams,
  CreateOneTimeCheckoutParams,
} from './types'

/**
 * The version of Polar's API the installed SDK can read. Without the header Polar answers with its current one, and
 * from 2027-01 that one lacks fields this SDK requires: every checkout and plan change would fail.
 * ponytail: Polar retires a version some months after the next ones; move to a newer SDK, and this date with it, before.
 */
const POLAR_API_VERSION = '2026-10'

// Lazy-load Polar client to avoid initialization during build time
let polarInstance: Polar | null = null

function getPolar(): Polar {
  if (!polarInstance) {
    if (!process.env.POLAR_ACCESS_TOKEN) {
      throw new Error('POLAR_ACCESS_TOKEN is not configured')
    }
    const httpClient = new HTTPClient()
    httpClient.addHook('beforeRequest', request => { request.headers.set('Polar-Version', POLAR_API_VERSION) })
    polarInstance = new Polar({
      httpClient,
      accessToken: process.env.POLAR_ACCESS_TOKEN,
      server: process.env.POLAR_SERVER?.trim() === 'sandbox' ? 'sandbox' : 'production',
    })
  }
  return polarInstance
}

/**
 * Polar.sh implementation of the BillingGateway interface.
 * Maps Polar SDK types to provider-agnostic result types.
 */
/** How far the clock of a signed webhook may be from ours, as in the Standard Webhooks libraries. */
const WEBHOOK_TOLERANCE_SECONDS = 300

/**
 * Standard Webhooks: base64 HMAC-SHA256 of `<id>.<timestamp>.<body>`. The key of a secret created from 8 September 2026
 * is what follows `whsec_`, base64-decoded; the key of an older one is the bytes of the whole secret. Nothing in the
 * secret says which one it is, so both are tried, as Polar's own newer SDKs do.
 */
function isValidPolarSignature(body: string, headers: Record<string, string>, secret: string): boolean {
  const { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signatures } = headers
  if (!id || !signatures || !/^\d+$/.test(timestamp ?? '') || Math.abs(Date.now() / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false
  const keys = [Buffer.from(secret, 'utf-8')]
  if (secret.startsWith('whsec_')) keys.push(Buffer.from(secret.slice('whsec_'.length), 'base64'))
  return keys.filter(key => key.length > 0).some(key => {
    const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest()
    return signatures.split(' ').some(entry => {
      const [version, value] = entry.split(',')
      const given = Buffer.from(value ?? '', 'base64')
      return version === 'v1' && given.length === expected.length && timingSafeEqual(given, expected)
    })
  })
}

/** Polar's snake_case fields as the SDK names them. What the project or its customer wrote keeps its own keys. */
function camelCaseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelCaseKeys)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [
    key.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase()),
    key === 'metadata' || key === 'custom_field_data' ? inner : camelCaseKeys(inner),
  ]))
}

/**
 * Whether a subscription is, at Polar, the live one of this team. One Polar does not have is not: by the name of the
 * error, since Polar also answers 404 to every request for a retired version of its API. One that names
 * no team counts as the team's: nothing says otherwise.
 */
export async function isLivePolarSubscriptionOf(subscriptionId: string, teamId: string): Promise<boolean> {
  let subscription: { status?: unknown; metadata?: Record<string, unknown> }
  try {
    subscription = await getPolar().subscriptions.get({ id: subscriptionId })
  } catch (error) {
    const { error: name, rawValue } = error as { error?: string; rawValue?: unknown }
    if (name === 'ResourceNotFound') return false
    // A valid answer with a status this SDK does not know (`paused`, `trial_ended`)
    if (!rawValue || typeof rawValue !== 'object' || !('status' in rawValue)) throw error
    subscription = rawValue
  }
  const owner = subscription.metadata?.teamId
  return ['active', 'trialing', 'past_due'].includes(String(subscription.status)) && (typeof owner !== 'string' || owner === teamId)
}

export class PolarGateway implements BillingGateway {
  async createCheckoutSession(params: CreateCheckoutParams): Promise<CheckoutSessionResult> {
    const { teamId, planSlug, billingPeriod, successUrl, cancelUrl, customerEmail } = params

    // Get product ID from billing config (Polar uses product IDs, not price IDs)
    const productId = PlanService.getPriceId(planSlug, billingPeriod)
    if (!productId) {
      throw new Error(`No product ID configured for ${planSlug} ${billingPeriod}`)
    }

    const checkoutParams: CheckoutCreate = {
      products: [productId],
      successUrl,
      metadata: { teamId, planSlug, billingPeriod },
      ...(customerEmail && { customerEmail }),
      // Polar uses returnUrl for back navigation (equivalent to Stripe's cancel_url)
      ...(cancelUrl && { returnUrl: cancelUrl }),
    }

    const result = await getPolar().checkouts.create(checkoutParams)

    return {
      id: result.id,
      url: result.url ?? null,
    }
  }

  async createOneTimeCheckout(params: CreateOneTimeCheckoutParams): Promise<CheckoutSessionResult> {
    const { teamId, priceId, successUrl, cancelUrl, customerEmail, customerId, metadata } = params

    // In Polar, priceId maps to a product ID (same convention as providerPriceIds in billing.config.ts).
    // One-time vs recurring is determined by the product type configured in the Polar dashboard.
    // Note: quantity is not a direct checkout parameter in Polar — configure it at the product level.
    const checkoutParams: CheckoutCreate = {
      products: [priceId],
      successUrl,
      metadata: { teamId, ...metadata },
      allowTrial: false, // one-time purchases should never start a trial
      ...(cancelUrl && { returnUrl: cancelUrl }),
      ...(customerEmail && { customerEmail }),
      ...(customerId && { customerId }),
    }

    const result = await getPolar().checkouts.create(checkoutParams)
    return { id: result.id, url: result.url ?? null }
  }

  async createPortalSession(params: CreatePortalParams): Promise<PortalSessionResult> {
    const { customerId, returnUrl } = params

    // Polar uses "customer sessions" to provide portal access
    const result = await getPolar().customerSessions.create({
      customerId,
    })

    // customerPortalUrl already includes the return context
    return {
      url: result.customerPortalUrl,
    }
  }

  verifyWebhookSignature(
    payload: string | Buffer,
    signatureOrHeaders: string | Record<string, string>
  ): WebhookEventResult {
    const webhookSecret = process.env.POLAR_WEBHOOK_SECRET
    if (!webhookSecret) {
      throw new Error('POLAR_WEBHOOK_SECRET is not configured')
    }

    // Polar requires ALL headers for verification, not just a signature
    const headers = typeof signatureOrHeaders === 'string'
      ? { 'webhook-id': '', 'webhook-timestamp': '', 'webhook-signature': signatureOrHeaders }
      : signatureOrHeaders

    const body = typeof payload === 'string' ? payload : payload.toString('utf-8')
    if (!isValidPolarSignature(body, headers, webhookSecret.trim())) {
      throw new Error('Polar webhook verification failed: the signature does not match the body, or its timestamp is outside the tolerance')
    }
    const event = JSON.parse(body) as { type?: unknown; data?: unknown }
    if (typeof event.type !== 'string' || !event.data || typeof event.data !== 'object') throw new Error('Polar webhook has no type or data')
    // The event's id is only in this header, the same on every retry: Polar's body has none
    return { id: headers['webhook-id'], type: event.type, data: camelCaseKeys(event.data) as Record<string, unknown> }
  }

  async getCustomer(customerId: string): Promise<CustomerResult> {
    const customer = await getPolar().customers.get({ id: customerId })

    return {
      id: customer.id,
      email: customer.email ?? null,
      name: customer.name ?? null,
    }
  }

  async createCustomer(params: CreateCustomerParams): Promise<CustomerResult> {
    const { email, name, metadata } = params

    const customerParams: CustomerCreate = {
      email,
      ...(name && { name }),
      ...(metadata && { metadata }),
      // Add organization ID if available
      ...(process.env.POLAR_ORGANIZATION_ID && {
        organizationId: process.env.POLAR_ORGANIZATION_ID,
      }),
    }

    const customer = await getPolar().customers.create(customerParams)

    return {
      id: customer.id,
      email: customer.email ?? null,
      name: customer.name ?? null,
    }
  }

  async updateSubscriptionPlan(params: UpdateSubscriptionParams): Promise<SubscriptionResult> {
    const { subscriptionId, newPriceId } = params

    // Polar uses subscriptions.update with productId (SubscriptionUpdateProduct)
    const result = await getPolar().subscriptions.update({
      id: subscriptionId,
      subscriptionUpdate: {
        productId: newPriceId,
      },
    })

    return {
      id: result.id,
      status: result.status,
      cancelAtPeriodEnd: result.cancelAtPeriodEnd ?? false,
    }
  }

  async cancelSubscriptionAtPeriodEnd(subscriptionId: string): Promise<SubscriptionResult> {
    // Polar: cancel via subscriptions.update with cancelAtPeriodEnd flag
    // This schedules cancellation at the end of the current billing period
    const result = await getPolar().subscriptions.update({
      id: subscriptionId,
      subscriptionUpdate: {
        cancelAtPeriodEnd: true,
      },
    })

    return {
      id: result.id,
      status: result.status,
      cancelAtPeriodEnd: true,
    }
  }

  async cancelSubscriptionImmediately(subscriptionId: string): Promise<SubscriptionResult> {
    // Polar: "revoke" = immediate cancellation
    const result = await getPolar().subscriptions.revoke({
      id: subscriptionId,
    })

    return {
      id: result.id,
      status: result.status ?? 'canceled',
      cancelAtPeriodEnd: false,
    }
  }

  getProviderName(): string {
    return 'Polar'
  }

  getResourceHintDomains(): { preconnect: string[]; dnsPrefetch: string[] } {
    // Polar uses redirect-based checkout and server-side API calls.
    // No browser-side resources to hint.
    return { preconnect: [], dnsPrefetch: [] }
  }

  getSubscriptionDashboardUrl(externalSubscriptionId: string | null | undefined): string | null {
    if (!externalSubscriptionId) return null
    // Polar doesn't support deep-linking to individual subscriptions.
    // Link to the general sales/subscriptions page instead.
    return 'https://polar.sh/dashboard/sales/subscriptions'
  }

  async reactivateSubscription(subscriptionId: string): Promise<SubscriptionResult> {
    // Polar: reactivate by setting cancelAtPeriodEnd back to false
    const result = await getPolar().subscriptions.update({
      id: subscriptionId,
      subscriptionUpdate: {
        cancelAtPeriodEnd: false,
      },
    })

    return {
      id: result.id,
      status: result.status,
      cancelAtPeriodEnd: false,
    }
  }
}

/**
 * Get raw Polar instance for advanced usage (e.g., webhook handlers that need full types).
 * Prefer using getBillingGateway() for all other operations.
 */
export function getPolarInstance(): Polar {
  return getPolar()
}
