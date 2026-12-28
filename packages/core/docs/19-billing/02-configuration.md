---
title: Billing Configuration
description: How to configure plans, features, limits, and action mappings
---

# Billing Configuration

> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.

The billing system is configured via a `billing.config.ts` file in your theme directory.

## Configuration File Location

```
config/billing.config.ts
```

## Configuration Interface

```typescript
// core/lib/billing/config-types.ts

interface BillingConfig {
  /** Payment provider: stripe | polar | lemonsqueezy | paddle, 'none' (no gateway) or the name of a gateway you register (11-custom-gateway.md) */
  provider: PaymentProvider

  /** Default currency (ISO 4217) */
  currency: string

  /** Plan a new team starts on and a team falls back to when its paid subscription ends; null in the paid model (no plan without payment) */
  defaultPlan: string | null

  /** Feature definitions */
  features: Record<string, FeatureDefinition>

  /** Limit definitions */
  limits: Record<string, LimitDefinition>

  /** Plan definitions */
  plans: PlanDefinition[]

  /** Action to feature/limit mappings */
  actionMappings: ActionMappings

  /** Days a processed webhook event is kept for deduplication (optional, default 30, at least 3) */
  webhookEventRetentionDays?: number
}
```

`webhookEventRetentionDays` sets how long `billing_webhook_events` keeps a processed event, so a redelivery is still answered as a duplicate. A value below 3 days is raised to 3. Keep it longer than every gateway redelivers an event; see [Webhook Deduplication](./05-payment-integration.md#webhook-deduplication).

## Complete Example

```typescript
// config/billing.config.ts

import type { BillingConfig } from '@nextsparkjs/core/lib/billing/config-types'

export const billingConfig: BillingConfig = {
  provider: 'stripe',
  currency: 'usd',
  defaultPlan: 'free',

  // ===========================================
  // FEATURE DEFINITIONS
  // ===========================================
  features: {
    basic_analytics: {
      name: 'billing.features.basic_analytics',
      description: 'billing.features.basic_analytics_description',
    },
    advanced_analytics: {
      name: 'billing.features.advanced_analytics',
      description: 'billing.features.advanced_analytics_description',
    },
    api_access: {
      name: 'billing.features.api_access',
      description: 'billing.features.api_access_description',
    },
    custom_branding: {
      name: 'billing.features.custom_branding',
      description: 'billing.features.custom_branding_description',
    },
    sso: {
      name: 'billing.features.sso',
      description: 'billing.features.sso_description',
    },
    priority_support: {
      name: 'billing.features.priority_support',
      description: 'billing.features.priority_support_description',
    },
  },

  // ===========================================
  // LIMIT DEFINITIONS
  // ===========================================
  limits: {
    team_members: {
      name: 'billing.limits.team_members',
      unit: 'count',
      resetPeriod: 'never',  // Permanent limit
    },
    projects: {
      name: 'billing.limits.projects',
      unit: 'count',
      resetPeriod: 'never',
    },
    api_calls: {
      name: 'billing.limits.api_calls',
      unit: 'calls',
      resetPeriod: 'monthly',  // Resets each month
    },
    storage_gb: {
      name: 'billing.limits.storage',
      unit: 'bytes',
      resetPeriod: 'never',
    },
  },

  // ===========================================
  // PLAN DEFINITIONS
  // ===========================================
  plans: [
    {
      slug: 'free',
      name: 'billing.plans.free.name',
      description: 'billing.plans.free.description',
      type: 'free',
      visibility: 'public',
      price: { monthly: 0, yearly: 0 },
      trialDays: 0,
      features: ['basic_analytics'],
      limits: {
        team_members: 3,
        projects: 5,
        api_calls: 1000,
        storage_gb: 1,
      },
      // No price IDs for free plan
    },
    {
      slug: 'pro',
      name: 'billing.plans.pro.name',
      description: 'billing.plans.pro.description',
      type: 'paid',
      visibility: 'public',
      price: {
        monthly: 2900,   // $29.00
        yearly: 29000,   // $290.00
      },
      trialDays: 14,
      features: [
        'basic_analytics',
        'advanced_analytics',
        'api_access',
        'custom_branding',
      ],
      limits: {
        team_members: 10,
        projects: 50,
        api_calls: 100000,
        storage_gb: 50,
      },
      providerPriceIds: {
        monthly: 'price_1234_monthly',
        yearly: 'price_1234_yearly',
      },
    },
    {
      slug: 'enterprise',
      name: 'billing.plans.enterprise.name',
      description: 'billing.plans.enterprise.description',
      type: 'enterprise',
      visibility: 'hidden',  // Contact sales
      trialDays: 30,
      features: ['*'],  // All features
      limits: {
        team_members: -1,   // Unlimited
        projects: -1,
        api_calls: -1,
        storage_gb: -1,
      },
      // No price IDs - custom pricing
    },
  ],

  // ===========================================
  // ACTION MAPPINGS
  // ===========================================
  actionMappings: {
    // RBAC permissions (optional)
    permissions: {
      'team.members.invite': 'team.members.invite',
      'team.settings.edit': 'team.settings.edit',
      'team.billing.manage': 'team.billing.manage',
    },

    // Feature requirements per action
    features: {
      'analytics.view_advanced': 'advanced_analytics',
      'api.generate_key': 'api_access',
      'branding.customize': 'custom_branding',
      'auth.configure_sso': 'sso',
      'support.priority_access': 'priority_support',
    },

    // Limit consumption per action
    limits: {
      'team.members.invite': 'team_members',
      'projects.create': 'projects',
      'api.call': 'api_calls',
      'files.upload': 'storage_gb',
    },
  },
}
```

### Default plan

`defaultPlan` is the plan a new team starts on, and the plan a team goes back to when its paid subscription ends: Stripe's `customer.subscription.deleted`, the end of a trial, or the end of the 3-day grace period of a `past_due` subscription. The old subscription is closed (`canceled` or `expired`) and the team gets a live subscription to the default plan, so its quotas read that plan's limits. Nothing is created when a subscription is read.

- **free and freemium:** a plan slug, normally `'free'`. The slug must be one of `plans` and that plan must have `type: 'free'`: `prepare` and `build` fail otherwise (a string default is the free floor a team falls back to without paying). With `plans: []` (a free app with no plans) any slug is accepted.
- **paid (an app whose plans are all paid):** `null`. Without payment there is no plan: a new team has none, and a team whose subscription ends has none. The billing page says so and, with a payment provider, leads to the plans; a create mapped to a feature or a limit is refused until the team has one (inviting members is not). The first payment creates the team's subscription. The wizard writes `defaultPlan: null` for the paid model.

## Feature Definitions

Features are boolean capabilities that plans can include or exclude.

```typescript
interface FeatureDefinition {
  /** i18n key for feature name */
  name: string
  /** i18n key for description (optional) */
  description?: string
}
```

**Best Practices:**
- Use i18n keys for all strings
- Keep feature slugs lowercase with underscores
- Use descriptive names that explain the capability

## Limit Definitions

Limits are numeric quotas that can reset periodically.

```typescript
interface LimitDefinition {
  /** i18n key for limit name */
  name: string
  /** Unit type for display */
  unit: 'count' | 'bytes' | 'calls'
  /** Reset period for usage tracking */
  resetPeriod: 'never' | 'daily' | 'monthly' | 'yearly'
}
```

### Reset Periods

| Period | Behavior | Use Case |
|--------|----------|----------|
| `never` | Usage accumulates forever | Resources (projects, storage) |
| `daily` | Resets at midnight UTC | Rate limiting |
| `monthly` | Resets on 1st of month | API calls, bandwidth |
| `yearly` | Resets on Jan 1st | Annual quotas |

## Plan Definitions

```typescript
interface PlanDefinition {
  slug: string
  name: string  // i18n key
  description?: string  // i18n key
  type: 'free' | 'paid' | 'enterprise'
  visibility?: 'public' | 'hidden' | 'invite_only'
  price?: {
    monthly: number  // in cents
    yearly: number   // in cents
  }
  trialDays?: number
  features: string[]  // ['*'] for all features
  limits: Record<string, number>  // -1 for unlimited
  /** Price IDs for the configured payment provider */
  providerPriceIds?: {
    monthly?: string | null
    yearly?: string | null
  }
}
```

### Plan Types

| Type | Description |
|------|-------------|
| `free` | No payment required |
| `paid` | Requires payment |
| `enterprise` | Custom pricing, contact sales |

### Plan Visibility

| Visibility | Description |
|------------|-------------|
| `public` | Shown on pricing page |
| `hidden` | Not shown, but accessible via direct link |
| `invite_only` | Requires invitation code |

### Special Values

- **`features: ['*']`** - Plan has access to ALL features
- **`limits: { resource: -1 }`** - Unlimited quota for this limit

## Action Mappings

Action mappings define the relationship between user actions and billing requirements.

### Structure

```typescript
interface ActionMappings {
  permissions?: Record<string, string>  // action → RBAC permission
  features: Record<string, string>      // action → required feature
  limits: Record<string, string>        // action → consumed limit
}
```

### How Mappings Work

When a user performs an action (e.g., `'projects.create'`):

1. **Permission Check:** If `permissions['projects.create']` exists, verify RBAC
2. **Feature Check:** If `features['projects.create']` exists, verify plan feature
3. **Quota Check:** If `limits['projects.create']` exists, verify available quota

### What enforces each action

A mapping is a rule, not a gate: it takes effect where some code asks for it. Core asks for the actions it performs
itself; every other name is one your project invented, and the server refuses nothing until your code asks.

| Action | Enforced by the server | When the plan refuses |
|--------|------------------------|-----------------------|
| `{entity}.create` (`tasks.create`), mapped to a feature, a limit or both | `POST /api/v1/{entity}`, the MCP create tool and the `createEntity` action | The API: `403 FEATURE_NOT_IN_PLAN` or `429 QUOTA_EXCEEDED`. The action: `{ success: false, error }`. MCP: the reason, as text |
| `api.generate_key`, mapped to a **feature** (keys are not counted, so do not map it to a limit) | `POST /api/v1/api-keys` | `403 FEATURE_NOT_IN_PLAN` |
| `team.members.invite` | The invitation routes and the `inviteMember` action; the seats are counted when one is taken | `403` |
| `team.billing.manage` | Checkout, portal, change plan and cancel | `403` |
| `team.edit`, `team.members.view`, `team.members.remove`, `team.members.update_role`, `team.billing.view` | The team, members, invoices, subscription and usage routes. They are permissions first: map one only if a plan really should take it away | `403` (listing the members: `404`) |
| Any other: `analytics.view_advanced`, `webhooks.create`, `auth.configure_sso`, `customers.bulk_import`, `api.call`, `files.upload`… | **Not by core.** They drive the UI (`FeatureGate`, `useQuotaCheck`) and `POST /api/v1/billing/check-action` | What your code answers |

`{entity}` is the entity's slug. Hiding a button is not a refusal: guard the route or the server action that does the
work, too.

```typescript
import { SubscriptionService } from '@nextsparkjs/core/lib/services'
import { createApiError } from '@nextsparkjs/core/lib/api/error-response'

const check = await SubscriptionService.canPerformAction(userId, teamId, 'customers.bulk_import')
if (!check.allowed) {
  return createApiError('Your plan does not include this', 403, undefined, 'FEATURE_NOT_IN_PLAN')
}
```

- **An API key belongs to a user, not to a team.** The plan is checked when the key is created, for the team that is
  active then. A key that exists keeps working after a downgrade, and in the user's other teams.
- **`api.call` and `files.upload` are not counted by core.** Record them with `UsageService.track()` where they happen,
  and check them there.
- **Services do not ask.** `GenericEntityService.create()` and your own entity services write what they are told: check
  the plan before you call them.
- **A superadmin and a developer skip features and quotas** of `{entity}.create` and `api.generate_key`, and so does a
  project with no plans (`plans: []`). The `team.*` actions in the table have no such exception, but for listing the
  members of a team.
- **A key that was deactivated can be activated again** (`PATCH /api/v1/api-keys/{id}`) without asking the plan: it is a
  key that exists.

### Mapping Examples

```typescript
actionMappings: {
  // Action requires RBAC permission
  permissions: {
    'team.members.invite': 'team.members.invite',
  },

  // Action requires plan feature
  features: {
    'api.generate_key': 'api_access',
  },

  // Action consumes quota
  limits: {
    'projects.create': 'projects',
  },

  // Action can require multiple checks
  // (permission + feature + limit are all checked)
}
```

## Environment Variables

Configure credentials for your chosen payment provider:

```env
# Stripe
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...

# Polar
POLAR_ACCESS_TOKEN=pat_...
POLAR_WEBHOOK_SECRET=whsec_...
POLAR_SERVER=sandbox   # Polar's sandbox; without it, production

# Lemon Squeezy (see 09-lemon-squeezy.md)
LEMONSQUEEZY_API_KEY=...
LEMONSQUEEZY_STORE_ID=12345
LEMONSQUEEZY_WEBHOOK_SECRET=...

# Paddle (see 10-paddle.md)
PADDLE_API_KEY=pdl_sdbx_apikey_...
PADDLE_WEBHOOK_SECRET=pdl_ntfset_...
PADDLE_ENVIRONMENT=sandbox

# Cron job protection (required for all providers)
CRON_SECRET=your-secure-cron-secret
```

## Provider Price IDs

Get Price IDs from your payment provider's dashboard and add them to `providerPriceIds`:

**Stripe:** Go to [Stripe Dashboard](https://dashboard.stripe.com/products) -> Create Product -> Add recurring prices -> Copy the Price ID (starts with `price_`)

**Polar:** Go to your Polar organization -> Products -> Create Product -> Copy the **Product ID** (Polar's checkout takes products, not prices). One product per plan and interval

**Lemon Squeezy:** Store -> Products -> create a subscription product with one variant per interval -> copy each variant's ID ([Lemon Squeezy](./09-lemon-squeezy.md#2-plans-map-to-variants))

**Paddle:** Catalog -> Products -> create a product per plan with one recurring price per interval -> copy each price ID (starts with `pri_`; sandbox and live have their own) ([Paddle](./10-paddle.md#2-plans-map-to-prices))

```typescript
{
  slug: 'pro',
  // ...
  providerPriceIds: {
    monthly: 'price_1ABC123monthly',
    yearly: 'price_1ABC123yearly',
  },
}
```

## Regenerating the Registry

After modifying `billing.config.ts`, regenerate the registry:

```bash
cd apps/dev && node ../../packages/cli/dist/cli.js prepare
```

> **Note:** Currently, the billing registry imports directly from the theme. Full build-time generation is planned for a future update.

## Related

- [Pricing Strategies](./07-pricing-strategies.md) - SaaS pricing examples
- [Payment Integration](./05-payment-integration.md) - Provider setup
- [Registry System](../03-registry-system/) - Build-time configuration
