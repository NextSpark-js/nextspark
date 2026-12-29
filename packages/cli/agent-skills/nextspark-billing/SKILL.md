---
name: nextspark-billing
description: "Configures plans, features, usage limits and payments in config/billing.config.ts and gates code by plan. Use when the user asks for pricing, subscriptions, a paid or Pro plan, a free trial, a quota or limit, paywalls, upgrade prompts, Stripe or Polar, checkout, the billing portal or payment webhooks."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark billing

Billing is experimental. Subscriptions belong to teams, not users. Plans, features and limits are declared in `config/billing.config.ts`; the server enforces them; a payment provider collects the money. Core already has the billing pages, checkout, portal, plan change, cancellation and webhook routes: do not write them.

## Rules

- A project created without billing has `features: { billing: false }` in `nextspark.config.ts`. That removes the checkout, portal, change-plan, cancel and webhook routes, the lifecycle cron and the billing pages. Remove the line before taking payments.
- `plans: []` means nothing is gated: every plan check passes.
- `defaultPlan` is the plan a new team gets and falls back to when a paid subscription ends. It must be the slug of a plan with `type: 'free'`, or `null` when every plan is paid (then a team has no plan until it pays). The build fails otherwise.
- `price` is in cents. In `limits`, `-1` means unlimited. `features: ['*']` means all.
- A mapping in `actionMappings` is a rule, not a gate. Core enforces only `{entity}.create` (API, MCP and the create server action), `api.generate_key` (map it to a feature, not a limit) and the `team.*` actions. For any other name your server code must ask.
- Hiding a button is not access control: check on the server, then adapt the UI.
- Plan and feature `name` and `description` are message keys. Add each to every locale in `messages/`.

## Adding a paid plan

```ts
// config/billing.config.ts
import type { BillingConfig } from '@nextsparkjs/core/lib/billing/config-types'

export const billingConfig: BillingConfig = {
  provider: 'stripe', // 'polar', 'none' or a gateway you register
  currency: 'usd',
  defaultPlan: 'free',
  features: {
    reports: { name: 'billing.features.reports' },
  },
  limits: {
    tasks: { name: 'billing.limits.tasks', unit: 'count', resetPeriod: 'never' },
  },
  plans: [
    { slug: 'free', name: 'billing.plans.free.name', type: 'free', features: [], limits: { tasks: 20 } },
    {
      slug: 'pro',
      name: 'billing.plans.pro.name',
      type: 'paid',
      price: { monthly: 1900, yearly: 19000 },
      trialDays: 14,
      features: ['reports'],
      limits: { tasks: -1 },
      providerPriceIds: { monthly: '<price-id>', yearly: '<price-id>' },
    },
  ],
  actionMappings: {
    features: { 'reports.export': 'reports' },
    limits: { 'tasks.create': 'tasks' },
  },
}

export default billingConfig
```

`providerPriceIds` are Stripe price ids, or Polar product ids. With `tasks.create` mapped, creating a task is already refused (`429 QUOTA_EXCEEDED`, or `403 FEATURE_NOT_IN_PLAN`) and counted: write no code for it. `resetPeriod` is `never`, `daily`, `monthly` or `yearly`.

`provider: 'none'` keeps plans and limits with no gateway: checkout, portal and cancel answer 501.

## Gating your own action

On the server, in a new Route Handler such as `routes/reports/export/route.ts` (served at `/api/reports/export`; skill `nextspark-api` has the rules of a route):

```ts
import { NextRequest, NextResponse } from 'next/server'
import {
  authenticateRequest,
  createAuthFailureResponse,
  resolveTeamContext,
} from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { SubscriptionService } from '@nextsparkjs/core/lib/services'

export const POST = withRateLimitTier(async (request: NextRequest) => {
  // declare this scope in api.scopes of config/app.config.ts
  const auth = await authenticateRequest(request, { requiredScope: 'reports:read' })
  if (!auth.success || !auth.user) return createAuthFailureResponse(auth)

  // checks that the user is a member of the team
  const teamId = await resolveTeamContext(request, auth)
  if (teamId instanceof NextResponse) return teamId

  // the plan's feature, then its limit
  const check = await SubscriptionService.canPerformAction(auth.user.id, teamId, 'reports.export')
  if (!check.allowed) return NextResponse.json({ success: false, error: check.reason }, { status: 403 })

  return NextResponse.json({ success: true })
}, 'write')
```

`reason` is `no_permission`, `feature_not_in_plan` or `quota_exceeded`. For superadmin and developer accounts `canPerformAction` allows everything the action has no permission for in `actionMappings.permissions`, without looking at the plan or the membership: always resolve the team first. For a limit core does not count (API calls, uploads), record each use with `UsageService.track({ teamId, userId, limitSlug, delta, action })` from the same subpath.

In a client component under the dashboard (these hooks need the dashboard's providers):

```tsx
'use client'

import { useFeature, useQuotaCheck } from '@nextsparkjs/core/hooks'

export function ExportButton({ label, upgrade }: { label: string; upgrade: string }) {
  const hasReports = useFeature('reports')
  const { canCreate } = useQuotaCheck('tasks.create')
  if (!hasReports) return <a href="/dashboard/settings/plans">{upgrade}</a>
  return <button disabled={!canCreate}>{label}</button>
}
```

`useMembership()` and `useSubscription()` give the current plan and subscription.

## Checkout, portal and webhooks

The billing and plans pages call `POST /api/v1/billing/checkout` (`planSlug`, `billingPeriod`) and `POST /api/v1/billing/portal`, both for members with `team.billing.manage`. A team that already pays changes plan in place.

Webhooks: `/api/v1/billing/webhooks/stripe` and `/api/v1/billing/webhooks/polar`, already signature-checked and deduplicated. For one-time purchases, export `stripeWebhookExtensions` from `lib/billing/stripe-webhook-extensions.ts` (or `polarWebhookExtensions`) and declare the file in `nextspark.config.ts` under `billing.webhookExtensions.stripe` (or `.polar`).

Trials, past-due grace and monthly usage reset need a scheduled call to `GET /api/cron/billing/lifecycle` with `Authorization: Bearer $CRON_SECRET`.

## Environment

| Provider | Variables |
|---|---|
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| Polar | `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_SERVER=sandbox` for testing (production without it), optional `POLAR_ORGANIZATION_ID` |

`NEXT_PUBLIC_APP_URL` must be the app's address: the provider redirects back to it. Never commit keys.

## Testing locally

- Stripe: use test-mode keys and test price ids, run `stripe listen --forward-to localhost:3000/api/v1/billing/webhooks/stripe` and put the secret it prints in `STRIPE_WEBHOOK_SECRET`.
- Polar: use a sandbox token and product ids with `POLAR_SERVER=sandbox`; the webhook needs a public URL, so point the sandbox endpoint at a tunnel.
- Restart the server after changing variables. Then, as a team owner, buy the plan and check that the billing page shows it, that the limit changed and that the portal opens.
- `POST /api/v1/billing/check-action` with `{ "action": "tasks.create" }` shows why an action is refused.

Reference: https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/19-billing/02-configuration.md and https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/19-billing/05-payment-integration.md
