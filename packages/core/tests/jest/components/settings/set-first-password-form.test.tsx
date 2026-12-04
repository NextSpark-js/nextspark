/**
 * @jest-environment jsdom
 *
 * #644 - the first password of an account that has none: no current password field, a request to the set-password
 * route, the API's error code said in the language of the interface, and the profile refetched when the user leaves.
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import SetFirstPasswordForm from '@/core/components/settings/SetFirstPasswordForm'

jest.mock('next-intl', () => ({ useTranslations: (ns: string) => (key: string) => `${ns}.${key}` }))

let response: { ok: boolean; body: unknown }
const requests: Array<{ url: string; body: unknown }> = []

beforeEach(() => {
  requests.length = 0
  response = { ok: true, body: { success: true } }
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init?.body)) })
    return { ok: response.ok, json: async () => response.body } as Response
  }) as unknown as typeof fetch
})

const view = (client = new QueryClient()) => ({ client, ...render(<QueryClientProvider client={client}><SetFirstPasswordForm /></QueryClientProvider>) })
const fill = (password: string, confirm = password) => {
  fireEvent.change(document.getElementById('newPassword')!, { target: { value: password } })
  fireEvent.change(document.getElementById('confirmPassword')!, { target: { value: confirm } })
  fireEvent.click(document.querySelector('button[type="submit"]')!)
}

test('asks for the new password and its confirmation, not for a current one', () => {
  view()
  expect(document.getElementById('currentPassword')).toBeNull()
  expect(document.getElementById('newPassword')).not.toBeNull()
  expect(document.getElementById('confirmPassword')).not.toBeNull()
})

test('a password that does not meet the rules sends nothing', async () => {
  view()
  fill('short')
  await waitFor(() => expect(screen.getByText('validation.password.min')).toBeTruthy()) // the catalog key, not validation.validation...
  expect(screen.queryByText(/validation\.validation/)).toBeNull()
  expect(requests).toHaveLength(0)
})

test('sends the password once, shows the confirmation, and refetches the profile only when the user leaves', async () => {
  const { client, unmount } = view()
  const invalidate = jest.spyOn(client, 'invalidateQueries')
  fill('Sup3rSecret')
  await waitFor(() => expect(screen.getByText('settings.password.setFirst.success.title')).toBeTruthy())
  expect(requests).toEqual([{ url: '/api/user/set-password', body: { newPassword: 'Sup3rSecret' } }])
  expect(invalidate).not.toHaveBeenCalled()
  unmount()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-profile'] })
})

test.each([
  ['PASSWORD_ALREADY_SET', 'alreadySet'],
  ['PASSWORD_LOGIN_DISABLED', 'disabled'],
  ['SOMETHING_ELSE', 'generic'],
])('the error code %s is the catalog message errors.%s', async (code, key) => {
  response = { ok: false, body: { error: 'English text of the API', code } }
  view()
  fill('Sup3rSecret')
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(`settings.password.setFirst.errors.${key}`))
})
