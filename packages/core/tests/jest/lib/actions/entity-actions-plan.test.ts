/**
 * The entity server actions follow the team's plan as the API does (#745): a create asks the plan first, and what they
 * create and delete counts against the limit of `{entity}.create`.
 */
jest.mock('@/core/lib/actions/rate-limit', () => ({ actionRateLimitError: jest.fn(async () => null) }))
const mockService = { create: jest.fn(), delete: jest.fn(), deleteMany: jest.fn() }
jest.mock('@/core/lib/services/generic-entity.service', () => ({ GenericEntityService: mockService }))
jest.mock('@/core/lib/entities/registry', () => ({ entityRegistry: { get: () => ({ slug: 'pets', enabled: true, fields: [], access: { api: true } }) } }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), revalidateTag: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('next/headers', () => ({ headers: () => new Headers(), cookies: () => ({ get: () => ({ value: 'sess-1:team-1' }) }) }))
jest.mock('@/core/lib/auth/authorization-session', () => ({ getAuthorizationSession: async () => ({ user: { id: 'u-1' }, session: { id: 'sess-1' } }) }))
jest.mock('@/core/lib/permissions/check', () => ({ checkPermission: async () => true }))
const mockCan = jest.fn()
jest.mock('@/core/lib/services/subscription.service', () => ({ SubscriptionService: { canPerformAction: (...args: unknown[]) => mockCan(...args) } }))
const mockTrack = jest.fn()
jest.mock('@/core/lib/services/usage.service', () => ({ UsageService: { track: (...args: unknown[]) => mockTrack(...args) } }))
const mockMappings = { features: {} as Record<string, string>, limits: {} as Record<string, string> }
jest.mock('@nextsparkjs/registries/billing-registry', () => ({ BILLING_REGISTRY: { plans: [], actionMappings: mockMappings } }))

import { createEntity, deleteEntity, deleteEntities } from '@/core/lib/actions/entity.actions'

beforeEach(() => {
  jest.clearAllMocks()
  mockMappings.features = {}
  mockMappings.limits = { 'pets.create': 'pets' }
  mockCan.mockResolvedValue({ allowed: true })
  mockTrack.mockResolvedValue(undefined)
  mockService.create.mockResolvedValue({ id: 'pet-1' })
  mockService.delete.mockResolvedValue(true)
  mockService.deleteMany.mockResolvedValue(2)
})

it.each([
  ['feature_not_in_plan', 'Your plan does not include the required feature: pet_registry'],
  ['quota_exceeded', 'Quota exceeded for pets'],
])('createEntity refuses on %s and creates nothing', async (reason, error) => {
  mockMappings.features = { 'pets.create': 'pet_registry' }
  mockCan.mockResolvedValue({ allowed: false, reason })
  expect(await createEntity('pets', { name: 'Rex' })).toEqual({ success: false, error })
  expect(mockCan).toHaveBeenCalledWith('u-1', 'team-1', 'pets.create')
  expect(mockService.create).not.toHaveBeenCalled()
  expect(mockTrack).not.toHaveBeenCalled()
})

it('what the actions create and delete is counted', async () => {
  await createEntity('pets', { name: 'Rex' })
  await deleteEntity('pets', 'pet-1')
  await deleteEntities('pets', ['a', 'b', 'c'])
  expect(mockTrack.mock.calls.map(([usage]) => [usage.limitSlug, usage.delta, usage.action])).toEqual([
    ['pets', 1, 'pets.create'],
    ['pets', -1, 'pets.delete'],
    ['pets', -2, 'pets.delete'],
  ])
})

it('a delete that removed nothing counts nothing, and a failure to count does not fail the action', async () => {
  mockService.delete.mockResolvedValue(false)
  mockService.deleteMany.mockResolvedValue(0)
  await deleteEntity('pets', 'gone')
  await deleteEntities('pets', ['gone'])
  expect(mockTrack).not.toHaveBeenCalled()
  mockTrack.mockRejectedValue(new Error('no subscription'))
  expect(await createEntity('pets', { name: 'Rex' })).toMatchObject({ success: true })
})

it('an entity that no mapping names asks the plan nothing', async () => {
  mockMappings.limits = {}
  expect(await createEntity('pets', { name: 'Rex' })).toMatchObject({ success: true })
  expect(mockCan).not.toHaveBeenCalled()
  expect(mockTrack).not.toHaveBeenCalled()
})
