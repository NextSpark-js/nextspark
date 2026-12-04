/**
 * #644 - POST /api/user/set-password sets the first password of the signed-in user whose account has none, through
 * Better Auth's server-only `setPassword`: nothing for a signed-out caller, nothing in an app with no password
 * sign-in, the rules of a new password, and the API's code when the account already has one.
 */
import { NextRequest } from 'next/server'

const getAuthorizationSession = jest.fn()
const setPassword = jest.fn()
const passwordLoginEnabled = jest.fn()

jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/auth/authorization-session', () => ({ getAuthorizationSession: (...a: unknown[]) => getAuthorizationSession(...a) }))
jest.mock('@nextsparkjs/core/lib/auth', () => ({ auth: { api: { setPassword: (...a: unknown[]) => setPassword(...a) } } }))
jest.mock('@nextsparkjs/core/lib/auth/auth-methods', () => ({ isPasswordLoginEnabled: () => passwordLoginEnabled() }))
jest.mock('@nextsparkjs/core/lib/config', () => ({ AUTH_CONFIG: {} }))

import { POST } from '../../../src/routes/api/user/set-password/route'

const call = (body: unknown = { newPassword: 'Sup3rSecret' }) =>
  POST(new NextRequest('http://localhost/api/user/set-password', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: 'c=1' }, body: JSON.stringify(body),
  }), undefined as never)

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  getAuthorizationSession.mockResolvedValue({ user: { id: 'u1' } })
  passwordLoginEnabled.mockReturnValue(true)
  setPassword.mockResolvedValue({ status: true })
})

test('sets the password with the caller\'s own headers (Better Auth reads the session from them)', async () => {
  const response = await call()
  expect(response.status).toBe(200)
  expect(setPassword).toHaveBeenCalledTimes(1)
  expect(setPassword.mock.calls[0][0].body).toEqual({ newPassword: 'Sup3rSecret' })
  expect(setPassword.mock.calls[0][0].headers.get('cookie')).toBe('c=1')
})

test('a signed-out caller gets 401 and nothing is set', async () => {
  getAuthorizationSession.mockResolvedValue(null)
  expect((await call()).status).toBe(401)
  expect(setPassword).not.toHaveBeenCalled()
})

test('an app with no password sign-in gets 403 PASSWORD_LOGIN_DISABLED and nothing is set', async () => {
  passwordLoginEnabled.mockReturnValue(false)
  const response = await call()
  expect(response.status).toBe(403)
  expect((await response.json()).code).toBe('PASSWORD_LOGIN_DISABLED')
  expect(setPassword).not.toHaveBeenCalled()
})

test.each([
  [{ newPassword: 'short' }],
  [{ newPassword: 'alllowercase1' }],
  [{ newPassword: 'NoDigitsHere' }],
  [{}],
  [{ newPassword: 12345678 }],
])('%j is refused with 400 and nothing is set', async body => {
  const response = await call(body)
  expect(response.status).toBe(400)
  expect((await response.json()).code).toBe('VALIDATION_ERROR')
  expect(setPassword).not.toHaveBeenCalled()
})

test('an account that has a password gets 409 PASSWORD_ALREADY_SET', async () => {
  setPassword.mockRejectedValue(Object.assign(new Error('Password already set'), { body: { code: 'PASSWORD_ALREADY_SET' } }))
  const response = await call()
  expect(response.status).toBe(409)
  expect((await response.json()).code).toBe('PASSWORD_ALREADY_SET')
})

test('any other failure is a 500, with no detail', async () => {
  setPassword.mockRejectedValue(new Error('db down'))
  const response = await call()
  expect(response.status).toBe(500)
  expect(JSON.stringify(await response.json())).not.toContain('db down')
})
