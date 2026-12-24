/**
 * Billing Configuration Types
 *
 * Interface that themes must implement in billing.config.ts
 * This allows themes to define their own plans, features, and limits
 * while core provides the infrastructure.
 */

import type { PlanType, PlanVisibility, PaymentProvider } from './types'

// Extension types for lib/billing/{stripe,polar,lemonsqueezy}-webhook-extensions.ts; the webhook modules themselves are internal.
export type { StripeWebhookExtensions } from './stripe-webhook'
export type { PolarWebhookExtensions } from './polar-webhook'
export type { LemonSqueezyWebhookExtensions } from './lemonsqueezy-webhook'

// ===========================================
// FEATURE & LIMIT DEFINITIONS
// ===========================================

export interface FeatureDefinition {
  /** i18n key for feature name */
  name: string
  /** i18n key for feature description (optional) */
  description?: string
}

export interface LimitDefinition {
  /** i18n key for limit name */
  name: string
  /** Unit type for display purposes */
  unit: 'count' | 'bytes' | 'calls'
  /** Reset period for usage tracking */
  resetPeriod: 'never' | 'daily' | 'monthly' | 'yearly'
}

// ===========================================
// PLAN DEFINITION
// ===========================================

export interface PlanDefinition {
  slug: string
  /** i18n key for plan name */
  name: string
  /** i18n key for plan description (optional) */
  description?: string
  type: PlanType
  visibility?: PlanVisibility
  price?: {
    monthly: number  // in cents
    yearly: number   // in cents
  }
  trialDays?: number
  /** Array of feature slugs, or ['*'] for all features */
  features: string[]
  /** Map of limitSlug -> value (-1 means unlimited) */
  limits: Record<string, number>
  /** Price IDs for the configured payment provider (monthly and yearly): Stripe price ids, Polar product ids, Lemon Squeezy variant ids, Paddle price ids */
  providerPriceIds?: {
    monthly?: string | null
    yearly?: string | null
  }
}

// ===========================================
// ACTION MAPPINGS
// ===========================================

/**
 * Core enforces the actions it performs itself: `{entity}.create`, `api.generate_key` (a feature only: keys are not
 * counted) and the `team.*` ones its routes ask for. Any other name only drives the UI and `check-action` until the
 * project's own server code asks `SubscriptionService.canPerformAction` for it (docs/19-billing/02-configuration.md,
 * "What enforces each action").
 */
export interface ActionMappings {
  /**
   * Maps action names to required RBAC permissions (optional)
   * e.g., { 'team.members.invite': 'team.members.invite' }
   */
  permissions?: Record<string, string>
  /**
   * Maps action names to required features
   * e.g., { 'analytics.view_advanced': 'advanced_analytics' }
   */
  features: Record<string, string>
  /**
   * Maps action names to consumed limits
   * e.g., { 'projects.create': 'projects', 'api.call': 'api_calls' }
   */
  limits: Record<string, string>
}

// ===========================================
// MAIN BILLING CONFIG
// ===========================================

export interface BillingConfig {
  /** Payment provider: stripe, polar, lemonsqueezy, paddle, 'none' (no gateway) or the name of a gateway registered with registerBillingGateway() */
  provider: PaymentProvider

  /** Default currency (ISO 4217) */
  currency: string

  /**
   * Plan a new team starts on, and the one a team falls back to when its paid subscription ends (canceled, expired).
   * `null` (the `paid` model): without payment there is no plan, so a new team has none and nothing is created
   * when a subscription ends. A slug must be one of `plans` and that plan must have `type: 'free'` (`prepare` and
   * `build` fail otherwise): a string default is the free floor, and an app whose plans are all paid uses `null`.
   * With `plans: []` (the free model) any slug is accepted.
   */
  defaultPlan: string | null

  /** Feature definitions */
  features: Record<string, FeatureDefinition>

  /** Limit definitions */
  limits: Record<string, LimitDefinition>

  /** Plan definitions */
  plans: PlanDefinition[]

  /** Action to feature/limit mappings */
  actionMappings: ActionMappings

  /**
   * Days a processed webhook event is kept in billing_webhook_events, so a redelivery is still a duplicate
   * (default 30; a value below 3 is raised to 3, one that is not a finite number uses the default). Keep it longer
   * than every gateway redelivers an event: Stripe retries for 3 days and resends by hand for up to 30.
   */
  webhookEventRetentionDays?: number
}
