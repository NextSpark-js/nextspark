/**
 * GET /api/v1/team-invitations: with no query string it lists the caller's pending invitations with the
 * default page and limit, and a query the schema refuses is a 400 the caller can read, not a 500. The rows come
 * from the service connection (tests/node/team-invitations-list.test.ts runs the route against a database); here:
 * the `token` is selected for a session and not for an API key, and an account with no email lists nothing.
 */
import { NextRequest } from 'next/server'

const authenticateRequest = jest.fn()
jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: (...args: unknown[]) => authenticateRequest(...args),
  createAuthFailureResponse: jest.fn(),
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
const queryWithRLS = jest.fn()
jest.mock('@nextsparkjs/core/lib/db', () => ({
  ...jest.requireActual('@nextsparkjs/core/lib/db'),
  queryWithRLS: (...args: unknown[]) => queryWithRLS(...args),
}))

import { GET } from '../../../src/routes/api/v1/team-invitations/route'

const get = (query = '') => GET(new NextRequest(`http://localhost:3000/api/v1/team-invitations${query}`), undefined as never)

describe('GET /api/v1/team-invitations', () => {
  beforeEach(() => {
    queryWithRLS.mockReset()
    authenticateRequest.mockReset().mockResolvedValue({ success: true, type: 'session', user: { id: 'user-1', email: 'me@example.com' } })
    queryWithRLS.mockResolvedValueOnce([{ id: 'inv-1', teamName: 'Team A' }]).mockResolvedValueOnce([{ count: '1' }])
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  it('lists pending invitations with the default page and limit when there is no query string', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toEqual([{ id: 'inv-1', teamName: 'Team A' }])
    expect(body.info).toMatchObject({ page: 1, limit: 20, total: 1 })
    expect(queryWithRLS.mock.calls[0][1]).toEqual(['me@example.com', 'pending', 'user-1', 20, 0])
    // the list of a verified email, bound to the caller's id (the header is checked against a database in the node test)
    expect(queryWithRLS.mock.calls[0][0]).toMatch(/me\.id = \$3 AND me\."emailVerified"/)
    // on the service connection: the invitee does not see the team or the inviter through RLS
    expect(queryWithRLS.mock.calls.map(call => call[3])).toEqual([{ service: true }, { service: true }])
  })

  it('selects the token for a session and not for an API key', async () => {
    await get()
    expect(queryWithRLS.mock.calls[0][0]).toMatch(/ti\.token,/)
    queryWithRLS.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: '0' }])
    authenticateRequest.mockResolvedValue({ success: true, type: 'api-key', user: { id: 'user-1', email: 'me@example.com' } })
    await get()
    expect(queryWithRLS.mock.calls[0][0]).not.toMatch(/token/)
  })

  it('lists nothing, without a query, for an account with no email', async () => {
    authenticateRequest.mockResolvedValue({ success: true, type: 'api-key', user: { id: 'user-1', email: '' } })
    const response = await get()
    expect(response.status).toBe(200)
    expect((await response.json()).data).toEqual([])
    expect(queryWithRLS).not.toHaveBeenCalled()
  })

  it('answers 400 VALIDATION_ERROR for a query the schema refuses', async () => {
    for (const query of ['?page=0', '?limit=abc', '?status=bogus']) {
      const response = await get(query)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
    }
    expect(queryWithRLS).not.toHaveBeenCalled()
  })
})
