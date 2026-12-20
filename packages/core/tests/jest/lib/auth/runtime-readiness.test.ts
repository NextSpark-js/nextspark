import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import {
  getPublicAuthReadiness,
  getRuntimeAuthReadiness,
  isRuntimeEmailAvailable,
  logAuthReadinessAtStartup,
  withAuthRequestReadiness,
} from '@/core/lib/auth/runtime-readiness'

const validEmail = {
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 're_1234567890abcdefghijklmnop',
  RESEND_FROM_EMAIL: 'auth@example.com',
}
const validGoogle = {
  GOOGLE_CLIENT_ID: '123456789-abcdef.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'GOCSPX-production-secret',
}
const production = { NODE_ENV: 'production' }

const request = (path: string, init?: RequestInit) =>
  new Request(`https://example.com${path}`, init)

const okHandler = jest.fn(async () => new Response('provider-called', { status: 200 }))

const originalError = console.error

beforeEach(() => {
  console.error = jest.fn()
})

afterEach(() => {
  okHandler.mockClear()
  console.error = originalError
})

describe('sign-in link readiness', () => {
  test('it is offered with a working provider, and not without one', () => {
    expect(getPublicAuthReadiness({ authConfig: { methods: ['magic-link'] }, env: { ...production, ...validEmail } }).availableMethods).toEqual(['magic-link'])
    expect(getPublicAuthReadiness({ authConfig: { methods: ['magic-link'] }, env: production })).toMatchObject({ status: 'unavailable', availableMethods: [] })
    // the method goes; the reason stays in the diagnostics
    const missing = getRuntimeAuthReadiness({ authConfig: { methods: ['magic-link', 'google'] }, env: { ...production, ...validGoogle } })
    expect(missing.availableMethods).toEqual(['google'])
    expect(missing.diagnostics.map(({ code }) => code)).toEqual(expect.arrayContaining([expect.stringMatching(/^(EMAIL|RESEND)_/)]))
  })

  test.each([
    ['POST', '/api/auth/sign-in/magic-link'],
    ['GET', '/api/auth/magic-link/verify'],
  ])('%s %s answers 503 before the provider code without a working provider, and runs with one', async (method, path) => {
    const blocked = await withAuthRequestReadiness(request(path, { method }), okHandler, { authConfig: { methods: ['magic-link'] }, env: production })
    expect(blocked.status).toBe(503)
    expect(await blocked.json()).toEqual({ error: 'Authentication method unavailable', code: 'AUTH_METHOD_UNAVAILABLE', method: 'magic-link' })
    expect(okHandler).not.toHaveBeenCalled()

    const allowed = await withAuthRequestReadiness(request(path, { method }), okHandler, { authConfig: { methods: ['magic-link'] }, env: { ...production, ...validEmail } })
    expect(allowed.status).toBe(200)
    expect(okHandler).toHaveBeenCalledTimes(1)
  })
})

describe('runtime auth readiness adapter', () => {
  test('supplies runtime environment and resolved config to the pure evaluator', () => {
    const ready = getRuntimeAuthReadiness({
      authConfig: { methods: ['email-otp'] },
      env: { ...production, ...validEmail },
    })
    const missingAtRuntime = getRuntimeAuthReadiness({
      authConfig: { methods: ['google'] },
      env: production,
    })

    expect(ready.outcome).toBe('ready')
    expect(ready.availableMethods).toEqual(['email-otp'])
    expect(missingAtRuntime.outcome).toBe('invalid')
    expect(missingAtRuntime.deferredMethods).toEqual([])
  })

  test('an OAuth-only project ignores a bad unused email provider', () => {
    const result = getRuntimeAuthReadiness({
      authConfig: { methods: ['google'] },
      env: {
        ...production,
        ...validGoogle,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'bad-unused-key',
        RESEND_FROM_EMAIL: 'bad-unused-sender',
      },
    })

    expect(result.outcome).toBe('ready')
    expect(result.availableMethods).toEqual(['google'])
    expect(result.diagnostics).toEqual([])
  })

  test('public readiness exposes methods and status but no credential diagnostics or values', () => {
    const secret = 'GOCSPX-do-not-leak-this-value'
    const result = getPublicAuthReadiness({
      authConfig: { methods: ['email-otp', 'google'] },
      env: {
        ...production,
        ...validEmail,
        GOOGLE_CLIENT_ID: 'bad-client-id',
        GOOGLE_CLIENT_SECRET: secret,
      },
    })

    expect(result).toEqual({
      status: 'ready',
      availableMethods: ['email-otp'],
      capabilities: { invitationSignup: true, invitationPasswordSignup: false, passwordRecovery: false },
    })
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(JSON.stringify(result)).not.toContain('GOOGLE_CLIENT_ID_MALFORMED')
  })
})

describe('public auth capabilities', () => {
  test('passwordless default offers no password capability in production unless declared', () => {
    const undeclared = getPublicAuthReadiness({
      authConfig: { methods: ['email-otp', 'google'] },
      env: { ...production, ...validEmail },
    })
    const declared = getPublicAuthReadiness({
      authConfig: { methods: ['email-otp', 'google'], emailAndPassword: { enabled: true } },
      env: { ...production, ...validEmail },
    })
    const development = getPublicAuthReadiness({
      authConfig: { methods: ['email-otp', 'google'] },
      env: { NODE_ENV: 'development', ...validEmail },
    })

    expect(undeclared.availableMethods).not.toContain('email-password')
    expect(undeclared.capabilities).toEqual({ invitationSignup: true, invitationPasswordSignup: false, passwordRecovery: false })
    expect(declared.capabilities).toEqual({ invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: true })
    expect(development.capabilities).toEqual({ invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: true })
  })

  test('recovery needs email delivery while invitation registration follows only the backend switch', () => {
    const result = getPublicAuthReadiness({
      authConfig: { methods: ['email-otp', 'google'], emailAndPassword: { enabled: true } },
      env: { ...production, ...validGoogle },
    })

    expect(result.status).toBe('ready')
    expect(result.capabilities).toEqual({ invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: false })
  })

  test('a disabled password backend removes both capabilities even when the UI lists email-password', () => {
    const result = getPublicAuthReadiness({
      authConfig: { methods: ['email-password', 'email-otp'], emailAndPassword: { enabled: false } },
      env: { ...production, ...validEmail },
    })

    expect(result.capabilities).toEqual({ invitationSignup: true, invitationPasswordSignup: false, passwordRecovery: false })
  })

  test('capabilities carry no credential values', () => {
    const result = getPublicAuthReadiness({
      authConfig: { methods: ['email-otp'] },
      env: { ...production, ...validEmail },
    })

    expect(Object.keys(result).sort()).toEqual(['availableMethods', 'capabilities', 'status'])
    expect(JSON.stringify(result)).not.toContain(validEmail.RESEND_API_KEY)
    expect(JSON.stringify(result)).not.toContain(validEmail.RESEND_FROM_EMAIL)
  })
})

describe('auth request readiness wrapper', () => {
  test('invokes OTP provider handling when production email is configured', async () => {
    const response = await withAuthRequestReadiness(
      request('/api/auth/email-otp/send-verification-otp', { method: 'POST' }),
      okHandler,
      { authConfig: { methods: ['email-otp'] }, env: { ...production, ...validEmail } },
    )

    expect(await response.text()).toBe('provider-called')
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  test('allows Google in an OAuth-only project even when unused email settings are bad', async () => {
    const response = await withAuthRequestReadiness(
      request('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'google' }),
      }),
      okHandler,
      {
        authConfig: { methods: ['google'], providers: { google: { enabled: true } } },
        env: { ...production, ...validGoogle, EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'bad' },
      },
    )

    expect(response.status).toBe(200)
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  test('blocks a missing runtime provider before the provider handler and leaks no secret', async () => {
    const error = jest.fn()
    console.error = error
    const secret = 'GOCSPX-secret-that-must-not-appear'
    const response = await withAuthRequestReadiness(
      request('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'google' }),
      }),
      okHandler,
      {
        authConfig: { methods: ['google'] },
        env: {
          ...production,
          GOOGLE_CLIENT_ID: '123456789-abcdef.apps.googleusercontent.com',
          GOOGLE_CLIENT_SECRET: secret.slice(0, 4),
        },
      },
    )
    const body = await response.json()
    const serializedLog = JSON.stringify(error.mock.calls)

    expect(response.status).toBe(503)
    expect(body).toEqual({
      error: 'Authentication method unavailable',
      code: 'AUTH_METHOD_UNAVAILABLE',
      method: 'google',
    })
    expect(okHandler).not.toHaveBeenCalled()
    expect(serializedLog).toContain('GOOGLE_CLIENT_SECRET_MALFORMED')
    expect(serializedLog).not.toContain(secret.slice(0, 4))
  })

  test.each([
    ['/api/auth/sign-in/social', { provider: 'google' }, { methods: ['google'] as const, providers: { google: { enabled: false } } }],
    ['/api/auth/sign-in/email', { email: 'a@example.com', password: 'Password1!' }, { methods: ['email-password'] as const, emailAndPassword: { enabled: false } }],
  ])('blocks policy-disabled direct request %s', async (path, body, authConfig) => {
    const response = await withAuthRequestReadiness(
      request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      okHandler,
      { authConfig, env: { ...production, ...validEmail, ...validGoogle } },
    )

    expect(response.status).toBe(503)
    expect(okHandler).not.toHaveBeenCalled()
  })

  test.each([
    ['/api/auth/sign-up/email', { email: 'a@example.com', password: 'Password1!', name: 'A' }],
    ['/api/auth/sign-in/email', { email: 'a@example.com', password: 'Password1!' }],
  ])('blocks %s in production when methods has no password and none is declared', async (path, body) => {
    const blocked = await withAuthRequestReadiness(
      request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      okHandler,
      { authConfig: { methods: ['email-otp', 'google'] }, env: { ...production, ...validEmail } },
    )
    expect(blocked.status).toBe(503)
    expect(await blocked.json()).toMatchObject({ code: 'AUTH_METHOD_UNAVAILABLE', method: 'email-password' })
    expect(okHandler).not.toHaveBeenCalled()

    const development = await withAuthRequestReadiness(
      request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      okHandler,
      { authConfig: { methods: ['email-otp', 'google'] }, env: { NODE_ENV: 'development', ...validEmail } },
    )
    expect(development.status).toBe(200)
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  test.each([
    '/api/auth/sign-in/email/',
    '/api/auth/sign-up/email/',
    '/api/auth/sign-up/credentials/',
    '/api/auth/request-password-reset/',
    '/api/auth/forget-password/',
    '/api/auth/reset-password/',
    '/api/auth/change-password//',
  ])('blocks %s with a trailing slash like the path without one', async (path) => {
    const response = await withAuthRequestReadiness(
      request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
      okHandler,
      { authConfig: { methods: ['email-otp', 'google'] }, env: { ...production, ...validEmail } },
    )

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'AUTH_METHOD_UNAVAILABLE', method: 'email-password' })
    expect(okHandler).not.toHaveBeenCalled()
  })

  test('does not use UI method intent as a backend switch for a configured OTP endpoint', async () => {
    const response = await withAuthRequestReadiness(
      request('/api/auth/email-otp/send-verification-otp', { method: 'POST' }),
      okHandler,
      {
        authConfig: { methods: ['google'] },
        env: { ...production, ...validEmail },
      },
    )

    expect(response.status).toBe(200)
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  test('keeps authenticated change-email available when password login is disabled but email works', async () => {
    const response = await withAuthRequestReadiness(
      request('/api/auth/change-email', { method: 'POST' }),
      okHandler,
      {
        authConfig: { methods: ['email-otp'], emailAndPassword: { enabled: false } },
        env: { ...production, ...validEmail },
      },
    )

    expect(response.status).toBe(200)
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  test('preserves password API compatibility when UI methods do not advertise password', async () => {
    const response = await withAuthRequestReadiness(
      request('/api/auth/sign-in/email', { method: 'POST' }),
      okHandler,
      { authConfig: { methods: ['google'], emailAndPassword: { enabled: true } }, env: production },
    )

    expect(response.status).toBe(200)
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['GET', '/api/auth/get-session'],
    ['POST', '/api/auth/sign-out'],
    ['GET', '/base/api/auth/get-session'],
    ['POST', '/base/api/auth/sign-out'],
  ])('preserves %s %s when no login provider is available', async (method, path) => {
    const response = await withAuthRequestReadiness(
      request(path, { method }),
      okHandler,
      { authConfig: { methods: ['email-otp', 'google'] }, env: production },
    )

    expect(response.status).toBe(200)
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  test('serves safe public availability under a basePath without invoking Better Auth', async () => {
    const response = await withAuthRequestReadiness(
      request('/base/api/auth/readiness'),
      okHandler,
      { authConfig: { methods: ['email-otp', 'google'] }, env: { ...production, ...validGoogle } },
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      status: 'ready',
      availableMethods: ['google'],
      capabilities: { invitationSignup: true, invitationPasswordSignup: false, passwordRecovery: false },
    })
    expect(okHandler).not.toHaveBeenCalled()
  })

  test('allows development console OTP and does not log-deliver OTP in production', async () => {
    const developmentResponse = await withAuthRequestReadiness(
      request('/api/auth/email-otp/send-verification-otp', { method: 'POST' }),
      okHandler,
      { authConfig: { methods: ['email-otp'] }, env: { NODE_ENV: 'development', EMAIL_PROVIDER: 'console' } },
    )
    okHandler.mockClear()
    const productionResponse = await withAuthRequestReadiness(
      request('/api/auth/email-otp/send-verification-otp', { method: 'POST' }),
      okHandler,
      { authConfig: { methods: ['email-otp'] }, env: { NODE_ENV: 'production', EMAIL_PROVIDER: 'console' } },
    )

    expect(developmentResponse.status).toBe(200)
    expect(productionResponse.status).toBe(503)
    expect(okHandler).not.toHaveBeenCalled()
  })
})

describe('startup auth readiness log', () => {
  test('logs one safe error in production when no login method can authenticate', () => {
    const secret = 'GOCSPX-startup-secret-never-logged'
    logAuthReadinessAtStartup({
      authConfig: { methods: ['email-otp', 'google'] },
      env: {
        ...production,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 're_your_api_key_here',
        GOOGLE_CLIENT_ID: 'not-a-client-id',
        GOOGLE_CLIENT_SECRET: secret,
      },
    })

    expect(console.error).toHaveBeenCalledTimes(1)
    const logged = JSON.stringify((console.error as jest.Mock).mock.calls[0])
    expect(logged).toContain('RESEND_API_KEY_PLACEHOLDER')
    expect(logged).toContain('GOOGLE_CLIENT_ID_MALFORMED')
    expect(logged).toContain('AUTH_NO_AVAILABLE_METHOD')
    expect(logged).not.toContain(secret)
    expect(logged).not.toContain('re_your_api_key_here')
    expect(logged).not.toContain('not-a-client-id')
  })

  test('is silent when a method is ready', () => {
    logAuthReadinessAtStartup({ authConfig: { methods: ['email-otp', 'google'] }, env: { ...production, ...validEmail } })
    expect(console.error).not.toHaveBeenCalled()
  })

  test('is silent outside production', () => {
    logAuthReadinessAtStartup({ authConfig: { methods: ['google'] }, env: { NODE_ENV: 'development' } })
    expect(console.error).not.toHaveBeenCalled()
  })

  test('warns outside production about a placeholder session secret, without printing it', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const secret = 'your-secret-key-min-32-chars'
    logAuthReadinessAtStartup({
      authConfig: { methods: ['google'] },
      env: { NODE_ENV: 'development', BETTER_AUTH_SECRET: secret },
    })

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('BETTER_AUTH_SECRET_PLACEHOLDER')
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret)
    expect(console.error).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  test('warns once in production when the rate limits are counted in this process only (no Upstash)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('nextspark.rateLimitStoreWarned')]
    logAuthReadinessAtStartup({ authConfig: { methods: ['email-otp', 'google'] }, env: { ...production, ...validEmail } })
    expect(warn.mock.calls.filter(([message]) => String(message).includes('UPSTASH_REDIS_REST_URL'))).toHaveLength(1)
    warn.mockRestore()
  })

  test('never throws, even when readiness cannot be evaluated', async () => {
    const authConfig = Object.defineProperty({}, 'methods', {
      get() { throw new Error('config exploded') },
    })
    await expect(logAuthReadinessAtStartup({ authConfig, env: production })).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(JSON.stringify((console.error as jest.Mock).mock.calls[0])).not.toContain('config exploded')
  })
})

describe('runtime auth readiness with SMTP', () => {
  const smtpEmail = { EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.example.org', RESEND_FROM_EMAIL: 'auth@example.org' }

  test('a complete SMTP configuration makes email available for OTP, recovery and invitations', () => {
    const result = getPublicAuthReadiness({
      authConfig: { methods: ['email-otp', 'google'], emailAndPassword: { enabled: true } },
      env: { ...production, ...smtpEmail },
    })

    expect(result.availableMethods).toEqual(['email-otp'])
    expect(result.capabilities).toEqual({ invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: true })
    expect(isRuntimeEmailAvailable({ env: { ...production, ...smtpEmail } })).toBe(true)
  })

  test('an incomplete one reports the variables and turns email off', () => {
    const env = { ...production, ...smtpEmail, SMTP_HOST: undefined, SMTP_PORT: 'abc' }
    const result = getRuntimeAuthReadiness({ authConfig: { methods: ['email-otp'] }, env })

    expect(result.outcome).toBe('invalid')
    expect(result.diagnostics.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['SMTP_HOST_MISSING', 'SMTP_PORT_MALFORMED'])
    )
    expect(isRuntimeEmailAvailable({ env })).toBe(false)
  })

  test('the OTP route is served with SMTP configured and refused without a host', async () => {
    const options = { authConfig: { methods: ['email-otp' as const] } }
    const send = () =>
      request('/api/auth/email-otp/send-verification-otp', { method: 'POST' })
    const served = await withAuthRequestReadiness(send(), okHandler, { ...options, env: { ...production, ...smtpEmail } })
    const refused = await withAuthRequestReadiness(send(), okHandler, {
      ...options,
      env: { ...production, ...smtpEmail, SMTP_HOST: undefined },
    })

    expect(served.status).toBe(200)
    expect(refused.status).toBe(503)
  })
})
