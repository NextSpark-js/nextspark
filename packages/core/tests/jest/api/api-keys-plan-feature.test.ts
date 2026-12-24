/**
 * POST /api/v1/api-keys is the action `api.generate_key` of the billing config (#745): the plan of the team the key is
 * minted for has to include the feature mapped to it. The real SubscriptionService decides here; only the database, the
 * authentication and the registry are fixtures.
 */
import { NextRequest, NextResponse } from 'next/server'

const mockRegistry = {
  features: {}, limits: {},
  plans: [
    { slug: 'free', features: ['basic'], limits: {} },
    { slug: 'pro', features: ['basic', 'api_access'], limits: {} },
    { slug: 'enterprise', features: ['*'], limits: {} },
  ],
  actionMappings: { permissions: {}, features: { 'api.generate_key': 'api_access' } as Record<string, string>, limits: {} },
}
jest.mock('@nextsparkjs/registries/billing-registry', () => ({ BILLING_REGISTRY: mockRegistry }))

const mockAuthenticate = jest.fn()
jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticate(...args),
  resolveTeamContext: async (request: Request) => request.headers.get('x-team-id'),
  createAuthFailureResponse: () => NextResponse.json({}, { status: 401 }),
}))
const mockValidateScopes = jest.fn()
jest.mock('@nextsparkjs/core/lib/api/auth', () => ({ validateScopesForUser: (...args: unknown[]) => mockValidateScopes(...args) }))
jest.mock('@nextsparkjs/core/lib/api/helpers', () => ({
  readJsonObject: async (request: { json: () => Promise<unknown> }) => ({ data: await request.json() }),
  createApiResponse: (data: unknown, _meta: unknown, status = 200) => NextResponse.json(data, { status }),
  createApiError: (error: string, status: number, _details: unknown, code: string) => NextResponse.json({ error, code }, { status }),
  withApiLogging: (handler: unknown) => handler,
  handleCorsPreflightRequest: jest.fn(),
  addCorsHeaders: (response: unknown) => response,
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))

const mockQueryOne = jest.fn()
const mockInsert = jest.fn(async () => ({ rows: [{ id: 'k-1' }] }))
jest.mock('@nextsparkjs/core/lib/db', () => ({
  queryWithRLS: async () => [{ count: 0 }],
  queryOneWithRLS: (...args: unknown[]) => mockQueryOne(...args),
  mutateWithRLS: (...args: unknown[]) => mockInsert(...(args as [])),
  getTransactionClient: jest.fn(),
}))

import { POST } from '../../../src/routes/api/v1/api-keys/route'

/** The team's subscription, or none */
function onPlan(plan: string | null) {
  mockQueryOne.mockImplementation(async (sql: string, params: unknown[]) => {
    if (!/FROM "users"/.test(sql) && !params.includes('team-1')) throw new Error('asked about another team')
    if (/FROM "users"/.test(sql)) return { role: 'member' }
    if (/FROM "team_members"/.test(sql)) return { role: 'owner', userRole: 'member' }
    if (/FROM "subscriptions"/.test(sql)) return plan && { id: 's-1', status: 'active', plan: { slug: plan } }
    return null
  })
}

const create = () =>
  POST(new NextRequest('http://localhost/api/v1/api-keys', { method: 'POST', headers: { 'x-team-id': 'team-1' }, body: JSON.stringify({ name: 'k', scopes: ['users:read'] }) }), undefined as never)

beforeEach(() => {
  jest.clearAllMocks()
  mockRegistry.actionMappings.features = { 'api.generate_key': 'api_access' }
  mockValidateScopes.mockResolvedValue({ valid: true, allowedScopes: ['users:read'], deniedScopes: [] })
  mockAuthenticate.mockResolvedValue({ success: true, type: 'session', user: { id: 'u-1', role: 'member' } })
})

it.each([['free'], [null]])('a team on the plan %s, without the feature, gets 403 and no key', async plan => {
  onPlan(plan)
  const response = await create()
  expect(response.status).toBe(403)
  expect(await response.json()).toMatchObject({ code: 'FEATURE_NOT_IN_PLAN', error: expect.stringContaining('api_access') })
  expect(mockInsert).not.toHaveBeenCalled()
})

it.each(['pro', 'enterprise'])('a team on %s creates the key', async plan => {
  onPlan(plan)
  expect((await create()).status).toBe(201)
  expect(mockInsert).toHaveBeenCalledTimes(1)
})

it('a config that maps no feature to it asks nothing and creates the key', async () => {
  onPlan('free')
  mockRegistry.actionMappings.features = {}
  expect((await create()).status).toBe(201)
  expect(mockQueryOne).not.toHaveBeenCalled()
})

it('a caller who may not mint those scopes is told so, whatever the plan', async () => {
  onPlan('free')
  mockValidateScopes.mockResolvedValue({ valid: false, allowedScopes: [], deniedScopes: ['users:read'] })
  expect(await (await create()).json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE_PERMISSIONS' })
})

it('a superadmin skips the plan, as in canPerformAction', async () => {
  onPlan('free')
  mockAuthenticate.mockResolvedValue({ success: true, type: 'session', user: { id: 'u-1', role: 'superadmin' } })
  expect((await create()).status).toBe(201)
})
