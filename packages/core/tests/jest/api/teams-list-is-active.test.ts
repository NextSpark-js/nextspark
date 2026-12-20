/**
 * #602: GET /api/v1/teams says which team this session's activeTeamId cookie names (`isActive`), so a page load whose
 * cookie already names the team TeamProvider chooses does not post the switch again. The cookie counts only for the
 * session that wrote it; an API key has none.
 */
import { NextRequest } from 'next/server'

const mockAuth = jest.fn()
const mockQueryWithRLS = jest.fn()

jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: (...a: unknown[]) => mockAuth(...a),
  createAuthFailureResponse: jest.fn(),
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/db', () => ({
  ...jest.requireActual('@nextsparkjs/core/lib/db'),
  queryWithRLS: (...a: unknown[]) => mockQueryWithRLS(...a),
}))

import { GET } from '../../../src/routes/api/v1/teams/route'

const row = (id: string) => ({ id, name: id, slug: id, settings: {}, userRole: 'owner', joinedAt: 'x', memberCount: '1' })

async function list(auth: Record<string, unknown>, cookie?: string) {
  mockAuth.mockResolvedValue({ success: true, user: { id: 'u-1', role: 'user' }, ...auth })
  mockQueryWithRLS.mockResolvedValueOnce([row('team-a'), row('team-b')]).mockResolvedValueOnce([{ count: '2' }])
  const req = new NextRequest('http://localhost:3000/api/v1/teams', cookie ? { headers: { cookie: `activeTeamId=${cookie}` } } : undefined)
  const body = await (await GET(req, undefined as never)).json()
  return Object.fromEntries((body.data as { id: string; isActive: boolean }[]).map(t => [t.id, t.isActive]))
}

describe('GET /api/v1/teams isActive (#602)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('marks the team the cookie names for this session', async () => {
    expect(await list({ type: 'session', sessionId: 's-1' }, 's-1%3Ateam-b')).toEqual({ 'team-a': false, 'team-b': true })
  })

  it('a cookie another session wrote, no cookie, or an API key: no team is active', async () => {
    expect(await list({ type: 'session', sessionId: 's-2' }, 's-1%3Ateam-b')).toEqual({ 'team-a': false, 'team-b': false })
    expect(await list({ type: 'session', sessionId: 's-1' })).toEqual({ 'team-a': false, 'team-b': false })
    expect(await list({ type: 'api-key' }, 's-1%3Ateam-b')).toEqual({ 'team-a': false, 'team-b': false })
  })
})
