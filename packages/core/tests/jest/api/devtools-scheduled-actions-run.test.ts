/**
 * POST /api/v1/devtools/scheduled-actions/run (#740): the route claims the row before it runs it, answers 409 when the
 * claim is lost, and never answers executed: true for a row it did not execute.
 */
import { NextRequest } from 'next/server'

const mockClaim = jest.fn()
const mockExecute = jest.fn()
const mockQuery = jest.fn()

jest.mock('@nextsparkjs/core/lib/scheduled-actions/processor', () => ({
  claimActionById: (...args: unknown[]) => mockClaim(...args),
  executeAction: (...args: unknown[]) => mockExecute(...args),
}))
jest.mock('@nextsparkjs/core/lib/db', () => ({ queryWithRLS: (...args: unknown[]) => mockQuery(...args) }))
jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: jest.fn().mockResolvedValue({ success: true, type: 'session' }),
  createAuthFailureResponse: jest.fn(),
}))
jest.mock('@nextsparkjs/core/lib/api/auth/devtools-auth', () => ({
  canAccessDevtoolsApi: () => true,
  createDevtoolsAccessDeniedResponse: jest.fn(),
  createDevtoolsUnauthorizedResponse: jest.fn(),
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/api/cors-response', () => ({ corsPreflight: jest.fn() }))

import { POST } from '../../../src/routes/api/v1/devtools/scheduled-actions/run/route'

const run = async () => {
  const response = await (POST as unknown as (r: NextRequest) => Promise<Response>)(
    new NextRequest('http://localhost:3000/api/v1/devtools/scheduled-actions/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actionId: 'a1' }),
    })
  )
  return { status: response.status, body: await response.json() }
}

describe('devtools scheduled-actions run route', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    mockQuery.mockResolvedValue([{ status: 'pending' }])
  })

  it('claims the row, executes the claimed row and answers executed: true', async () => {
    const claimed = { id: 'a1', status: 'running', attempts: 1 }
    mockClaim.mockResolvedValue(claimed)
    mockExecute.mockResolvedValue(true)
    const { status, body } = await run()
    expect(mockClaim).toHaveBeenCalledWith('a1')
    expect(mockExecute).toHaveBeenCalledWith(claimed)
    expect(status).toBe(200)
    expect(body.data.executed).toBe(true)
  })

  it('answers 409 and executes nothing when the claim is lost', async () => {
    mockClaim.mockResolvedValue(null)
    const { status, body } = await run()
    expect(status).toBe(409)
    expect(mockExecute).not.toHaveBeenCalled()
    expect(body.data?.executed).toBeUndefined()
  })

  it('does not answer executed: true when executeAction did not run the row', async () => {
    mockClaim.mockResolvedValue({ id: 'a1', status: 'running', attempts: 1 })
    mockExecute.mockResolvedValue(false)
    const { status, body } = await run()
    expect(status).toBe(409)
    expect(body.data?.executed).toBeUndefined()
  })

  it('still answers 404 for an unknown row and 400 for one that is not pending', async () => {
    mockQuery.mockResolvedValueOnce([])
    expect((await run()).status).toBe(404)
    mockQuery.mockResolvedValueOnce([{ status: 'completed' }])
    expect((await run()).status).toBe(400)
    expect(mockClaim).not.toHaveBeenCalled()
  })
})
