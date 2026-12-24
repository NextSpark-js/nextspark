/**
 * The owner of a team whose last payment failed opens the billing portal, where it pays: the route's own check
 * (TeamMembership.canPerformAction) lets a past_due subscription through, and still asks the role.
 */
import { routeHarness, makeReq, sessionAs, MEMBER } from './input-validation/__helpers__/route-harness'
import { TeamMembership } from '@/core/lib/services/membership.service'
import { PermissionService } from '@/core/lib/services/permission.service'
import type { TeamMembershipData } from '@/core/lib/permissions/types'

let mockMembership: TeamMembership
jest.mock('@/core/lib/services', () => ({
  MembershipService: { get: async () => mockMembership },
  SubscriptionService: { getActive: async () => ({ id: 'sub-1', status: 'past_due', externalCustomerId: 'cus_1' }) },
}))
const mockPortal = jest.fn(async (_params: { customerId: string }) => ({ url: 'https://pay.example.test/session' }))
jest.mock('@/core/lib/billing/gateways/factory', () => ({ getBillingGateway: async () => ({ createPortalSession: mockPortal }) }))

import { POST as openPortal } from '@/app/api/v1/billing/portal/route'

const membership = (permissions: string[]) => new TeamMembership({
  userId: 'u1', teamId: 'team-1', role: 'owner', hierarchy: 100, permissions, features: [], quotas: {},
  subscription: { id: 'sub-1', planSlug: 'pro', planName: 'Pro', status: 'past_due', trialEndsAt: null, currentPeriodEnd: null },
} as unknown as TeamMembershipData)
const open = () => openPortal(makeReq('POST', '/api/v1/billing/portal', undefined, { 'x-team-id': 'team-1' }), undefined as never)

beforeEach(() => {
  routeHarness.reset()
  routeHarness.mocks.authenticateRequest.mockResolvedValue(sessionAs(MEMBER))
  mockPortal.mockClear()
  jest.spyOn(PermissionService, 'isValid').mockReturnValue(true) // the test registry has no billing permissions
})

test('a past_due team opens the portal', async () => {
  mockMembership = membership(['team.billing.manage'])
  const response = await open()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ data: { url: 'https://pay.example.test/session' } })
  expect(mockPortal).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'cus_1' }))
})

test('a role without team.billing.manage is still refused', async () => {
  mockMembership = membership([])
  expect((await open()).status).toBe(403)
  expect(mockPortal).not.toHaveBeenCalled()
})
