import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import { NextRequest, NextResponse } from 'next/server'

const mockHandler = jest.fn()
const mockFindUserByEmail = jest.fn()
const mockCreateUser = jest.fn()
const mockQueryOne = jest.fn()
const mockMutate = jest.fn()
const mockTx = { query: jest.fn(), queryOne: jest.fn(), commit: jest.fn(), rollback: jest.fn() }
const mockAuthConfig: { methods: string[]; emailAndPassword: { enabled?: boolean }; registration?: Record<string, unknown> } = {
  methods: ['email-otp', 'google'],
  emailAndPassword: { enabled: false },
}

jest.mock('@nextsparkjs/core/lib/auth', () => ({
  auth: {
    handler: mockHandler,
    $context: Promise.resolve({ internalAdapter: { findUserByEmail: mockFindUserByEmail, createUser: mockCreateUser } }),
  },
}))
jest.mock('@nextsparkjs/core/lib/db', () => ({
  queryOneWithRLS: mockQueryOne,
  mutateWithRLS: mockMutate,
  getTransactionClient: jest.fn(async () => mockTx),
}))
jest.mock('@nextsparkjs/core/lib/config', () => ({
  get AUTH_CONFIG() { return mockAuthConfig },
  I18N_CONFIG: { defaultLocale: 'en' },
}))
jest.mock('@nextsparkjs/core/lib/api/helpers', () => ({
  readJsonObject: async (request: { json: () => Promise<unknown> }) => ({ data: await request.json() }),
  createApiResponse: jest.fn((data: object, _meta: unknown, status = 200) => NextResponse.json({ data }, { status })),
  createApiError: jest.fn((message: string, status: number, _details: unknown, code: string) =>
    NextResponse.json({ error: message, code }, { status })),
  withApiLogging: (handler: unknown) => handler,
  handleCorsPreflightRequest: jest.fn(),
  addCorsHeaders: jest.fn(async (response: NextResponse) => response),
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/auth-context', () => ({ withSignupContext: jest.fn((_value, fn: () => unknown) => fn()) }))
jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePath: (path: string) => path }))
// The real seat helpers, with checkSeatCapacity replaceable per test (a team that fills up between the two checks)
const mockCheckSeatCapacity = jest.fn()
jest.mock('@nextsparkjs/core/lib/teams/seat-capacity', () => {
  const actual = jest.requireActual('@nextsparkjs/core/lib/teams/seat-capacity') as Record<string, unknown>
  return { ...actual, checkSeatCapacity: mockCheckSeatCapacity }
})

import { POST } from '@/app/api/v1/auth/signup-with-invite/route'

const invitation = {
  id: 'inv-1',
  teamId: 'team-1',
  email: 'invitee@example.com',
  role: 'member',
  invitedBy: 'owner-1',
  status: 'pending',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
}

// The shape of Better Auth's APIError: the message, and { code, message } as its body
function refusal(code: string, message: string) {
  return Object.assign(new Error(message), { status: 'FORBIDDEN', body: { code, message } })
}

function request(body: Record<string, unknown>) {
  return new NextRequest('https://example.com/api/v1/auth/signup-with-invite', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'invitee@example.com', inviteToken: 'synthetic-token', ...body }),
  }) as unknown as NextRequest
}

describe('signup-with-invite password policy', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockQueryOne.mockResolvedValue(invitation as never)
    mockTx.query.mockResolvedValue([{ id: 'member-1' }] as never)
    mockTx.queryOne.mockResolvedValue({ '?column?': 1 } as never) // the team is active
    mockFindUserByEmail.mockResolvedValue(null as never)
    mockCreateUser.mockResolvedValue({ id: 'user-1' } as never)
    mockMutate.mockResolvedValue({ rows: [], rowCount: 1 } as never)
    mockCheckSeatCapacity.mockResolvedValue({ allowed: true, limit: -1, members: 1, reserved: 0 } as never)
  })

  test('with password login off it creates an OTP-only account and accepts the invitation', async () => {
    mockAuthConfig.emailAndPassword = { enabled: false }

    const response = await POST(request({ password: 'CorrectHorse1!', firstName: 'Ana' }))

    expect(response.status).toBe(201)
    expect(mockHandler).not.toHaveBeenCalled()
    expect(mockCreateUser).toHaveBeenCalledTimes(1)
    const created = mockCreateUser.mock.calls[0][0] as Record<string, unknown>
    expect(created).toMatchObject({ email: 'invitee@example.com', emailVerified: true, firstName: 'Ana' })
    expect(created).not.toHaveProperty('password')
    expect(mockCreateUser.mock.calls[0][1]).toEqual({ method: 'email-otp' })
    expect(mockTx.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO "team_members"'), ['team-1', 'user-1', 'member', 'owner-1'])
    expect(mockTx.commit).toHaveBeenCalled()
  })

  test('with password login off a password is not required, and an existing account is refused', async () => {
    mockAuthConfig.emailAndPassword = { enabled: false }
    mockFindUserByEmail.mockResolvedValue({ id: 'existing' } as never)

    const response = await POST(request({}))

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'USER_ALREADY_EXISTS' })
    expect(mockCreateUser).not.toHaveBeenCalled()
  })

  test('with password login on it signs up through Better Auth with the password', async () => {
    mockAuthConfig.emailAndPassword = { enabled: true }
    mockHandler.mockResolvedValue(Response.json({ user: { id: 'user-2' } }) as never)

    const missing = await POST(request({}))
    expect(missing.status).toBe(400)

    const response = await POST(request({ password: 'CorrectHorse1!' }))

    expect(response.status).toBe(201)
    expect(mockCreateUser).not.toHaveBeenCalled()
    const signUp = mockHandler.mock.calls[0][0] as Request
    expect(new URL(signUp.url).pathname).toBe('/api/auth/sign-up/email')
    expect(await signUp.json()).toMatchObject({ email: 'invitee@example.com', password: 'CorrectHorse1!' })
  })

  test("the sign-up it hands Better Auth carries the invitee's client address, so Better Auth's limiter counts that client", async () => {
    mockAuthConfig.emailAndPassword = { enabled: true }
    mockHandler.mockResolvedValue(Response.json({ user: { id: 'user-2' } }) as never)
    const incoming = request({ password: 'CorrectHorse1!' })
    incoming.headers.set('x-forwarded-for', '198.51.100.40')

    expect((await POST(incoming)).status).toBe(201)
    expect((mockHandler.mock.calls[0][0] as Request).headers.get('x-nextspark-client-ip')).toBe('198.51.100.40')
  })

  test('with password login on an existing account answers 409 before any sign-up, and nothing is written', async () => {
    mockAuthConfig.emailAndPassword = { enabled: true }
    mockFindUserByEmail.mockResolvedValue({ user: { id: 'existing' } } as never)
    // Better Auth's answer for an existing address: a stand-in user with an id that has no row
    mockHandler.mockResolvedValue(Response.json({ token: null, user: { id: 'synthetic' } }) as never)

    const response = await POST(request({ password: 'CorrectHorse1!' }))

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'USER_ALREADY_EXISTS' })
    expect(mockFindUserByEmail).toHaveBeenCalledWith('invitee@example.com')
    expect(mockHandler).not.toHaveBeenCalled()
    expect(mockMutate).not.toHaveBeenCalled()
    expect(mockTx.query).not.toHaveBeenCalled()
  })

  describe('the sign-up request URL (#315)', () => {
    const keys = ['NEXT_PUBLIC_APP_URL', 'VERCEL_ENV', 'VERCEL_URL'] as const
    const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]))
    afterEach(() => {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    })

    test.each([
      ['the variable set', { NEXT_PUBLIC_APP_URL: 'https://app.example.com', VERCEL_ENV: 'preview', VERCEL_URL: 'p.vercel.app' }, 'https://app.example.com'],
      ['a preview without it', { VERCEL_ENV: 'preview', VERCEL_URL: 'p.vercel.app' }, 'https://p.vercel.app'],
      ['production without it', { VERCEL_ENV: 'production', VERCEL_URL: 'p.vercel.app' }, 'http://localhost:5173'],
    ])('with %s the request goes to %s', async (_label, env, origin) => {
      mockAuthConfig.emailAndPassword = { enabled: true }
      mockHandler.mockResolvedValue(Response.json({ user: { id: 'user-2' } }) as never)
      for (const k of keys) delete process.env[k]
      Object.assign(process.env, env)

      const response = await POST(request({ password: 'CorrectHorse1!' }))

      expect(response.status).toBe(201)
      expect((mockHandler.mock.calls[0][0] as Request).url).toBe(`${origin}/api/auth/sign-up/email`)
    })
  })

  test('a team deleted after the invitation was read answers 404 TEAM_NOT_FOUND and removes the account it created', async () => {
    mockAuthConfig.emailAndPassword = { enabled: false }
    mockTx.queryOne.mockResolvedValue(null as never)

    const response = await POST(request({ password: 'CorrectHorse1!' }))

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: 'TEAM_NOT_FOUND' })
    expect(mockCreateUser).toHaveBeenCalledTimes(1)
    expect(mockTx.query).not.toHaveBeenCalled()
    // the seat pre-check before the account and the join after it each end in a rollback
    expect(mockTx.rollback).toHaveBeenCalledTimes(2)
    expect(mockTx.commit).not.toHaveBeenCalled()
    expect(mockMutate).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "users"'), ['user-1'], undefined, { service: true })
  })

  test('the last seat taken between the check and the join answers 403 SEAT_LIMIT_REACHED and removes the account it created', async () => {
    mockAuthConfig.emailAndPassword = { enabled: false }
    const full = { allowed: false, limit: 2, members: 2, reserved: 1 }
    mockCheckSeatCapacity
      .mockResolvedValueOnce({ allowed: true, limit: 2, members: 1, reserved: 2 } as never) // before the account
      .mockResolvedValueOnce(full as never) // under the lock, when the member row would be written

    const response = await POST(request({}))

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SEAT_LIMIT_REACHED' })
    expect(mockCreateUser).toHaveBeenCalledTimes(1)
    expect(mockTx.query).not.toHaveBeenCalled() // no member row, the invitation stays pending
    expect(mockTx.commit).not.toHaveBeenCalled()
    const [sql, params, userId, options] = mockMutate.mock.calls[0] as [string, unknown[], unknown, unknown]
    expect(sql).toContain('DELETE FROM "users" WHERE id = $1')
    // the guard of #324: never a user that belongs to or owns a team
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM "team_members"')
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM "teams" WHERE "ownerId"')
    expect([params, userId, options]).toEqual([['user-1'], undefined, { service: true }])
  })

  test('a failed removal still answers the refusal (the account stays, able to accept the invitation later)', async () => {
    mockAuthConfig.emailAndPassword = { enabled: false }
    mockCheckSeatCapacity
      .mockResolvedValueOnce({ allowed: true, limit: 2, members: 1, reserved: 2 } as never)
      .mockResolvedValueOnce({ allowed: false, limit: 2, members: 2, reserved: 1 } as never)
    mockMutate.mockRejectedValue(new Error('connection lost') as never)
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})

    const response = await POST(request({}))

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SEAT_LIMIT_REACHED' })
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Failed to remove account user-1'), expect.any(Error))
    error.mockRestore()
  })

  test('a join that succeeds removes nothing', async () => {
    mockAuthConfig.emailAndPassword = { enabled: false }
    expect((await POST(request({}))).status).toBe(201)
    expect(mockMutate).not.toHaveBeenCalled()
  })

  describe('refusals while creating the OTP-only account', () => {
    beforeEach(() => {
      mockAuthConfig.emailAndPassword = { enabled: false }
      mockAuthConfig.registration = { mode: 'domain-restricted', allowedDomains: ['corp.test'] }
    })
    afterEach(() => { delete mockAuthConfig.registration })

    test('a domain-restricted refusal from the registration hook is a 403 with its code', async () => {
      // What the user.create.before hook in lib/auth throws for a domain outside allowedDomains (a 403 APIError)
      mockCreateUser.mockRejectedValue(refusal('DOMAIN_NOT_ALLOWED', "This email's domain can't sign in here. Use your organization's email.") as never)

      const response = await POST(request({}))

      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({
        error: "This email's domain can't sign in here. Use your organization's email.",
        code: 'DOMAIN_NOT_ALLOWED',
      })
      expect(mockTx.query).not.toHaveBeenCalled()
    })

    test('an invitation-only refusal is a 403 SIGNUP_RESTRICTED', async () => {
      mockCreateUser.mockRejectedValue(refusal('SIGNUP_RESTRICTED', 'Registration requires an invitation. Contact an administrator.') as never)

      const response = await POST(request({}))

      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'SIGNUP_RESTRICTED' })
    })

    test('the same email created concurrently is a 409', async () => {
      mockCreateUser.mockRejectedValue(Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), { code: '23505' }) as never)

      const response = await POST(request({}))

      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'USER_ALREADY_EXISTS' })
    })

    test('a hook that declines the account (no user) is a 403 SIGNUP_FAILED', async () => {
      mockCreateUser.mockResolvedValue(null as never)

      const response = await POST(request({}))

      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'SIGNUP_FAILED' })
      expect(mockMutate).not.toHaveBeenCalled()
    })
  })
})
