---
title: Billing System Overview
description: Plans, subscriptions, and usage-based billing for SaaS monetization
---

# Billing System Overview

> **Experimental:** Billing (Stripe and Polar) is not part of the stable 1.0 surface and may change without a deprecation period.

The Billing System provides comprehensive infrastructure for SaaS monetization, including plans, subscriptions, feature gating, usage tracking, and payment provider integration.

## Core Concepts

### Three-Layer Permission Model

The billing system integrates with the existing RBAC (Role-Based Access Control) to create a **three-layer permission model**:

```
RESULT = Permission (RBAC) AND Feature (Plan) AND Quota (Limits)
```

| Layer | Source | Description |
|-------|--------|-------------|
| **Permission** | Team Role (RBAC) | Does the user's role allow this action? |
| **Feature** | Subscription Plan | Does the plan include this feature? |
| **Quota** | Usage Tracking | Is there available quota for this action? |

**Important:** These three layers are **complementary**, not alternatives. An action is only allowed if ALL three conditions are met. See [Teams Permissions](../24-teams/06-permissions.md) for RBAC details.

### Plans

A **Plan** defines what a team can access:

- **Features:** Boolean capabilities (e.g., "advanced_analytics", "api_access")
- **Limits:** Numeric quotas with optional reset periods (e.g., "5 projects", "1000 API calls/month")
- **Pricing:** Monthly and yearly prices in cents
- **Trial:** Optional trial period in days

```typescript
// Example plan structure
{
  slug: 'pro',
  name: 'Pro Plan',
  type: 'paid',
  features: ['basic_analytics', 'advanced_analytics', 'api_access'],
  limits: {
    team_members: 10,
    projects: 50,
    api_calls: 100000  // monthly reset
  },
  price: {
    monthly: 2900,  // $29.00
    yearly: 29000   // $290.00
  },
  trialDays: 14
}
```

### Subscriptions

A **Subscription** links a team to a plan:

- Always **team-based** (even B2C: 1 user = 1 team)
- One active subscription per team
- Status lifecycle: `trialing` → `active` → `past_due` → `canceled`/`expired`
- Period tracking for billing cycles

### Usage Tracking

The system uses a **hybrid 2-table model**:

| Table | Purpose | Performance |
|-------|---------|-------------|
| `usage` | Aggregate counters for fast checks | O(1) lookup |
| `usageEvents` | Detailed per-user audit trail | Historical data |

This design enables:
- Fast quota checks
- Detailed usage reports per user
- Usage timeline and analytics

### Action Mappings

Actions are mapped to permissions, features, and limits:

```typescript
actionMappings: {
  // RBAC permissions (optional)
  permissions: {
    'team.members.invite': 'team.members.invite',
    'team.billing.manage': 'team.billing.manage'
  },

  // Feature requirements
  features: {
    'analytics.view_advanced': 'advanced_analytics',
    'api.generate_key': 'api_access'
  },

  // Limit consumption
  limits: {
    'team.members.invite': 'team_members',
    'projects.create': 'projects',
    'api.call': 'api_calls'
  }
}
```

Core enforces the actions it performs itself (`{entity}.create`, `api.generate_key`, `team.members.invite`,
`team.billing.manage`). Any other is enforced where your code asks: see
[What enforces each action](./02-configuration.md#what-enforces-each-action).

## Architecture

### Core/Theme Separation

The billing system follows the framework's Core/Theme separation:

| Layer | Location | Responsibility |
|-------|----------|----------------|
| **Core** | `core/lib/billing/` | Infrastructure (actions, hooks, types) |
| **Theme** | `billing/` | Configuration (plans, features, limits) |

**Core provides:**
- Database schema and actions
- React hooks and context
- API endpoints
- Payment gateway integration
- Lifecycle management

**Theme provides:**
- Plan definitions
- Feature and limit definitions
- Action mappings
- Provider Price IDs

### Registry Pattern

Configuration is loaded via the registry pattern (no dynamic imports):

```typescript
// Generated at build time
import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'

// Access configuration
const plans = BILLING_REGISTRY.plans
const limits = BILLING_REGISTRY.limits
const features = BILLING_REGISTRY.features
```

### Database Schema

Five tables support the billing system:

```
plans ──────────────── subscriptions ──────────────── teams
                            │
                            ├─────── usage
                            ├─────── usageEvents
                            └─────── billingEvents
```

| Table | Purpose |
|-------|---------|
| `plans` | One row per plan of the config, created the first time a team needs it: a new team's default plan, a payment, a plan change. A row that already exists is not changed |
| `subscriptions` | Team-to-plan relationships |
| `usage` | Aggregate quota counters |
| `usageEvents` | Detailed usage audit trail |
| `billingEvents` | Payment history and receipts |

## Key Features

### Feature Gating

Control access to features based on plan:

```tsx
// React component
<FeatureGate feature="advanced_analytics">
  <AdvancedAnalyticsChart />
</FeatureGate>

// Hook
const hasAdvanced = useFeature('advanced_analytics')

// Server-side
const hasFeature = await checkFeature(teamId, 'advanced_analytics')
```

### Quota Enforcement

Track and limit resource consumption:

```typescript
// Check before action
const quota = await checkQuota(teamId, 'projects')
if (!quota.allowed) {
  throw new Error('Project limit exceeded')
}

// Track usage
await trackUsage({
  teamId,
  userId,
  limitSlug: 'projects',
  delta: 1,
  action: 'projects.create',
  resourceId: newProject.id
})
```

### Unified Permission Check

The `canPerformAction` function combines all three layers:

```typescript
const result = await canPerformAction(userId, teamId, 'projects.create')

if (!result.allowed) {
  switch (result.reason) {
    case 'no_permission':
      // User lacks RBAC permission
      break
    case 'feature_not_in_plan':
      // Plan doesn't include this feature
      break
    case 'quota_exceeded':
      // Usage limit reached
      break
  }
}
```

### Payment Integration

Payment provider integration (Stripe, Polar, and more) via the Gateway Factory pattern:

- **Hosted Checkout:** Redirect to provider for recurring subscription payment
- **One-Time Checkout:** Credit packs, lifetime deals, upsells (via `createOneTimeCheckout`)
- **Webhook Extensions:** Project-level handlers for one-time payment fulfillment
- **Customer Portal:** Self-service billing management
- **Webhooks:** Automatic subscription updates (provider-specific routes, rate-limited)
- **Lifecycle Jobs:** Trial expiration, grace periods

## Plans Without Payments: `features.billing: false`

A project that keeps plans as tiers of its own (features and limits per plan, set by hand or by its own code) but takes
no payments turns billing off in `nextspark.config.ts`:

```ts
export default defineConfig({
  features: { billing: false },
})
```

`nextspark prepare` (and `prepare --check`) then leaves out of the generated host:

- the payment routes: `/api/v1/billing/checkout`, `/portal`, `/change-plan` and `/cancel`, and the provider webhooks
  (`/api/v1/billing/webhooks/stripe`, `/polar`, `/paddle`, `/lemonsqueezy`);
- the lifecycle cron, `/api/cron/billing/lifecycle` (trial expiry, past-due grace and the monthly usage reset);
- the team invoices API, `/api/v1/teams/[teamId]/invoices` and `/invoices/[invoiceNumber]`;
- the billing, plans and invoices settings pages (`/dashboard/settings/billing`, `/plans`, `/invoices`).

The UI follows: the settings menu, the mobile navigation, the top bar menus, the search, the dashboard's quick actions,
the "view plans" links of the quota and 403 pages and the invoice links show no entry for those pages.

What stays, since plans as tiers read it:

- the billing config (`config/billing.config.ts`), its registry, its migrations and the `plans`, `subscriptions` and
  usage tables;
- the plans list (`GET /api/v1/billing/plans`), `POST /api/v1/billing/check-action`, the team's subscription
  (`/api/v1/teams/[teamId]/subscription`) and usage (`/api/v1/teams/[teamId]/usage/[limitSlug]`), so `useSubscription`,
  `useFeature`, `useQuotaCheck` and the quota gates keep working;
- the superadmin subscriptions page and its API.

Without the lifecycle cron the rows of earlier months stay in `usage`: a project with monthly limits can delete them
with `UsageService.processMonthlyReset()` from a job of its own. `billing.webhookExtensions` names modules for the webhook
routes, so setting it with billing off stops `prepare` (`NS_HOST_BILLING_OFF_WEBHOOK_EXTENSIONS`). Core's
components and hooks that call the routes left out answer with a 404 if the project uses them on its own pages:
`ManageBillingButton` (the portal), `useInvoices` and `useInvoice` (the team invoices API).

Next keeps the type declarations of the routes it served under `.next/dev`, and the build's type check fails on the
ones that are now left out. `nextspark prepare` (so `build` and `dev` too) remembers the route files it last generated
in `.nextspark/routes-state.json` and, when one of them is gone from `src/app` (a feature turned off, a plugin or an
entity removed), deletes `.next/dev` and prints a line saying so; nothing else of `.next` is touched. Nothing is deleted
on the first run, when the routes are the same, or when routes are only added. It does not
delete `.next/dev` while `next dev` is running (it says so, and the next `prepare` after the server stops clears it),
nor when `.next` or `.next/dev` is a symlink: delete it by hand then.

`create-nextspark-app` writes `features: { billing: false }` to `nextspark.config.ts` when billing is left unchecked
(the default preset), and no flag when it is checked. A page or route the
project provides itself at one of those paths (`templates/dashboard/settings/billing/page.tsx`) is served as the
project's own.

## Next Steps

- [Configuration Guide](./02-configuration.md) - Theme billing configuration
- [Hooks & Context](./03-hooks-context.md) - React integration
- [API Reference](./04-api-reference.md) - Endpoint documentation
- [Payment Integration](./05-payment-integration.md) - Provider setup
- [Usage Tracking](./06-usage-tracking.md) - Quota management
- [Pricing Strategies](./07-pricing-strategies.md) - SaaS examples
- [Technical Reference](./08-technical-reference.md) - File structure

## Related Documentation

- [Teams Permissions](../24-teams/06-permissions.md) - RBAC layer (Layer 1)
- [Registry System](../03-registry-system/) - Configuration loading
- [API Authentication](../05-api/) - Dual auth pattern
