/**
 * #644 - GET /api/user/profile says whether the account has a password and whether it can set a first one. A user who
 * signed up with an email code has no account row at all: they used to be "Email" (a password), so the password page
 * asked them for a current password they never had.
 */
import { NextRequest } from 'next/server'

const getAuthorizationSession = jest.fn()
const queryOne = jest.fn()
const passwordLoginEnabled = jest.fn()

jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/auth/authorization-session', () => ({ getAuthorizationSession: (...a: unknown[]) => getAuthorizationSession(...a) }))
jest.mock('@nextsparkjs/core/lib/auth/auth-methods', () => ({ isPasswordLoginEnabled: () => passwordLoginEnabled() }))
jest.mock('@nextsparkjs/core/lib/config', () => ({ AUTH_CONFIG: {} }))
jest.mock('@nextsparkjs/core/lib/db', () => ({
  queryOneWithRLS: async () => ({ id: 'u1', email: 'a@b.c' }),
  mutateWithRLS: jest.fn(),
  queryOne: (...a: unknown[]) => queryOne(...a),
}))
jest.mock('@nextsparkjs/core/lib/services/meta.service', () => ({ MetaService: {}, MetaValueTooLargeError: class extends Error {} }))

import { GET } from '../../../src/routes/api/user/profile/route'

const profile = async () => (await GET(new NextRequest('http://localhost/api/user/profile'), undefined as never)).json()

beforeEach(() => {
  jest.clearAllMocks()
  getAuthorizationSession.mockResolvedValue({ user: { id: 'u1' } })
  passwordLoginEnabled.mockReturnValue(true)
  queryOne.mockImplementation(async (sql: string) => (sql.includes('EXISTS') ? { hasPassword: false } : null))
})

test('an account with no password (an email code or Google sign-up) has none, and can set one where the app signs in with passwords', async () => {
  expect(await profile()).toMatchObject({ hasPassword: false, canSetPassword: true })
})

test('where the app serves no password sign-in it cannot set one', async () => {
  passwordLoginEnabled.mockReturnValue(false)
  expect(await profile()).toMatchObject({ hasPassword: false, canSetPassword: false })
})

test('an account with a password has one, and has nothing to set', async () => {
  queryOne.mockImplementation(async (sql: string) => (sql.includes('EXISTS') ? { hasPassword: true } : { providerId: 'credential' }))
  expect(await profile()).toMatchObject({ hasPassword: true, canSetPassword: false })
})

test('the password is looked up among the credential accounts that have one, not in the first account row', async () => {
  await profile()
  const sql = String(queryOne.mock.calls.find(([text]) => String(text).includes('EXISTS'))![0])
  expect(sql).toContain(`"providerId" = 'credential'`)
  expect(sql).toContain('password IS NOT NULL')
})
