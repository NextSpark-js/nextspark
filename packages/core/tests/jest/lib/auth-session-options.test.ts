/**
 * lib/auth.ts wires `auth.session` from the merged app config into Better
 * Auth (#125). Loads the auth module in isolation with different AUTH_CONFIG
 * values and inspects the options handed to `betterAuth()`.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals'

const mockBetterAuth = jest.fn(() => ({
  api: { getSession: jest.fn() },
  $Infer: {},
}))

jest.mock('better-auth', () => ({
  betterAuth: (...args: unknown[]) => mockBetterAuth(...(args as [])),
}))
jest.mock('better-auth/plugins', () => ({
  emailOTP: jest.fn(() => ({ id: 'email-otp' })),
}))
jest.mock('better-auth/next-js', () => ({
  nextCookies: jest.fn(() => ({ id: 'next-cookies' })),
}))
jest.mock('pg', () => ({
  Pool: jest.fn(() => ({ query: jest.fn(), on: jest.fn() })),
}))
jest.mock('@/core/lib/db', () => ({
  queryOne: jest.fn(),
  parseSSLConfig: jest.fn(() => false),
  stripSSLParams: jest.fn((url: string) => url),
}))
jest.mock('@/core/lib/email', () => ({
  EmailFactory: { create: jest.fn(() => ({ send: jest.fn() })) },
}))

type SessionOverride = Record<string, unknown> | undefined

/**
 * Load `@/core/lib/auth` in a fresh module registry with AUTH_CONFIG.session
 * replaced (or left as the core default when `session` is undefined) and
 * return the options object passed to betterAuth().
 */
function loadBetterAuthOptions(session: SessionOverride): Record<string, any> {
  mockBetterAuth.mockClear()
  jest.isolateModules(() => {
    jest.doMock('@/core/lib/config', () => {
      const actual = jest.requireActual<Record<string, any>>('@/core/lib/config')
      const baseAuth = actual.AUTH_CONFIG ?? actual.APP_CONFIG_MERGED?.auth ?? {}
      const AUTH_CONFIG = session === undefined ? baseAuth : { ...baseAuth, session }
      return { ...actual, AUTH_CONFIG }
    })
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@/core/lib/auth')
  })
  expect(mockBetterAuth).toHaveBeenCalledTimes(1)
  return (mockBetterAuth.mock.calls[0] as unknown[])[0] as Record<string, any>
}

const DAY = 60 * 60 * 24

describe('lib/auth.ts session options (#125)', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  test('uses the core defaults when the theme does not configure auth.session', () => {
    const options = loadBetterAuthOptions(undefined)
    expect(options.session).toEqual({
      expiresIn: 7 * DAY,
      updateAge: DAY,
      cookieCache: { enabled: true, maxAge: 300 },
    })
  })

  test('keeps Better Auth’s 1-hour email verification-link lifetime with its valid expiresIn option', () => {
    const options = loadBetterAuthOptions(undefined)

    expect(options.emailVerification.expiresIn).toBe(60 * 60)
    expect(options.emailVerification).not.toHaveProperty('verifyTokenExpiresIn')
  })

  test('a password reset signs out every session of the account', () => {
    const options = loadBetterAuthOptions(undefined)
    expect(options.emailAndPassword.revokeSessionsOnPasswordReset).toBe(true)
  })

  test("Better Auth reads the client address only from the header core sets, in every mode", () => {
    for (const source of [undefined, 'xff', 'none', 'cloudflare']) {
      if (source === undefined) delete process.env.NEXTSPARK_CLIENT_IP_SOURCE
      else process.env.NEXTSPARK_CLIENT_IP_SOURCE = source
      try {
        expect(loadBetterAuthOptions(undefined).advanced.ipAddress).toEqual({ ipAddressHeaders: ['x-nextspark-client-ip'] })
      } finally {
        delete process.env.NEXTSPARK_CLIENT_IP_SOURCE
      }
    }
  })

  test('the profile input limits run on every Better Auth route', () => {
    const options = loadBetterAuthOptions(undefined)
    expect(options.plugins.map((plugin: { id: string }) => plugin.id)).toEqual(expect.arrayContaining(['profile-input', 'otp-input']))
  })

  test('a sign-up for an existing email answers with the name a new account of the same body gets', () => {
    const build = loadBetterAuthOptions(undefined).emailAndPassword.customSyntheticUser
    const now = new Date()
    const core = { email: 'a@b.c', emailVerified: false, image: null, createdAt: now, updatedAt: now }
    // the database builds name from firstName and lastName (sync_user_name), whatever name the body sent
    expect(build({ coreFields: { ...core, name: 'X' }, additionalFields: { firstName: 'X', lastName: 'Y', language: 'en' }, id: 'i' }))
      .toMatchObject({ id: 'i', name: 'X Y', firstName: 'X', lastName: 'Y', language: 'en', email: 'a@b.c' })
    // a body with only name: the user.create.before hook splits it, and an empty last name keeps its space
    expect(build({ coreFields: { ...core, name: 'Ana' }, additionalFields: {}, id: 'i' })).toMatchObject({ name: 'Ana ', firstName: 'Ana', lastName: '' })
    expect(build({ coreFields: { ...core, name: '' }, additionalFields: { lastName: 'Diaz' }, id: 'i' })).toMatchObject({ name: 'Diaz' })
  })

  test('respects expiresIn/updateAge from the theme AUTH_CONFIG', () => {
    const options = loadBetterAuthOptions({ expiresIn: 90 * DAY, updateAge: 7 * DAY })
    expect(options.session.expiresIn).toBe(90 * DAY)
    expect(options.session.updateAge).toBe(7 * DAY)
    expect(options.session.cookieCache).toEqual({ enabled: true, maxAge: 300 })
  })

  test('theme can disable the cookie cache', () => {
    const options = loadBetterAuthOptions({ cookieCache: { enabled: false } })
    expect(options.session.cookieCache.enabled).toBe(false)
    expect(options.session.expiresIn).toBe(7 * DAY)
  })

  test('invalid theme values never reach Better Auth (sanitized to defaults)', () => {
    const options = loadBetterAuthOptions({ expiresIn: -1, updateAge: 0 })
    expect(options.session.expiresIn).toBe(7 * DAY)
    expect(options.session.updateAge).toBe(DAY)
  })
})
