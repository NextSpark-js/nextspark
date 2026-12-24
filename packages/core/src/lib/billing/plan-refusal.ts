/**
 * The plan's say on an action that core performs itself (#745): creating an entity record (`{entity}.create`), over the
 * API, over MCP and from the server actions, and creating an API key (`api.generate_key`).
 *
 * Every other action of `actionMappings` runs in the project's own code, which has to ask for itself:
 * see docs/19-billing/02-configuration.md, "What enforces each action".
 */

import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { SubscriptionService } from '../services/subscription.service'
import { UsageService } from '../services/usage.service'

export interface PlanRefusal {
  status: 403 | 429
  code: 'QUOTA_EXCEEDED' | 'FEATURE_NOT_IN_PLAN' | 'PERMISSION_DENIED'
  message: string
}

/** Own keys only: `constructor` is not a mapped action */
const mapped = (map: Record<string, string> | undefined, action: string) =>
  map && Object.hasOwn(map, action) ? map[action] : undefined

/** With no plan declared nobody has a subscription: there is nothing to refuse and nothing to count */
const noPlans = () => BILLING_REGISTRY?.plans?.length === 0

/**
 * Why the team's plan refuses the action, or null when it may go on. An action that no feature and no limit names has
 * nothing to check, and costs no query.
 */
export async function planRefusal(userId: string, teamId: string, action: string): Promise<PlanRefusal | null> {
  const feature = mapped(BILLING_REGISTRY?.actionMappings?.features, action)
  const limit = mapped(BILLING_REGISTRY?.actionMappings?.limits, action)
  if (!feature && !limit) return null
  // A permission mapped to the action is still asked: canPerformAction checks it before it looks at the plans
  if (noPlans() && !mapped(BILLING_REGISTRY?.actionMappings?.permissions, action)) return null

  const result = await SubscriptionService.canPerformAction(userId, teamId, action)
  if (result.allowed) return null

  switch (result.reason) {
    case 'quota_exceeded':
      return { status: 429, code: 'QUOTA_EXCEEDED', message: `Quota exceeded for ${limit}` }
    case 'feature_not_in_plan':
      return { status: 403, code: 'FEATURE_NOT_IN_PLAN', message: `Your plan does not include the required feature: ${feature}` }
    default:
      return { status: 403, code: 'PERMISSION_DENIED', message: 'Permission denied' }
  }
}

/**
 * Counts entity records created (positive delta) or deleted (negative) against the limit that `{entity}.create`
 * consumes, if there is one. Not awaited by its callers: a failure here never breaks the write it counts.
 */
export function trackEntityUsage(params: { teamId: string; userId: string; slug: string; delta: number; resourceId?: string }): void {
  const { teamId, userId, slug, delta, resourceId } = params
  const limitSlug = mapped(BILLING_REGISTRY?.actionMappings?.limits, `${slug}.create`)
  if (!limitSlug || delta === 0 || noPlans()) return
  UsageService.track({
    teamId,
    userId,
    limitSlug,
    delta,
    action: `${slug}.${delta > 0 ? 'create' : 'delete'}`,
    resourceType: slug,
    resourceId,
  }).catch(() => {})
}
