/**
 * Unit Tests - SubscriptionService
 *
 * Tests all SubscriptionService methods for subscription management,
 * feature checks, and quota enforcement.
 */

import { SubscriptionService } from '@/core/lib/services/subscription.service'
import { queryOneWithRLS, queryWithRLS, mutateWithRLS } from '@/core/lib/db'
import type { Subscription, Plan, SubscriptionWithPlan } from '@/core/lib/billing/types'

// Mock database functions
jest.mock('@/core/lib/db', () => ({
  queryOneWithRLS: jest.fn(),
  queryWithRLS: jest.fn(),
  mutateWithRLS: jest.fn(),
}))

// Mock PlanService
jest.mock('@/core/lib/services/plan.service', () => ({
  PlanService: {
    getBySlug: jest.fn(),
    getDefault: jest.fn(),
    getFeatures: jest.fn(),
    getLimit: jest.fn(),
    getLimits: jest.fn(),
    isUpgrade: jest.fn(),
    getConfig: jest.fn(),
    getPriceId: jest.fn(),
  },
}))

const mockExpireTrials = jest.fn()
jest.mock('@/core/lib/billing/jobs', () => ({ expireTrials: () => mockExpireTrials() }))

// Mock UsageService
jest.mock('@/core/lib/services/usage.service', () => ({
  UsageService: {
    getCurrent: jest.fn(),
  },
}))

// Mock TeamMemberService
jest.mock('@/core/lib/services/team-member.service', () => ({
  TeamMemberService: {
    hasPermission: jest.fn(),
  },
}))

// Mock billing helpers
jest.mock('@/core/lib/billing/helpers', () => ({
  getPeriodKey: jest.fn().mockReturnValue('2024-01'),
  calculatePercentUsed: jest.fn().mockImplementation((current, limit) =>
    limit > 0 ? Math.round((current / limit) * 100) : 0
  ),
  isSubscriptionActive: jest.fn().mockImplementation(
    (status) => status === 'active' || status === 'trialing'
  ),
  hasFeature: jest.fn().mockImplementation(
    (features, feature) => features?.includes(feature) ?? false
  ),
}))

// Mock billing registry
jest.mock('@/core/lib/registries/billing-registry', () => ({
  BILLING_REGISTRY: {
    limits: {
      projects: { resetPeriod: 'monthly', name: 'Projects' },
      members: { resetPeriod: 'monthly', name: 'Team Members' },
      api_calls: { resetPeriod: 'monthly', name: 'API Calls' },
      team_members: { resetPeriod: 'never', name: 'Team Members' },
    },
    actionMappings: {
      permissions: { create_project: 'projects.create' },
      features: { use_analytics: 'analytics' },
      limits: { create_project: 'projects' },
    },
    plans: [],
  },
}))

// Mock stripe gateway (not actually used in tests but needs to be mocked)
jest.mock('@/core/lib/billing/gateways/stripe', () => ({
  updateSubscriptionPlan: jest.fn(),
}))

// Mock enforcement module
jest.mock('@/core/lib/billing/enforcement', () => ({
  checkDowngrade: jest.fn().mockResolvedValue({ canDowngrade: true, warnings: [] }),
}))

import { PlanService } from '@/core/lib/services/plan.service'
import { UsageService } from '@/core/lib/services/usage.service'
import { TeamMemberService } from '@/core/lib/services/team-member.service'

const mockQueryOneWithRLS = queryOneWithRLS as jest.MockedFunction<typeof queryOneWithRLS>
const mockQueryWithRLS = queryWithRLS as jest.MockedFunction<typeof queryWithRLS>
const mockMutateWithRLS = mutateWithRLS as jest.MockedFunction<typeof mutateWithRLS>
const mockPlanService = PlanService as jest.Mocked<typeof PlanService>
const mockUsageService = UsageService as jest.Mocked<typeof UsageService>
const mockTeamMemberService = TeamMemberService as jest.Mocked<typeof TeamMemberService>

// Sample plan data
const mockPlan: Plan = {
  id: 'plan-789',
  slug: 'pro',
  name: 'Pro Plan',
  type: 'paid',
  price: 29,
  priceYearly: 290,
  features: ['analytics', 'api_access'],
  limits: { projects: 100, members: 10 },
  sortOrder: 2,
  isPublic: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
}

// Sample subscription data
const mockSubscription: Subscription = {
  id: 'sub-123',
  teamId: 'team-456',
  planId: 'plan-789',
  status: 'active',
  billingInterval: 'monthly',
  currentPeriodStart: '2024-01-01',
  currentPeriodEnd: '2024-02-01',
  cancelAtPeriodEnd: false,
  externalSubscriptionId: 'stripe_sub_123',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
}

// SubscriptionWithPlan has a nested plan object
const mockSubscriptionWithPlan: SubscriptionWithPlan = {
  ...mockSubscription,
  plan: mockPlan,
}

describe('SubscriptionService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  // ===========================================
  // QUERIES
  // ===========================================

  describe('getById', () => {
    it('returns subscription when found', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscription)

      const result = await SubscriptionService.getById('sub-123')

      expect(result).toEqual(mockSubscription)
    })

    it('returns null when not found', async () => {
      mockQueryOneWithRLS.mockResolvedValue(null)

      const result = await SubscriptionService.getById('non-existent')

      expect(result).toBeNull()
    })

    it('throws error for empty id', async () => {
      await expect(SubscriptionService.getById('')).rejects.toThrow('Subscription ID is required')
    })
  })

  describe('getByTeamId', () => {
    it('returns subscription with plan details', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscriptionWithPlan)

      const result = await SubscriptionService.getByTeamId('team-456')

      expect(result?.plan.slug).toBe('pro')
    })

    it('returns null when no subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue(null)

      const result = await SubscriptionService.getByTeamId('team-without-sub')

      expect(result).toBeNull()
    })
  })

  describe('getByUserId', () => {
    it('returns subscription for user', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscriptionWithPlan)

      const result = await SubscriptionService.getByUserId('user-123')

      expect(result).toEqual(mockSubscriptionWithPlan)
    })
  })

  describe('getActive', () => {
    it('returns active subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscriptionWithPlan)

      const result = await SubscriptionService.getActive('team-456')

      expect(result?.status).toBe('active')
    })

    it('returns null for inactive subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue(null)

      const result = await SubscriptionService.getActive('team-without-active')

      expect(result).toBeNull()
    })
  })

  // ===========================================
  // MUTATIONS
  // ===========================================

  describe('create', () => {
    it('creates subscription', async () => {
      mockMutateWithRLS.mockResolvedValue({ rows: [mockSubscription], rowCount: 1 })

      const result = await SubscriptionService.create('team-456', 'plan-789')

      expect(result).toEqual(mockSubscription)
    })

    it('creates with trial days', async () => {
      mockMutateWithRLS.mockResolvedValue({ rows: [{ ...mockSubscription, status: 'trialing' }], rowCount: 1 })

      const result = await SubscriptionService.create('team-456', 'plan-789', { trialDays: 14 })

      expect(result.status).toBe('trialing')
      expect(mockMutateWithRLS).toHaveBeenCalled()
    })
  })

  describe('createDefault', () => {
    it('creates free subscription', async () => {
      mockPlanService.getDefault.mockResolvedValue({ id: 'plan-free', slug: 'free' } as any)
      mockMutateWithRLS.mockResolvedValue({ rows: [mockSubscription], rowCount: 1 })

      const result = await SubscriptionService.createDefault('team-456')

      expect(result).toEqual(mockSubscription)
    })

    it('throws error when default plan not found', async () => {
      mockPlanService.getDefault.mockResolvedValue(null)

      await expect(SubscriptionService.createDefault('team-456')).rejects.toThrow('Default plan not found')
    })
  })

  describe('updateStatus', () => {
    it('updates subscription status', async () => {
      mockMutateWithRLS.mockResolvedValue({ rows: [{ ...mockSubscription, status: 'canceled' }], rowCount: 1 })

      const result = await SubscriptionService.updateStatus('sub-123', 'canceled')

      expect(result.status).toBe('canceled')
    })
  })

  describe('cancel', () => {
    it('cancels subscription at period end', async () => {
      mockMutateWithRLS.mockResolvedValue({ rows: [{ ...mockSubscription, cancelAtPeriodEnd: true }], rowCount: 1 })

      await SubscriptionService.cancel('sub-123')

      expect(mockMutateWithRLS).toHaveBeenCalledWith(
        expect.stringContaining('"cancelAtPeriodEnd" = true'),
        expect.any(Array)
      )
    })
  })

  describe('pause', () => {
    it('pauses active subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue({ ...mockSubscription, status: 'active' })
      mockMutateWithRLS.mockResolvedValue({ rows: [{ ...mockSubscription, status: 'paused' }], rowCount: 1 })

      const result = await SubscriptionService.pause('sub-123')

      expect(result.status).toBe('paused')
    })

    it('throws error when not active', async () => {
      mockQueryOneWithRLS.mockResolvedValue({ ...mockSubscription, status: 'canceled' })

      await expect(SubscriptionService.pause('sub-123')).rejects.toThrow('Can only pause active subscriptions')
    })
  })

  describe('resume', () => {
    it('resumes paused subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue({ ...mockSubscription, status: 'paused' })
      mockMutateWithRLS.mockResolvedValue({ rows: [{ ...mockSubscription, status: 'active' }], rowCount: 1 })

      const result = await SubscriptionService.resume('sub-123')

      expect(result.status).toBe('active')
    })

    it('throws error when not paused', async () => {
      mockQueryOneWithRLS.mockResolvedValue({ ...mockSubscription, status: 'active' })

      await expect(SubscriptionService.resume('sub-123')).rejects.toThrow('Can only resume paused subscriptions')
    })
  })

  // ===========================================
  // FEATURE/QUOTA CHECKS
  // ===========================================

  describe('hasFeature', () => {
    it('returns true when subscription has feature', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscriptionWithPlan)
      mockPlanService.getConfig.mockReturnValue({
        slug: 'pro',
        features: ['analytics', 'api_access'],
        limits: {},
      })

      const result = await SubscriptionService.hasFeature('team-456', 'analytics')

      expect(result).toBe(true)
    })

    it('returns false when subscription lacks feature', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscriptionWithPlan)
      mockPlanService.getConfig.mockReturnValue({
        slug: 'pro',
        features: ['analytics'],
        limits: {},
      })

      const result = await SubscriptionService.hasFeature('team-456', 'custom_domain')

      expect(result).toBe(false)
    })

    it('returns false when no subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue(null)

      const result = await SubscriptionService.hasFeature('team-without-sub', 'analytics')

      expect(result).toBe(false)
    })
  })

  describe('checkQuota', () => {
    it('returns allowed when under quota with correct remaining calculation', async () => {
      mockQueryOneWithRLS
        .mockResolvedValueOnce(mockSubscriptionWithPlan) // getActive
        .mockResolvedValueOnce({ currentValue: 50 }) // usage query
      mockPlanService.getLimit.mockReturnValue(100)

      const result = await SubscriptionService.checkQuota('team-456', 'projects')

      expect(result.allowed).toBe(true)
      expect(result.current).toBe(50)
      expect(result.max).toBe(100)
      expect(result.remaining).toBe(50) // 100 - 50 = 50
      expect(result.percentUsed).toBe(50) // 50% used
    })

    it('returns not allowed when at quota with zero remaining', async () => {
      mockQueryOneWithRLS
        .mockResolvedValueOnce(mockSubscriptionWithPlan) // getActive
        .mockResolvedValueOnce({ currentValue: 100 }) // usage query
      mockPlanService.getLimit.mockReturnValue(100)

      const result = await SubscriptionService.checkQuota('team-456', 'projects')

      expect(result.allowed).toBe(false)
      expect(result.remaining).toBe(0)
      expect(result.percentUsed).toBe(100) // 100% used
    })

    it('returns not allowed when over quota', async () => {
      mockQueryOneWithRLS
        .mockResolvedValueOnce(mockSubscriptionWithPlan) // getActive
        .mockResolvedValueOnce({ currentValue: 150 }) // usage query - over limit
      mockPlanService.getLimit.mockReturnValue(100)

      const result = await SubscriptionService.checkQuota('team-456', 'projects')

      expect(result.allowed).toBe(false)
      expect(result.remaining).toBe(0) // Math.max(0, -50) = 0
    })

    it('returns allowed for unlimited (-1)', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscriptionWithPlan)
      mockPlanService.getLimit.mockReturnValue(-1)

      const result = await SubscriptionService.checkQuota('team-456', 'projects')

      expect(result.allowed).toBe(true)
      expect(result.max).toBe(-1)
    })

    it('counts the members of the team for team_members, which no usage row records (#744)', async () => {
      mockQueryOneWithRLS
        .mockResolvedValueOnce(mockSubscriptionWithPlan) // getActive
        .mockResolvedValueOnce({ currentValue: 4 }) // members of the team
      mockPlanService.getLimits.mockReturnValue({ team_members: 3 })

      const result = await SubscriptionService.checkQuota('team-456', 'team_members')

      expect(result).toMatchObject({ allowed: false, current: 4, max: 3, remaining: 0 })
      expect(mockQueryOneWithRLS.mock.calls.at(-1)![0]).toMatch(/COUNT.*FROM "team_members"/)
    })

    it('returns not allowed when no active subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue(null) // no active subscription

      const result = await SubscriptionService.checkQuota('team-456', 'projects')

      expect(result.allowed).toBe(false)
      expect(result.current).toBe(0)
      expect(result.max).toBe(0)
    })

    it('returns allowed for unknown limit (not in registry)', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscriptionWithPlan)

      const result = await SubscriptionService.checkQuota('team-456', 'unknown_limit')

      expect(result.allowed).toBe(true)
      expect(result.max).toBe(-1)
    })
  })

  describe('canPerformAction', () => {
    it('a superadmin skips the plan restrictions of an action with no permission mapping, member or not', async () => {
      mockQueryOneWithRLS.mockResolvedValueOnce({ role: 'superadmin' })

      const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'use_analytics')

      expect(result.allowed).toBe(true)
    })

    // The permission mapped for an action follows teams.appRoleBypass, as the UI does (#457): by default a
    // developer skips it and a superadmin follows their team role
    it.each([
      ['superadmin', 'member', false],
      ['superadmin', 'owner', true],
      ['developer', 'viewer', true],
      ['member', 'member', false],
    ])('a %s with team role %s gets the mapped permission: %s', async (appRole, teamRole, allowed) => {
      mockQueryOneWithRLS
        .mockResolvedValueOnce({ role: appRole })
        .mockResolvedValueOnce({ role: teamRole, userRole: appRole })

      // An owner-only permission of the registry mock
      const { BILLING_REGISTRY } = jest.requireMock('@/core/lib/registries/billing-registry') as any
      const { permissions } = BILLING_REGISTRY.actionMappings
      BILLING_REGISTRY.actionMappings.permissions = { create_project: 'customers.delete' }
      try {
        const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')
        expect(result).toEqual(allowed ? { allowed: true } : { allowed: false, reason: 'no_permission' })
      } finally {
        BILLING_REGISTRY.actionMappings.permissions = permissions
      }
    })

    it('an invalid teams.appRoleBypass makes a mapped permission fail, not pass unchecked', async () => {
      const { TEAMS_CONFIG } = require('@/core/lib/config/config-client')
      TEAMS_CONFIG.appRoleBypass = 'everyone'
      mockQueryOneWithRLS
        .mockResolvedValueOnce({ role: 'member' })
        .mockResolvedValueOnce({ role: 'member', userRole: 'member' })
      try {
        await expect(SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')).rejects.toThrow(
          /teams\.appRoleBypass/
        )
      } finally {
        delete TEAMS_CONFIG.appRoleBypass
      }
    })

    it('a superadmin outside the team does not get a mapped permission', async () => {
      mockQueryOneWithRLS.mockResolvedValueOnce({ role: 'superadmin' }).mockResolvedValueOnce(null)

      const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')

      expect(result).toEqual({ allowed: false, reason: 'no_permission' })
    })

    it('returns not allowed when user is not team member', async () => {
      mockQueryOneWithRLS
        .mockResolvedValueOnce({ role: 'user' }) // user role query
        .mockResolvedValueOnce(null) // team member query (not a member)

      const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')

      expect(result.allowed).toBe(false)
      expect(result.reason).toBe('no_permission')
    })

    it('allows a mapped limit when the project declares no plans (billing free)', async () => {
      mockQueryOneWithRLS
        .mockResolvedValueOnce({ role: 'user' }) // user role query
        .mockResolvedValueOnce({ role: 'member', userRole: 'user' }) // team member query

      // The mocked registry maps a permission for this action; the RBAC rules are not under test here
      const { BILLING_REGISTRY } = jest.requireMock('@/core/lib/registries/billing-registry') as any
      const permissions = BILLING_REGISTRY.actionMappings.permissions
      BILLING_REGISTRY.actionMappings.permissions = {}
      try {
        const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')
        expect(result).toEqual({ allowed: true })
      } finally {
        BILLING_REGISTRY.actionMappings.permissions = permissions
      }
    })

    describe('when the project declares plans', () => {
      // Run `fn` with a non-empty plan list and no RBAC mapping, restoring the shared mock after
      const withPlans = async (fn: () => Promise<void>) => {
        const { BILLING_REGISTRY } = jest.requireMock('@/core/lib/registries/billing-registry') as any
        const { permissions } = BILLING_REGISTRY.actionMappings
        const plans = BILLING_REGISTRY.plans
        BILLING_REGISTRY.actionMappings.permissions = {}
        BILLING_REGISTRY.plans = [{ slug: 'pro', limits: { projects: 10 }, features: ['basic'] }]
        try {
          await fn()
        } finally {
          BILLING_REGISTRY.actionMappings.permissions = permissions
          BILLING_REGISTRY.plans = plans
        }
      }

      it('denies a limited action when the team has no subscription', async () => {
        await withPlans(async () => {
          mockQueryOneWithRLS
            .mockResolvedValueOnce({ role: 'user' })
            .mockResolvedValueOnce({ role: 'member', userRole: 'user' })
            .mockResolvedValueOnce(null) // no active subscription

          const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')

          expect(result.allowed).toBe(false)
          expect(result.reason).toBe('quota_exceeded')
        })
      })

      it('denies an action whose feature is not in the plan', async () => {
        await withPlans(async () => {
          mockQueryOneWithRLS
            .mockResolvedValueOnce({ role: 'user' })
            .mockResolvedValueOnce({ role: 'member', userRole: 'user' })
            .mockResolvedValueOnce(null) // no active subscription -> no feature

          const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'use_analytics')

          expect(result).toEqual({ allowed: false, reason: 'feature_not_in_plan' })
        })
      })

      describe('on the connection that row-level security applies to (the nextspark_app cutover)', () => {
        // What the subscriptions policy does there: the owners and admins of a team read its subscription, and a
        // member, an editor or a viewer reads none. The third argument is the user the statement runs as; without
        // it the statement runs on the service connection, which reads every row.
        const asAMemberOfTheTeam = () =>
          mockQueryOneWithRLS.mockImplementation((async (sql: string, _params?: unknown[], userId?: string) => {
            if (/FROM "users"/.test(sql)) return { role: 'user' }
            if (/FROM "team_members"/.test(sql)) return { role: 'member', userRole: 'user' }
            if (/FROM "subscriptions"/.test(sql)) return userId ? null : mockSubscriptionWithPlan
            if (/FROM "usage"/.test(sql)) return { currentValue: 3 }
            return null
          }) as never)

        afterEach(() => mockQueryOneWithRLS.mockReset())

        it('a member has the quota of the team, though they cannot read its subscription', async () => {
          await withPlans(async () => {
            asAMemberOfTheTeam()
            mockPlanService.getLimit.mockReturnValue(10)

            const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')

            expect(result.allowed).toBe(true)
            expect(result.quota).toMatchObject({ allowed: true, current: 3, max: 10 })
          })
        })

        it('a member is still refused when the quota of the team is used up', async () => {
          await withPlans(async () => {
            asAMemberOfTheTeam()
            mockPlanService.getLimit.mockReturnValue(3)

            const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'create_project')

            expect(result).toMatchObject({ allowed: false, reason: 'quota_exceeded', quota: { current: 3, max: 3 } })
          })
        })

        it('a member has the features of the plan of the team', async () => {
          await withPlans(async () => {
            asAMemberOfTheTeam()
            mockPlanService.getConfig.mockReturnValue({ slug: 'pro', features: ['analytics'], limits: {} } as never)

            const result = await SubscriptionService.canPerformAction('user-123', 'team-456', 'use_analytics')

            expect(result.allowed).toBe(true)
          })
        })

        it('someone who is not in the team is refused before the plan is looked at', async () => {
          await withPlans(async () => {
            mockQueryOneWithRLS.mockImplementation((async (sql: string) => {
              if (/FROM "users"/.test(sql)) return { role: 'user' }
              if (/FROM "subscriptions"/.test(sql)) return mockSubscriptionWithPlan
              return null // no row in team_members
            }) as never)

            const result = await SubscriptionService.canPerformAction('outsider', 'team-456', 'create_project')

            expect(result).toEqual({ allowed: false, reason: 'no_permission' })
            expect(mockQueryOneWithRLS.mock.calls.some(([sql]) => /FROM "subscriptions"/.test(String(sql)))).toBe(false)
          })
        })
      })
    })

    it('returns not allowed for empty parameters', async () => {
      const result = await SubscriptionService.canPerformAction('', 'team-456', 'create_project')

      expect(result.allowed).toBe(false)
      expect(result.reason).toBe('no_permission')
    })
  })

  // ===========================================
  // FILTERING QUERIES
  // ===========================================

  describe('listByStatus', () => {
    it('returns subscriptions by status', async () => {
      mockQueryWithRLS.mockResolvedValue([mockSubscriptionWithPlan])

      const result = await SubscriptionService.listByStatus('active')

      expect(result).toHaveLength(1)
    })
  })

  describe('listExpiringSoon', () => {
    it('returns subscriptions expiring within days', async () => {
      mockQueryWithRLS.mockResolvedValue([mockSubscriptionWithPlan])

      const result = await SubscriptionService.listExpiringSoon(7)

      expect(result).toHaveLength(1)
    })
  })

  describe('listByPlan', () => {
    it('returns subscriptions for plan', async () => {
      mockQueryWithRLS.mockResolvedValue([mockSubscriptionWithPlan])

      const result = await SubscriptionService.listByPlan('pro')

      expect(result).toHaveLength(1)
    })
  })

  describe('getByExternalId', () => {
    it('returns subscription by external ID', async () => {
      mockQueryOneWithRLS.mockResolvedValue(mockSubscription)

      const result = await SubscriptionService.getByExternalId('stripe_sub_123')

      expect(result).toEqual(mockSubscription)
    })
  })

  describe('countByPlan', () => {
    it('returns count per plan', async () => {
      mockQueryWithRLS.mockResolvedValue([
        { slug: 'free', count: '100' },
        { slug: 'pro', count: '50' },
      ])

      const result = await SubscriptionService.countByPlan()

      expect(result).toEqual({ free: 100, pro: 50 })
    })

    it('returns single count when planSlug provided', async () => {
      mockQueryOneWithRLS.mockResolvedValue({ count: '50' })

      const result = await SubscriptionService.countByPlan('pro')

      expect(result).toBe(50)
    })
  })

  describe('getHistory', () => {
    it('returns subscription history for team', async () => {
      mockQueryWithRLS.mockResolvedValue([mockSubscriptionWithPlan])

      const result = await SubscriptionService.getHistory('team-456')

      expect(result).toHaveLength(1)
    })
  })

  // ===========================================
  // PLAN CHANGES
  // ===========================================

  describe('changePlan', () => {
    it('returns error for empty teamId', async () => {
      const result = await SubscriptionService.changePlan('', 'pro')

      expect(result.success).toBe(false)
      expect(result.error).toBe('Team ID is required')
    })

    it('returns error for empty targetPlanSlug', async () => {
      const result = await SubscriptionService.changePlan('team-456', '')

      expect(result.success).toBe(false)
      expect(result.error).toBe('Target plan slug is required')
    })

    it('returns error when no active subscription', async () => {
      mockQueryOneWithRLS.mockResolvedValue(null)

      const result = await SubscriptionService.changePlan('team-456', 'pro')

      expect(result.success).toBe(false)
      expect(result.error).toBe('No active subscription found')
    })

    it('refuses a past_due subscription before the provider or the plan are asked', async () => {
      mockQueryOneWithRLS.mockResolvedValue({
        ...mockSubscriptionWithPlan,
        status: 'past_due',
        externalSubscriptionId: 'stripe_sub_123',
      })
      mockPlanService.getConfig.mockClear()

      const result = await SubscriptionService.changePlan('team-456', 'pro')

      expect(result).toEqual({ success: false, error: expect.stringContaining('last payment failed') })
      expect(mockPlanService.getConfig).not.toHaveBeenCalled()
    })

    it('returns error when target plan not found in registry', async () => {
      mockQueryOneWithRLS.mockResolvedValue({
        ...mockSubscriptionWithPlan,
        externalSubscriptionId: 'stripe_sub_123',
      })
      mockPlanService.getConfig.mockReturnValue(null)

      const result = await SubscriptionService.changePlan('team-456', 'nonexistent')

      expect(result.success).toBe(false)
      expect(result.error).toContain('not found')
    })

    it('returns error when no price ID available', async () => {
      mockQueryOneWithRLS.mockResolvedValue({
        ...mockSubscriptionWithPlan,
        externalSubscriptionId: 'stripe_sub_123',
      })
      mockPlanService.getConfig.mockReturnValue({ slug: 'enterprise', features: [], limits: {} })
      mockPlanService.getPriceId.mockReturnValue(null)

      const result = await SubscriptionService.changePlan('team-456', 'enterprise')

      expect(result.success).toBe(false)
      expect(result.error).toContain('No price ID configured')
    })
  })

  // ===========================================
  // BACKGROUND JOBS
  // ===========================================

  // Against a real database in tests/jest/lib/billing/default-plan-fallback.test.ts
  describe('processExpiredTrials', () => {
    it('counts the trials that became active and the ones that expired', async () => {
      mockQueryWithRLS.mockResolvedValueOnce([{ id: 'sub-1' }]) // UPDATE to active
      mockExpireTrials.mockResolvedValueOnce({ processed: 2, errors: [] })

      expect(await SubscriptionService.processExpiredTrials()).toBe(3)
    })

    it('fails when a trial could not be expired', async () => {
      mockQueryWithRLS.mockResolvedValueOnce([])
      mockExpireTrials.mockResolvedValueOnce({ processed: 1, errors: ['Failed to expire trial sub-2'] })

      await expect(SubscriptionService.processExpiredTrials()).rejects.toThrow('sub-2')
    })
  })
})
