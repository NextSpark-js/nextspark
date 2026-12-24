/**
 * The plan on `{entity}.create` over the API (and over MCP, whose create tool calls this handler): a feature mapped to it
 * is enforced as a limit is, with or without a limit beside it (#745).
 */

import { harness, makeRequest, SESSION_AUTH, type MockResponse } from './__helpers__/generic-handler-harness'
import { handleGenericCreate, handleGenericDelete } from '@/core/lib/api/entity/generic-handler'

const { mocks } = harness
const { BILLING_REGISTRY } = jest.requireMock('@nextsparkjs/registries/billing-registry')
const { SubscriptionService } = jest.requireMock('@/core/lib/services/subscription.service')
const canPerformAction = SubscriptionService.canPerformAction as jest.Mock

const create = () =>
  handleGenericCreate(makeRequest({ method: 'POST', headers: { 'x-team-id': 'team-1' }, body: { name: 'Rex' } })) as unknown as Promise<MockResponse>
const inserts = () => mocks.mutateWithRLS.mock.calls.filter(([sql]: [string]) => /INSERT INTO "pets"/.test(sql))
const map = (features: Record<string, string>, limits: Record<string, string> = {}) => {
  BILLING_REGISTRY.actionMappings = { features, limits }
}

beforeEach(() => {
  harness.reset()
  mocks.authenticateRequest.mockResolvedValue(SESSION_AUTH())
  mocks.mutateWithRLS.mockResolvedValue({ rows: [{ id: 'pet-1', name: 'Rex' }] })
  canPerformAction.mockResolvedValue({ allowed: true })
})

it('a feature the plan lacks, with no limit mapped, refuses the create and writes nothing', async () => {
  map({ 'pets.create': 'pet_registry' })
  canPerformAction.mockResolvedValue({ allowed: false, reason: 'feature_not_in_plan' })
  const response = await create()
  expect(response.status).toBe(403)
  expect(response.body).toMatchObject({ code: 'FEATURE_NOT_IN_PLAN', error: 'Your plan does not include the required feature: pet_registry' })
  expect(canPerformAction).toHaveBeenCalledWith('session-user-1', 'team-1', 'pets.create')
  expect(inserts()).toHaveLength(0)
})

it('a feature the plan has lets it through, and counts no usage without a limit', async () => {
  map({ 'pets.create': 'pet_registry' })
  expect((await create()).status).toBe(201)
  expect(inserts()).toHaveLength(1)
  expect(mocks.usageTrack).not.toHaveBeenCalled()
})

it.each([
  ['quota_exceeded', 429, 'QUOTA_EXCEEDED'],
  ['no_permission', 403, 'PERMISSION_DENIED'],
])('%s answers %i %s', async (reason, status, code) => {
  map({}, { 'pets.create': 'pets' })
  canPerformAction.mockResolvedValue({ allowed: false, reason })
  const response = await create()
  expect([response.status, response.body.code]).toEqual([status, code])
  expect(inserts()).toHaveLength(0)
})

it('a limit is still counted after the create', async () => {
  map({}, { 'pets.create': 'pets' })
  expect((await create()).status).toBe(201)
  expect(mocks.usageTrack).toHaveBeenCalledWith(expect.objectContaining({ limitSlug: 'pets', delta: 1, action: 'pets.create', resourceId: 'pet-1' }))
})

it('a delete gives the unit back', async () => {
  map({}, { 'pets.create': 'pets' })
  const request = makeRequest({ method: 'DELETE', headers: { 'x-team-id': 'team-1' } })
  const response = (await handleGenericDelete(request, { params: Promise.resolve({ entity: 'pets', id: 'pet-1' }) } as never)) as unknown as MockResponse
  expect(response.status).toBe(200)
  expect(mocks.usageTrack).toHaveBeenCalledWith(expect.objectContaining({ limitSlug: 'pets', delta: -1, action: 'pets.delete', resourceId: 'pet-1' }))
})

it('an entity that no mapping names asks the plan nothing', async () => {
  map({ 'tasks.create': 'x' }, { 'team.members.invite': 'team_members' })
  expect((await create()).status).toBe(201)
  expect(canPerformAction).not.toHaveBeenCalled()
})
