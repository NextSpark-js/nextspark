/**
 * @jest-environment jsdom
 *
 * #644 - the password page of an account that has none sets a first one: no current password field and no "sign out
 * other devices", a request to the set-password route, the API's error code said in the language of the interface,
 * and the profile refetched once it is set. The change form of an account with a password is unchanged.
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const router = { push: jest.fn() }
const changePassword = jest.fn()
let profile: { hasPassword: boolean; canSetPassword: boolean; isLoading: boolean }
jest.mock('next/navigation', () => ({ useRouter: () => router }))
// the validation namespace is told apart (`:`), so a key that repeats it cannot pass for the right one
jest.mock('next-intl', () => ({ useTranslations: (ns: string) => (key: string) => (ns === 'validation' ? `validation:${key}` : `${ns}.${key}`) }))
jest.mock('@nextsparkjs/core/hooks/useAuth', () => ({ useAuth: () => ({ changePassword, user: { id: 'u1' } }) }))
jest.mock('@nextsparkjs/core/hooks/useUserProfile', () => ({ useUserProfile: () => profile }))

import UpdatePasswordPage from '../../../src/routes/dashboard/settings/password/page'

let response: { ok: boolean; body: unknown }
const requests: Array<{ url: string; body: unknown }> = []

beforeEach(() => {
  requests.length = 0
  changePassword.mockReset()
  profile = { hasPassword: false, canSetPassword: true, isLoading: false }
  response = { ok: true, body: { success: true } }
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init?.body)) })
    return { ok: response.ok, json: async () => response.body } as Response
  }) as unknown as typeof fetch
})

const view = (client = new QueryClient()) => ({ client, ...render(<QueryClientProvider client={client}><UpdatePasswordPage /></QueryClientProvider>) })
const fill = (password: string, confirm = password) => {
  fireEvent.change(document.getElementById('newPassword')!, { target: { value: password } })
  fireEvent.change(document.getElementById('confirmPassword')!, { target: { value: confirm } })
  fireEvent.click(document.querySelector('button[type="submit"]')!)
}

test('asks for the new password and its confirmation, not for a current one nor to sign out other devices', () => {
  view()
  expect(screen.getByText('settings.password.setFirst.title')).toBeTruthy()
  expect(document.getElementById('currentPassword')).toBeNull()
  expect(document.getElementById('revokeOtherSessions')).toBeNull()
  expect(document.getElementById('newPassword')).not.toBeNull()
  expect(document.getElementById('confirmPassword')).not.toBeNull()
})

test('a password that does not meet the rules, or a confirmation that differs, sends nothing', async () => {
  view()
  fill('short')
  await waitFor(() => expect(screen.getByText('validation:password.min')).toBeTruthy())
  fill('Sup3rSecret', 'Sup3rSecreT')
  await waitFor(() => expect(screen.getByText('validation:password.match')).toBeTruthy())
  expect(requests).toHaveLength(0)
})

test('sends the password once, shows the confirmation and refetches the profile', async () => {
  const { client } = view()
  const invalidate = jest.spyOn(client, 'invalidateQueries')
  fill('Sup3rSecret')
  await waitFor(() => expect(screen.getByRole('heading', { name: 'settings.password.setFirst.success.title' })).toBeTruthy())
  expect(requests).toEqual([{ url: '/api/user/set-password', body: { newPassword: 'Sup3rSecret' } }])
  expect(changePassword).not.toHaveBeenCalled()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-profile'] })
})

test.each([
  ['PASSWORD_ALREADY_SET', 'alreadySet'],
  ['PASSWORD_LOGIN_DISABLED', 'disabled'],
  ['AUTHENTICATION_REQUIRED', 'signedOut'],
  ['SOMETHING_ELSE', 'generic'],
])('the error code %s is the catalog message errors.%s', async (code, key) => {
  response = { ok: false, body: { error: 'English text of the API', code } }
  view()
  fill('Sup3rSecret')
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(`settings.password.setFirst.errors.${key}`))
})

test('an account with a password keeps the change form, sent through changePassword', async () => {
  profile = { hasPassword: true, canSetPassword: false, isLoading: false }
  changePassword.mockResolvedValue({ success: true })
  view()
  expect(screen.getByText('settings.password.title')).toBeTruthy()
  fireEvent.change(document.getElementById('currentPassword')!, { target: { value: 'OldPass123' } })
  fill('NewPass123')
  await waitFor(() => expect(changePassword).toHaveBeenCalledWith('OldPass123', 'NewPass123', false))
  expect(requests).toHaveLength(0)
})

// #644: the rule messages of both forms come from the catalog, in every language that has the keys
test.each(['en', 'es'])('the catalog %s says every password rule of the first-password and change forms', lang => {
  const { password } = require(`../../../src/messages/${lang}/validation.json`)
  for (const key of ['min', 'uppercase', 'lowercase', 'number', 'match', 'different', 'currentRequired']) expect(typeof password[key]).toBe('string')
})
