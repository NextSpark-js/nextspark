/**
 * Membership Service
 *
 * Provides unified team membership context combining:
 * - Role & hierarchy
 * - Permissions (RBAC)
 * - Subscription features
 * - Quota state
 *
 * @module MembershipService
 */

import { APP_CONFIG_MERGED } from '../config/config-sync'
import { TeamMemberService } from './team-member.service'
import { SubscriptionService } from './subscription.service'
import { PermissionService } from './permission.service'
import { queryOneWithRLS } from '../db'
import { teamPermissionsFor } from '../permissions/app-role-bypass'
import { isSubscriptionActive } from '../billing/helpers'
import { PlanService } from './plan.service'
import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import type {
  Permission,
  ActionResult,
  MembershipSubscription,
  QuotaState,
  TeamMembershipData,
} from '../permissions/types'

// ===========================================
// TEAM MEMBERSHIP CLASS
// ===========================================

/**
 * Represents complete team membership context for a user
 *
 * Combines role, permissions, subscription, features, and quotas
 * into a single object with helper methods.
 */
export class TeamMembership implements TeamMembershipData {
  readonly userId: string
  readonly teamId: string
  readonly role: string | null
  readonly appRole: string | null
  readonly hierarchy: number
  readonly permissions: Permission[]
  readonly subscription: MembershipSubscription | null
  readonly features: string[]
  readonly quotas: Record<string, QuotaState>

  constructor(data: TeamMembershipData) {
    this.userId = data.userId
    this.teamId = data.teamId
    this.role = data.role
    this.appRole = data.appRole ?? null
    this.hierarchy = data.hierarchy
    this.permissions = data.permissions
    this.subscription = data.subscription
    this.features = data.features
    this.quotas = data.quotas
  }

  /**
   * Check if user has minimum hierarchy level
   *
   * @param level - Minimum hierarchy level required
   * @returns True if user meets or exceeds level
   *
   * @example
   * if (membership.hasMinHierarchy(50)) {
   *   // User has hierarchy >= 50 (admin or higher)
   * }
   */
  hasMinHierarchy(level: number): boolean {
    return this.hierarchy >= level
  }

  /**
   * Check if user has specific role
   *
   * @param role - Role to check
   * @returns True if user has the role
   *
   * @example
   * if (membership.hasRole('admin')) {
   *   // User is admin
   * }
   */
  hasRole(role: string): boolean {
    return this.role === role
  }

  /**
   * Check if user has any of the specified roles
   *
   * @param roles - Array of roles to check
   * @returns True if user has at least one role
   *
   * @example
   * if (membership.hasAnyRole(['owner', 'admin'])) {
   *   // User is owner or admin
   * }
   */
  hasAnyRole(roles: string[]): boolean {
    if (!this.role) return false
    return roles.includes(this.role)
  }

  /**
   * Check if user has specific permission
   *
   * @param permission - Permission to check
   * @returns True if user has the permission
   *
   * @example
   * if (membership.hasPermission('customers.delete')) {
   *   // User can delete customers
   * }
   */
  hasPermission(permission: Permission): boolean {
    return this.permissions.includes(permission)
  }

  /**
   * Check if user has specific feature
   *
   * @param feature - Feature slug to check
   * @returns True if plan includes feature
   *
   * @example
   * if (membership.hasFeature('advanced_analytics')) {
   *   // Plan includes advanced analytics
   * }
   */
  hasFeature(feature: string): boolean {
    return this.features.includes('*') || this.features.includes(feature)
  }

  /**
   * Check quota for a specific limit
   *
   * @param limitSlug - Limit slug to check
   * @param increment - Optional increment to check against
   * @returns Object with allowed status and remaining quota
   *
   * @example
   * const quota = membership.checkQuota('projects', 1)
   * if (!quota.allowed) {
   *   console.log('Quota exceeded')
   * }
   */
  checkQuota(
    limitSlug: string,
    increment: number = 1
  ): { allowed: boolean; remaining: number } {
    const quota = this.quotas[limitSlug]

    if (!quota) {
      // Unknown limit = allow
      return { allowed: true, remaining: Infinity }
    }

    if (quota.unlimited) {
      return { allowed: true, remaining: Infinity }
    }

    const wouldExceed = quota.used + increment > quota.limit
    return {
      allowed: !wouldExceed,
      remaining: Math.max(0, quota.remaining - increment),
    }
  }

  /**
   * Check if action is allowed (comprehensive check)
   *
   * Verifies:
   * 1. User is a member
   * 2. User has required permission (RBAC)
   * 3. Plan includes required feature
   * 4. Quota is available
   * 5. Subscription is active (`active`, `trialing`, or `past_due` during its grace period)
   *
   * The action id IS the permission id as registered in the permissions
   * registry (e.g. 'team.members.update_role', 'customers.create',
   * 'page-builder.access'). Ids may have any number of dot-separated segments.
   *
   * Fails closed: an action whose id is not a registered permission is denied
   * (and logged) instead of silently allowed, so a typo or a renamed permission
   * surfaces as a visible 403 rather than an unguarded endpoint (issue #89).
   *
   * @param action - Action slug to check (must be a registered permission id)
   * @param options - Options for quota increment
   * @returns ActionResult with allowed status and details
   *
   * @example
   * const result = membership.canPerformAction('team.members.update_role')
   * if (!result.allowed) {
   *   console.log(result.message, result.reason)
   * }
   */
  canPerformAction(
    action: string,
    options?: { incrementQuota?: number }
  ): ActionResult {
    // 1. Check membership
    if (!this.role) {
      return {
        allowed: false,
        reason: 'not_member',
        message: 'You are not a member of this team',
      }
    }

    // 2. Check subscription status. A past_due team is in its grace period and keeps working, as everywhere else:
    // refusing it here also refused the billing portal, where it pays.
    if (this.subscription && !isSubscriptionActive(this.subscription.status)) {
      return {
        allowed: false,
        reason: 'subscription_inactive',
        message: `Subscription is ${this.subscription.status}`,
        meta: {
          currentStatus: this.subscription.status,
        },
      }
    }

    // 3. Check permission (RBAC)
    //
    // The full action id is the permission id. Do NOT rebuild it from the first
    // two segments: 'team.members.update_role' must not collapse into
    // 'team.members' (which is not a registered id).
    const permission = action as Permission

    // Fail closed: an unregistered permission id is denied, never allowed.
    if (!PermissionService.isValid(permission)) {
      console.warn(
        `[MembershipService] canPerformAction('${action}') denied: '${permission}' is not a registered permission id`
      )
      return {
        allowed: false,
        reason: 'permission_denied',
        message: `Unknown permission: ${permission}`,
        meta: {
          requiredPermission: permission,
          userRole: this.role,
          unregistered: true,
        },
      }
    }

    if (!this.hasPermission(permission)) {
      return {
        allowed: false,
        reason: 'permission_denied',
        message: `You do not have permission: ${permission}`,
        meta: {
          requiredPermission: permission,
          userRole: this.role,
        },
      }
    }

    // 4. Check feature (plan-based) via actionMappings
    const requiredFeature = BILLING_REGISTRY.actionMappings?.features?.[action]
    if (requiredFeature && !this.hasFeature(requiredFeature)) {
      return {
        allowed: false,
        // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
        reason: 'feature_not_in_plan',
        message: `Your plan does not include the required feature: ${requiredFeature}`,
        meta: {
          requiredFeature,
          currentPlan: this.subscription?.planSlug,
        },
      }
    }

    // 5. Check quota (if action maps to a limit) via actionMappings
    // Not the seats: `lib/teams/seat-capacity` counts them under the team's lock when it adds one, and the same permission
    // lists and cancels invitations, which a full team has to be able to do (#744)
    const consumedLimit = BILLING_REGISTRY.actionMappings?.limits?.[action]
    if (consumedLimit && consumedLimit !== 'team_members') {
      const quotaCheck = this.checkQuota(consumedLimit, options?.incrementQuota ?? 1)
      if (!quotaCheck.allowed) {
        return {
          allowed: false,
          reason: 'quota_exceeded',
          message: `Quota exceeded for ${consumedLimit}`,
          meta: {
            limitSlug: consumedLimit,
            remaining: quotaCheck.remaining,
          },
        }
      }
    }

    return { allowed: true }
  }
}

// ===========================================
// MEMBERSHIP SERVICE
// ===========================================

export class MembershipService {
  /**
   * Get complete team membership context for a user
   *
   * Combines data from:
   * - TeamMemberService (role, joinedAt)
   * - SubscriptionService (plan, features, quotas)
   * - PermissionService (permissions array)
   * - APP_CONFIG_MERGED (hierarchy from role config)
   *
   * @param userId - User ID
   * @param teamId - Team ID
   * @returns TeamMembership object
   *
   * @example
   * const membership = await MembershipService.get('user-123', 'team-456')
   * if (membership.hasMinHierarchy(50)) {
   *   // User is admin or higher
   * }
   */
  static async get(userId: string, teamId: string): Promise<TeamMembership> {
    if (!userId || !teamId) {
      throw new Error('User ID and Team ID are required')
    }
    // 1. Get team member info (role, joinedAt)
    const teamMember = await TeamMemberService.getByTeamAndUser(teamId, userId)

    // If not a member, return minimal membership with null role
    if (!teamMember) {
      return new TeamMembership({
        userId,
        teamId,
        role: null,
        hierarchy: 0,
        permissions: [],
        subscription: null,
        features: [],
        quotas: {},
      })
    }

    // 2. Get hierarchy from APP_CONFIG_MERGED
    const hierarchy = this.getHierarchyForRole(teamMember.role)

    // 3. The team role's permissions, or every permission for an app role that teams.appRoleBypass lets skip them
    // (#457): the same rule as checkPermission and the UI hooks
    const appUser = await queryOneWithRLS<{ role: string }>('SELECT role FROM "users" WHERE id = $1', [userId])
    const permissions = teamPermissionsFor(appUser?.role, teamMember.role)
    const appRole = appUser?.role ?? null

    // 4. Get subscription info
    const subscription = await SubscriptionService.getActive(teamId)

    let membershipSubscription: MembershipSubscription | null = null
    let features: string[] = []
    let quotas: Record<string, QuotaState> = {}

    if (subscription) {
      membershipSubscription = {
        id: subscription.id,
        planSlug: subscription.plan.slug,
        planName: subscription.plan.name,
        status: subscription.status,
        trialEndsAt: subscription.trialEndsAt ? new Date(subscription.trialEndsAt) : null,
        currentPeriodEnd: subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd) : null,
      }

      // 5. Get plan features
      const planConfig = PlanService.getConfig(subscription.plan.slug)
      if (planConfig) {
        features = planConfig.features || []
      }

      // 6. Get quota states
      quotas = await this.getQuotaStates(subscription.id, subscription.plan.slug)
    }

    return new TeamMembership({
      userId,
      teamId,
      role: teamMember.role,
      appRole,
      hierarchy,
      permissions,
      subscription: membershipSubscription,
      features,
      quotas,
    })
  }

  /**
   * Get hierarchy level for a role from config
   *
   * @param role - Team role
   * @returns Hierarchy number (higher = more privileged)
   *
   * @private
   */
  private static getHierarchyForRole(role: string): number {
    const hierarchyConfig = APP_CONFIG_MERGED.teams?.roles?.hierarchy

    if (!hierarchyConfig) {
      // Fallback to default hierarchy
      const defaultHierarchy: Record<string, number> = {
        owner: 100,
        admin: 50,
        member: 10,
        viewer: 1,
      }
      return defaultHierarchy[role] ?? 0
    }

    return hierarchyConfig[role] ?? 0
  }

  /**
   * Get quota states for all limits in a plan
   *
   * @param subscriptionId - Subscription ID
   * @param planSlug - Plan slug
   * @returns Object with quota states by limit slug
   *
   * @private
   */
  private static async getQuotaStates(
    subscriptionId: string,
    planSlug: string
  ): Promise<Record<string, QuotaState>> {
    const quotas: Record<string, QuotaState> = {}

    // Get plan limits
    const planConfig = PlanService.getConfig(planSlug)
    if (!planConfig || !planConfig.limits) {
      return quotas
    }

    // For each limit in plan, get current usage
    for (const [limitSlug, limitValue] of Object.entries(planConfig.limits)) {
      if (limitValue === -1) {
        // Unlimited
        quotas[limitSlug] = {
          used: 0,
          limit: -1,
          unlimited: true,
          remaining: Infinity,
        }
        continue
      }

      // Get current usage from UsageService
      const quota = await SubscriptionService.checkQuota(
        (await SubscriptionService.getById(subscriptionId))?.teamId || '',
        limitSlug
      )

      quotas[limitSlug] = {
        used: quota.current,
        limit: quota.max,
        unlimited: quota.max === -1,
        remaining: quota.remaining,
      }
    }

    return quotas
  }
}
