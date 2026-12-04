/**
 * The auth route charges only the routes that need brute-force protection, per client address
 * and, for the ones that ask for or try a code or a password, per email too (#364).
 * The counters are a fake of checkDistributedRateLimit with the default numbers of the tiers
 * (auth 60, authIdentifier 5 per email and address, authAccount 20 per email, per 15 minutes).
 * Better Auth's answer is a 401 (a wrong password or code) unless a test sets `betterAuthStatus`.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { NextRequest } from 'next/server'

const LIMITS: Record<string, number> = { auth: 60, authIdentifier: 5, authAccount: 20 }
const counts = new Map<string, number>()
let betterAuthStatus = 401
const mockPost = jest.fn(async (req: Request) => new Response(await req.text(), { status: betterAuthStatus }))
const mockGet = jest.fn(async (_req: Request) => new Response(null, { status: 200 }))

jest.mock('@nextsparkjs/core/lib/auth', () => ({ auth: {} }))
jest.mock('better-auth/next-js', () => ({ toNextJsHandler: () => ({ GET: mockGet, POST: mockPost }) }))
jest.mock('@nextsparkjs/core/lib/config', () => ({
  AUTH_CONFIG: { registration: { mode: 'open' } },
  TEAMS_CONFIG: { mode: 'multi-tenant' },
}))
jest.mock('@nextsparkjs/core/lib/teams/helpers', () => ({ isPublicSignupRestricted: () => false }))
jest.mock('@nextsparkjs/core/lib/services', () => ({ TeamService: { isBootstrapDone: async () => false } }))
jest.mock('@nextsparkjs/core/lib/api/helpers', () => ({
  handleCorsPreflightRequest: jest.fn(),
  addCorsHeaders: async (response: Response) => response,
  wrapAuthHandlerWithCors: async (handler: () => Promise<Response>) => handler(),
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({
  checkDistributedRateLimit: async (id: string, tier: string) => {
    const key = `${tier}:${id}`
    const n = (counts.get(key) ?? 0) + 1
    counts.set(key, n)
    return { allowed: n <= LIMITS[tier], limit: LIMITS[tier], remaining: Math.max(0, LIMITS[tier] - n), resetTime: Date.now() + 120_000 }
  },
  resetDistributedRateLimit: async (id: string, tier: string) => {
    counts.delete(`${tier}:${id}`)
  },
}))
jest.mock('@nextsparkjs/core/lib/auth-context', () => ({ withSignupContext: (_v: unknown, fn: () => unknown) => fn() }))
jest.mock('@nextsparkjs/core/lib/auth/security-notifications', () => ({ dispatchSecurityNotificationsForRequest: async () => undefined }))
jest.mock('@nextsparkjs/core/lib/auth/verify-email-link', () => ({ verifyEmailPageUrl: () => null }))
jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePathRequest: (request: Request) => request }))
jest.mock('@nextsparkjs/core/lib/auth/runtime-readiness', () => ({ getAuthReadinessResponse: async () => null }))

import { GET, POST } from '@/app/api/auth/[...all]/route'

// jest's NextRequest has no working clone(): give each clone its own copy of the body, as a real one has
function makeRequest(path: string, text: string, ip: string, type = 'application/json'): NextRequest {
  const req = new NextRequest(`https://example.com${path}`, {
    method: 'POST',
    headers: { 'content-type': type, 'x-forwarded-for': ip },
    body: text,
  }) as NextRequest & { clone: () => NextRequest }
  req.clone = () => makeRequest(path, text, ip, type)
  // this jest environment's request has no formData(); a real one parses the form the same way
  if (type.includes('urlencoded')) (req as unknown as { formData: () => Promise<URLSearchParams> }).formData = async () => new URLSearchParams(text)
  return req
}
const post = (path: string, body: unknown, ip = '203.0.113.7') => POST(makeRequest(path, JSON.stringify(body), ip))

beforeEach(() => {
  counts.clear()
  mockPost.mockClear()
  betterAuthStatus = 401
})
const passed = (res: Response) => res.status !== 429

describe('auth route rate limit (#364)', () => {
  test('sign-out does not consume the auth tier', async () => {
    betterAuthStatus = 200
    for (let i = 0; i < 100; i++) expect((await post('/api/auth/sign-out', {})).status).toBe(200)
    expect(counts.size).toBe(0)
  })

  test('a route that is not listed is not charged', async () => {
    betterAuthStatus = 200
    for (let i = 0; i < 100; i++) expect((await post('/api/auth/some-new-route', { email: 'a@x.com' })).status).toBe(200)
    expect(counts.size).toBe(0)
  })

  test('two emails behind one address can both sign in within the window', async () => {
    betterAuthStatus = 200
    for (const email of ['ana@example.com', 'luis@example.com']) {
      expect((await post('/api/auth/email-otp/send-verification-otp', { email, type: 'sign-in' })).status).toBe(200)
      expect((await post('/api/auth/sign-in/email-otp', { email, otp: '123456' })).status).toBe(200)
    }
  })

  test('repeated code verification for one email ends in 429, however the email is written', async () => {
    const variants = ['ana@example.com', ' Ana@Example.com ', 'ANA@EXAMPLE.COM', 'ana@example.com', 'Ana@example.com']
    for (const email of variants) expect(passed(await post('/api/auth/sign-in/email-otp', { email, otp: '000000' }))).toBe(true)
    const blocked = await post('/api/auth/sign-in/email-otp', { email: 'ana@example.com', otp: '111111' })
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect((await blocked.json()).code).toBe('RATE_LIMIT_EXCEEDED')
    // another email from the same address, and asking for a new code for the same email, are not blocked
    expect(passed(await post('/api/auth/sign-in/email-otp', { email: 'luis@example.com', otp: '000000' }))).toBe(true)
    expect(passed(await post('/api/auth/email-otp/send-verification-otp', { email: 'ana@example.com', type: 'sign-in' }))).toBe(true)
  })

  test('demo mode: one shared account signs in a sixth time, and the address budget still holds', async () => {
    process.env.NEXTSPARK_DEMO_MODE = 'true'
    try {
      for (let i = 0; i < 6; i++) expect(passed(await post('/api/auth/sign-in/email', { email: 'sample@example.com', password: 'x' }, '198.51.100.1'))).toBe(true)
      for (let i = 0; i < 60; i++) await post('/api/auth/sign-in/email', { email: 'sample@example.com', password: 'x' }, '203.0.113.99')
      expect((await post('/api/auth/sign-in/email', { email: 'sample@example.com', password: 'x' }, '203.0.113.99')).status).toBe(429)
    } finally {
      delete process.env.NEXTSPARK_DEMO_MODE
    }
  })

  test('without demo mode the sixth failed sign-in of one email from one address is refused, and another address still gets its own five', async () => {
    for (let i = 0; i < 5; i++) expect(passed(await post('/api/auth/sign-in/email', { email: 'sample@example.com', password: 'x' }, '198.51.100.1'))).toBe(true)
    expect((await post('/api/auth/sign-in/email', { email: 'sample@example.com', password: 'x' }, '198.51.100.1')).status).toBe(429)
    expect(passed(await post('/api/auth/sign-in/email', { email: 'sample@example.com', password: 'x' }, '198.51.100.2'))).toBe(true)
  })

  test('an email takes at most 20 failed sign-ins from all addresses together, and a client over its own five does not use that ceiling up', async () => {
    const email = 'sample@example.com'
    // one address keeps trying: only its first five reach the email's ceiling
    for (let i = 0; i < 30; i++) await post('/api/auth/sign-in/email', { email, password: 'x' }, '203.0.113.50')
    // fifteen more from three other addresses still pass, the next one does not, from a fresh address either
    for (let a = 1; a <= 3; a++) for (let i = 0; i < 5; i++) expect(passed(await post('/api/auth/sign-in/email', { email, password: 'x' }, `198.51.100.${a}`))).toBe(true)
    expect((await post('/api/auth/sign-in/email', { email, password: 'x' }, '198.51.100.200')).status).toBe(429)
  })

  test('a successful sign-in is not counted: it clears what the email used, here and across addresses', async () => {
    const email = 'ana@example.com'
    for (let i = 0; i < 4; i++) await post('/api/auth/sign-in/email', { email, password: 'x' })
    betterAuthStatus = 200
    for (let i = 0; i < 10; i++) expect((await post('/api/auth/sign-in/email', { email, password: 'right' })).status).toBe(200)
    betterAuthStatus = 401
    for (let i = 0; i < 5; i++) expect(passed(await post('/api/auth/sign-in/email', { email, password: 'x' }))).toBe(true)
    expect((await post('/api/auth/sign-in/email', { email, password: 'x' })).status).toBe(429)
  })

  test('asking for codes is counted even when it succeeds', async () => {
    betterAuthStatus = 200
    for (let i = 0; i < 5; i++) expect((await post('/api/auth/email-otp/send-verification-otp', { email: 'ana@example.com', type: 'sign-in' })).status).toBe(200)
    expect((await post('/api/auth/email-otp/send-verification-otp', { email: 'ana@example.com', type: 'sign-in' })).status).toBe(429)
  })

  test('password sign-in is limited per email, and the address budget is shared by all emails', async () => {
    for (let i = 0; i < 5; i++) await post('/api/auth/sign-in/email', { email: 'ana@example.com', password: 'x' })
    expect((await post('/api/auth/sign-in/email', { email: 'ana@example.com', password: 'x' })).status).toBe(429)
    for (let i = 0; i < 60; i++) await post('/api/auth/sign-up/email', { email: `u${i}@example.com` })
    expect((await post('/api/auth/sign-up/email', { email: 'late@example.com' })).status).toBe(429)
    expect(passed(await post('/api/auth/sign-up/email', { email: 'late@example.com' }, '198.51.100.9'))).toBe(true)
  })

  test('the email is read from a clone: Better Auth still gets the body, and no key holds the email', async () => {
    const res = await post('/api/auth/sign-in/email', { email: 'Ana@Example.com', password: 'pw' })
    expect(JSON.parse(await res.text())).toEqual({ email: 'Ana@Example.com', password: 'pw' })
    expect([...counts.keys()].some((key) => /ana@|example\.com/i.test(key))).toBe(false)
  })

  test('a form-encoded sign-in is counted per email too', async () => {
    const form = (email: string) => POST(makeRequest('/api/auth/sign-in/email', `email=${encodeURIComponent(email)}&password=x`, '203.0.113.7', 'application/x-www-form-urlencoded'))
    for (let i = 0; i < 5; i++) expect(passed(await form(i % 2 ? 'ANA@example.com' : 'ana@example.com'))).toBe(true)
    expect((await form('ana@example.com')).status).toBe(429)
    expect(passed(await form('luis@example.com'))).toBe(true)
  })

  test('a mixed content type is read as better-call reads it (form wins over a later json), and the last repeated field counts', async () => {
    const mixed = (email: string) => POST(makeRequest('/api/auth/sign-in/email', `email=${email}&email=${email}`, '203.0.113.7', 'application/x-www-form-urlencoded; application/json'))
    for (let i = 0; i < 5; i++) expect(passed(await mixed('ana@example.com'))).toBe(true)
    expect((await mixed('ana@example.com')).status).toBe(429)
    expect([...counts.keys()].filter((k) => k.includes(':unknown')).length).toBe(0)
  })

  test('a body with no readable email shares one fixed budget instead of passing', async () => {
    for (let i = 0; i < 5; i++) expect(passed(await post('/api/auth/sign-in/email-otp', { otp: '1' }))).toBe(true)
    expect((await post('/api/auth/sign-in/email-otp', { otp: '1' })).status).toBe(429)
    const garbage = () => POST(makeRequest('/api/auth/sign-in/email', '{not json', '198.51.100.5'))
    for (let i = 0; i < 5; i++) expect(passed(await garbage())).toBe(true)
    expect((await garbage()).status).toBe(429)
  })

  test('asking for a sign-in link draws from the same per-email budget as asking for a code', async () => {
    const email = 'ana@example.com'
    for (let i = 0; i < 3; i++) expect(passed(await post('/api/auth/email-otp/send-verification-otp', { email, type: 'sign-in' }))).toBe(true)
    for (let i = 0; i < 2; i++) expect(passed(await post('/api/auth/sign-in/magic-link', { email }))).toBe(true)
    expect((await post('/api/auth/sign-in/magic-link', { email })).status).toBe(429)
  })

  test('resending the verification email is charged per email', async () => {
    for (let i = 0; i < 5; i++) expect(passed(await post('/api/auth/send-verification-email', { email: 'ana@example.com' }))).toBe(true)
    expect((await post('/api/auth/send-verification-email', { email: 'ana@example.com' })).status).toBe(429)
  })
})

describe("Better Auth's own limiter keys by the address core resolves", () => {
  const sentToBetterAuth = () => (mockPost.mock.calls.at(-1) as [Request])[0].headers.get('x-nextspark-client-ip')

  test('behind two proxies (xff, 2 trusted hops), each client gets its own address, whatever it sends in the header', async () => {
    process.env.NEXTSPARK_CLIENT_IP_SOURCE = 'xff'
    process.env.NEXTSPARK_TRUSTED_PROXY_HOPS = '2'
    try {
      await post('/api/auth/sign-in/email', { email: 'ana@example.com', password: 'x' }, '198.51.100.10, 10.0.0.1')
      expect(sentToBetterAuth()).toBe('198.51.100.10')
      await post('/api/auth/sign-in/email', { email: 'ana@example.com', password: 'x' }, '198.51.100.20, 10.0.0.1')
      expect(sentToBetterAuth()).toBe('198.51.100.20')
      const forged = makeRequest('/api/auth/sign-in/email', JSON.stringify({ email: 'ana@example.com', password: 'x' }), '198.51.100.30, 10.0.0.1')
      forged.headers.set('x-nextspark-client-ip', '203.0.113.250')
      await POST(forged)
      expect(sentToBetterAuth()).toBe('198.51.100.30')
    } finally {
      delete process.env.NEXTSPARK_CLIENT_IP_SOURCE
      delete process.env.NEXTSPARK_TRUSTED_PROXY_HOPS
    }
  })

  test('a route that is not charged gets the header too', async () => {
    betterAuthStatus = 200
    await post('/api/auth/sign-out', {}, '203.0.113.8')
    expect(sentToBetterAuth()).toBe('203.0.113.8')
  })
})

test('a GET (session read, OAuth callback, sign-in link) reaches Better Auth with the resolved address, never the one the client sends', async () => {
  process.env.NEXTSPARK_CLIENT_IP_SOURCE = 'xff'
  process.env.NEXTSPARK_TRUSTED_PROXY_HOPS = '2'
  try {
    const req = new NextRequest('https://example.com/api/auth/get-session', {
      headers: { 'x-forwarded-for': '198.51.100.40, 10.0.0.1', 'x-nextspark-client-ip': '203.0.113.250' },
    })
    await GET(req, { params: Promise.resolve({ all: ['get-session'] }) })
    expect((mockGet.mock.calls.at(-1) as [Request])[0].headers.get('x-nextspark-client-ip')).toBe('198.51.100.40')
  } finally {
    delete process.env.NEXTSPARK_CLIENT_IP_SOURCE
    delete process.env.NEXTSPARK_TRUSTED_PROXY_HOPS
  }
})
