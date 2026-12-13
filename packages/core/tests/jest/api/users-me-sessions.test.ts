/**
 * /api/v1/users/me/sessions (#711): the Security page lists the caller's signed-in sessions and signs out one or all
 * the others. No session, 401; an API key, refused; another user's session id, 404 and nothing revoked; the current
 * session is flagged and cannot be revoked here; and a session `token` (the value of the cookie) is in no response.
 *
 * The `session` table is a small in-memory one behind the db mock; Better Auth's revoke calls delete from it by token.
 */
import { NextResponse, NextRequest } from 'next/server'

type Row = { id: string; token: string; userId: string; ipAddress: string | null; userAgent: string | null; createdAt: Date; expiresAt: Date }

const mockTiers = new Map<unknown, string>()
let mockRows: Row[] = []
const mockAuthenticateRequest = jest.fn()
const mockRevokeSession = jest.fn()
const mockRevokeOtherSessions = jest.fn()

jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({
  withRateLimitTier: (handler: (...args: unknown[]) => unknown, tier: string) => {
    const tagged = (...args: unknown[]) => handler(...args)
    mockTiers.set(tagged, tier)
    return tagged
  },
}))
jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
  createAuthFailureResponse: (result: { error?: { code: string; status: number; message: string } }) => {
    const failure = result.error ?? { code: 'AUTHENTICATION_FAILED', status: 401, message: 'Authentication required' }
    return NextResponse.json({ success: false, error: failure.message, code: failure.code }, { status: failure.status })
  },
}))
jest.mock('@nextsparkjs/core/lib/api/helpers', () => ({
  createApiResponse: (data: unknown, _meta?: unknown, status = 200) => NextResponse.json({ success: true, data }, { status }),
  createApiError: (error: string, status: number, _details: unknown, code: string) => NextResponse.json({ success: false, error, code }, { status }),
  withApiLogging: (handler: unknown) => handler,
  handleCorsPreflightRequest: jest.fn(),
  addCorsHeaders: (response: unknown) => response,
}))
jest.mock('@nextsparkjs/core/lib/config', () => ({ AUTH_CONFIG: { session: { cookieCache: { enabled: true, maxAge: 300 } } } }))
jest.mock('@nextsparkjs/core/lib/auth', () => ({
  auth: { api: { revokeSession: (...args: unknown[]) => mockRevokeSession(...args), revokeOtherSessions: (...args: unknown[]) => mockRevokeOtherSessions(...args) } },
}))
jest.mock('@nextsparkjs/core/lib/db', () => ({
  // the list: the user's unexpired sessions, newest first (it filters "userId" by hand, as the policy lets an admin read all)
  queryWithRLS: async (sql: string, [userId]: [string]) => {
    expect(sql).toContain('"userId" = $1')
    expect(sql).toContain('"expiresAt" > now()')
    expect(sql).not.toMatch(/SELECT[^;]*\btoken\b/)
    return mockRows.filter(row => row.userId === userId && row.expiresAt > new Date()).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(({ id, ipAddress, userAgent, createdAt }) => ({ id, ipAddress, userAgent, createdAt }))
  },
  // the token lookup: by id AND by the caller, and only while the session has not expired
  queryOneWithRLS: async (sql: string, [id, userId]: [string, string]) => {
    expect(sql).toContain('id = $1')
    expect(sql).toContain('"userId" = $2')
    expect(sql).toContain('"expiresAt" > now()')
    const row = mockRows.find(r => r.id === id && r.userId === userId && r.expiresAt > new Date())
    return row ? { token: row.token } : null
  },
}))

import * as collection from '../../../src/routes/api/v1/users/me/sessions/route'
import * as item from '../../../src/routes/api/v1/users/me/sessions/[id]/route'
import { parseUserAgent } from '../../../src/lib/auth/user-sessions'

const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1'
const FIREFOX_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0'
const TOKEN = (id: string) => `secret-token-of-${id}`

const seed = () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, 0) - minutes * 60_000)
  const future = new Date(Date.UTC(2030, 0, 1))
  mockRows = [
    { id: 's-current', token: TOKEN('s-current'), userId: 'alice', ipAddress: '203.0.113.5', userAgent: CHROME_MAC, createdAt: at(5), expiresAt: future },
    { id: 's-phone', token: TOKEN('s-phone'), userId: 'alice', ipAddress: '198.51.100.7', userAgent: SAFARI_IPHONE, createdAt: at(60), expiresAt: future },
    { id: 's-laptop', token: TOKEN('s-laptop'), userId: 'alice', ipAddress: null, userAgent: FIREFOX_WIN, createdAt: at(600), expiresAt: future },
    { id: 's-expired', token: TOKEN('s-expired'), userId: 'alice', ipAddress: null, userAgent: FIREFOX_WIN, createdAt: at(9000), expiresAt: new Date(Date.UTC(2020, 0, 1)) },
    { id: 's-bob', token: TOKEN('s-bob'), userId: 'bob', ipAddress: '192.0.2.9', userAgent: CHROME_MAC, createdAt: at(1), expiresAt: future },
  ]
}

const session = (userId = 'alice', sessionId = 's-current') => ({ success: true, type: 'session', user: { id: userId, email: `${userId}@example.test`, role: 'member' }, sessionId })
const req = (method: string, path = '/api/v1/users/me/sessions') => new NextRequest(`http://localhost${path}`, { method })
const params = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  jest.clearAllMocks()
  seed()
  mockAuthenticateRequest.mockResolvedValue(session())
  mockRevokeSession.mockImplementation(async ({ body }: { body: { token: string } }) => {
    mockRows = mockRows.filter(row => row.token !== body.token)
    return { status: true }
  })
  mockRevokeOtherSessions.mockImplementation(async () => {
    mockRows = mockRows.filter(row => row.id === 's-current' || row.userId !== 'alice')
    return { status: true }
  })
})

describe('GET /api/v1/users/me/sessions', () => {
  it('answers 401 without a session', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: false, type: 'none', user: null })
    const response = await collection.GET(req('GET'))
    expect(response.status).toBe(401)
  })

  it('refuses an API key, even a valid one', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: true, type: 'api-key', user: { id: 'alice', email: 'a@example.test', role: 'member' }, keyId: 'k1' })
    const response = await collection.GET(req('GET'))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SESSION_REQUIRED' })
  })

  it('lists only the caller\'s sessions, newest first, with the current one flagged and a device label', async () => {
    const response = await collection.GET(req('GET'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.data.sessions.map((s: { id: string }) => s.id)).toEqual(['s-current', 's-phone', 's-laptop'])
    expect(body.data.sessions.map((s: { current: boolean }) => s.current)).toEqual([true, false, false])
    expect(body.data.sessions[0]).toEqual({ id: 's-current', browser: 'Chrome', os: 'macOS', ipAddress: '203.0.113.5', createdAt: '2026-01-01T11:55:00.000Z', current: true })
    expect(body.data.sessions[1]).toMatchObject({ browser: 'Safari', os: 'iOS' })
    expect(body.data.sessions[2]).toMatchObject({ browser: 'Firefox', os: 'Windows', ipAddress: null })
    // read from config: the 5 minutes of the cookie cache
    expect(body.data.cookieCacheMinutes).toBe(5)
  })

  it('never sends a session token', async () => {
    const text = JSON.stringify(await (await collection.GET(req('GET'))).json())
    expect(text).not.toMatch(/secret-token/)
    expect(text).not.toMatch(/"token"/)
  })

  it('is in the read tier', () => {
    expect(mockTiers.get(collection.GET)).toBe('read')
  })
})

describe('DELETE /api/v1/users/me/sessions/:id', () => {
  it('answers 401 without a session and revokes nothing', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: false, type: 'none', user: null })
    const response = await item.DELETE(req('DELETE'), params('s-phone'))
    expect(response.status).toBe(401)
    expect(mockRevokeSession).not.toHaveBeenCalled()
  })

  it('refuses an API key', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: true, type: 'api-key', user: { id: 'alice', email: 'a@example.test', role: 'member' } })
    expect((await item.DELETE(req('DELETE'), params('s-phone'))).status).toBe(403)
    expect(mockRevokeSession).not.toHaveBeenCalled()
  })

  it('another user\'s session id is a 404 and nothing is revoked', async () => {
    const response = await item.DELETE(req('DELETE'), params('s-bob'))
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: 'SESSION_NOT_FOUND' })
    expect(mockRevokeSession).not.toHaveBeenCalled()
    expect(mockRows.some(row => row.id === 's-bob')).toBe(true)
  })

  it('a session that has expired is not found either', async () => {
    expect((await item.DELETE(req('DELETE'), params('s-expired'))).status).toBe(404)
    expect(mockRevokeSession).not.toHaveBeenCalled()
  })

  it('does not say it signed the session out when Better Auth did not', async () => {
    mockRevokeSession.mockResolvedValue({ status: false })
    const response = await item.DELETE(req('DELETE'), params('s-phone'))
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ code: 'SESSION_REVOKE_FAILED' })
  })

  it('an id that does not exist is the same 404', async () => {
    expect((await item.DELETE(req('DELETE'), params('nope'))).status).toBe(404)
  })

  it('the current session is refused: signing out of it is the sign-out button', async () => {
    const response = await item.DELETE(req('DELETE'), params('s-current'))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'CURRENT_SESSION' })
    expect(mockRevokeSession).not.toHaveBeenCalled()
  })

  it('revokes one of the caller\'s other sessions by its token, found by id, and leaves the rest', async () => {
    const response = await item.DELETE(req('DELETE'), params('s-phone'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.data).toMatchObject({ revoked: true, id: 's-phone' })
    expect(mockRevokeSession).toHaveBeenCalledTimes(1)
    expect(mockRevokeSession.mock.calls[0][0].body).toEqual({ token: TOKEN('s-phone') })
    expect(mockRows.map(row => row.id).sort()).toEqual(['s-bob', 's-current', 's-expired', 's-laptop'])
    expect(JSON.stringify(body)).not.toMatch(/secret-token/)
  })

  it('is in the write tier', () => {
    expect(mockTiers.get(item.DELETE)).toBe('write')
  })
})

describe('DELETE /api/v1/users/me/sessions', () => {
  it('answers 401 without a session and revokes nothing', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: false, type: 'none', user: null })
    expect((await collection.DELETE(req('DELETE'))).status).toBe(401)
    expect(mockRevokeOtherSessions).not.toHaveBeenCalled()
  })

  it('refuses an API key', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: true, type: 'api-key', user: { id: 'alice', email: 'a@example.test', role: 'member' } })
    expect((await collection.DELETE(req('DELETE'))).status).toBe(403)
    expect(mockRevokeOtherSessions).not.toHaveBeenCalled()
  })

  it('signs out the other sessions of the caller and keeps the current one and other users\' sessions', async () => {
    const response = await collection.DELETE(req('DELETE'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.data).toMatchObject({ revoked: 2, cookieCacheMinutes: 5 })
    expect(mockRevokeOtherSessions).toHaveBeenCalledTimes(1)
    expect(mockRows.map(row => row.id).sort()).toEqual(['s-bob', 's-current'])
  })

  it('is in the write tier', () => {
    expect(mockTiers.get(collection.DELETE)).toBe('write')
  })
})

describe('parseUserAgent', () => {
  it.each([
    [CHROME_MAC, 'Chrome', 'macOS'],
    [SAFARI_IPHONE, 'Safari', 'iOS'],
    [FIREFOX_WIN, 'Firefox', 'Windows'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0', 'Edge', 'Windows'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36', 'Chrome', 'Android'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0', 'Firefox', 'Linux'],
    ['curl/8.4.0', null, null],
    [null, null, null],
  ])('%s', (userAgent, browser, os) => {
    expect(parseUserAgent(userAgent)).toEqual({ browser, os })
  })
})
