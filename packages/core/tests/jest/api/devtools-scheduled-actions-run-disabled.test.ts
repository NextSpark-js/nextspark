/**
 * The DevTools Run route under scheduledActions.enabled: false answers 409 and queries, claims and executes nothing (#742).
 */
import { NextRequest } from 'next/server'
import { queryWithRLS, mutateWithRLS } from '@/core/lib/db'
import { claimActionById, executeAction } from '@/core/lib/scheduled-actions/processor'
import { POST } from '../../../src/routes/api/v1/devtools/scheduled-actions/run/route'

jest.mock('@/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: jest.fn().mockResolvedValue({ success: true, type: 'session' }),
  createAuthFailureResponse: jest.fn(),
}))
jest.mock('@/core/lib/api/auth/devtools-auth', () => ({
  canAccessDevtoolsApi: jest.fn().mockReturnValue(true),
  createDevtoolsAccessDeniedResponse: jest.fn(),
  createDevtoolsUnauthorizedResponse: jest.fn(),
}))
jest.mock('@/core/lib/db', () => ({
  queryWithRLS: jest.fn().mockResolvedValue([]),
  mutateWithRLS: jest.fn().mockResolvedValue({ rowCount: 0, rows: [] }),
}))
jest.mock('@/core/lib/scheduled-actions/processor', () => ({ claimActionById: jest.fn(), executeAction: jest.fn() }))

const mockCfg = { enabled: false }
jest.mock('@/core/lib/config', () => ({ APP_CONFIG_MERGED: { get scheduledActions() { return mockCfg } } }))

const run = () => (POST as unknown as (r: NextRequest) => Promise<Response>)(new NextRequest('http://localhost:3000/api/v1/devtools/scheduled-actions/run', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ actionId: 'action-1' }),
}))

describe('POST /api/v1/devtools/scheduled-actions/run', () => {
  beforeEach(() => { jest.clearAllMocks(); mockCfg.enabled = false })

  it('with enabled: false answers 409 SCHEDULED_ACTIONS_DISABLED and queries, claims and executes nothing', async () => {
    const response = await run()
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('SCHEDULED_ACTIONS_DISABLED')
    expect(queryWithRLS).not.toHaveBeenCalled()
    expect(mutateWithRLS).not.toHaveBeenCalled()
    expect(claimActionById).not.toHaveBeenCalled()
    expect(executeAction).not.toHaveBeenCalled()
  })

  it('with enabled: true goes on to look the action up', async () => {
    mockCfg.enabled = true
    const response = await run()
    expect(response.status).toBe(404)
    expect(queryWithRLS).toHaveBeenCalledTimes(1)
  })
})
