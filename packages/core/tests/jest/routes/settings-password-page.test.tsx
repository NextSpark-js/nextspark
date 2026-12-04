/**
 * /dashboard/settings/password: the page never redirects to /login itself (AuthenticatedDashboardLayout does,
 * and useAuth reports user: null while the session loads); a user without a password goes to the profile
 * from an effect, never while rendering (router.push in render reads `location` during prerender).
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const push = jest.fn()
const useAuth = jest.fn()
const useUserProfile = jest.fn()

const router = { push } // one stable object, like next's router
jest.mock('next/navigation', () => ({ useRouter: () => router }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@nextsparkjs/core/hooks/useAuth', () => ({ useAuth: () => useAuth() }))
jest.mock('@nextsparkjs/core/hooks/useUserProfile', () => ({ useUserProfile: () => useUserProfile() }))

import UpdatePasswordPage from '../../../src/routes/dashboard/settings/password/page'

const user = { id: 'u1', email: 'a@b.c' }

beforeEach(() => {
  push.mockClear()
  useAuth.mockReturnValue({ changePassword: jest.fn(), user })
  useUserProfile.mockReturnValue({ hasPassword: true, isLoading: false })
})

test('session loading: spinner, no redirect', () => {
  useAuth.mockReturnValue({ changePassword: jest.fn(), user: null })
  useUserProfile.mockReturnValue({ hasPassword: false, isLoading: true })
  const { container } = render(<UpdatePasswordPage />)
  expect(container.querySelector('.animate-spin')).not.toBeNull()
  expect(push).not.toHaveBeenCalled()
})

test('no session: renders nothing and does not redirect (the layout sends to /login)', () => {
  useAuth.mockReturnValue({ changePassword: jest.fn(), user: null })
  const { container } = render(<UpdatePasswordPage />)
  expect(container).toBeEmptyDOMElement()
  expect(push).not.toHaveBeenCalled()
})

test('account without a password: no form, redirects to the profile', () => {
  useUserProfile.mockReturnValue({ hasPassword: false, isLoading: false })
  const { container } = render(<UpdatePasswordPage />)
  expect(container.querySelector('form')).toBeNull()
  expect(push).toHaveBeenCalledTimes(1)
  expect(push).toHaveBeenCalledWith('/dashboard/settings/profile')
})

test('profile loading: spinner, no redirect', () => {
  useUserProfile.mockReturnValue({ hasPassword: false, isLoading: true })
  const { container } = render(<UpdatePasswordPage />)
  expect(container.querySelector('.animate-spin')).not.toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(push).not.toHaveBeenCalled()
})

test('account with a password: the form, no redirect', () => {
  const { container } = render(<UpdatePasswordPage />)
  expect(container.querySelector('form')).not.toBeNull()
  expect(push).not.toHaveBeenCalled()
})

test('the "sign out other devices" checkbox reaches changePassword with the value it shows', async () => {
  const changePassword = jest.fn(async () => ({ success: true }))
  useAuth.mockReturnValue({ changePassword, user })
  const { container } = render(<UpdatePasswordPage />)
  fireEvent.change(container.querySelector('#currentPassword')!, { target: { value: 'OldPass123' } })
  fireEvent.change(container.querySelector('#newPassword')!, { target: { value: 'NewPass123' } })
  fireEvent.change(container.querySelector('#confirmPassword')!, { target: { value: 'NewPass123' } })
  const checkbox = container.querySelector('#revokeOtherSessions')!
  fireEvent.click(checkbox)
  expect(checkbox.getAttribute('data-state')).toBe('checked')
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(changePassword).toHaveBeenCalledWith('OldPass123', 'NewPass123', true))
})

test('account without a password in an app with password sign-in: the form for a first password, no current password, no redirect (#644)', async () => {
  useUserProfile.mockReturnValue({ hasPassword: false, canSetPassword: true, isLoading: false })
  const { container } = render(<QueryClientProvider client={new QueryClient()}><UpdatePasswordPage /></QueryClientProvider>)
  expect(await screen.findByText('password.setFirst.title')).toBeTruthy()
  expect(container.querySelector('form')).not.toBeNull()
  expect(container.querySelector('#currentPassword')).toBeNull()
  expect(container.querySelector('#newPassword')).not.toBeNull()
  expect(push).not.toHaveBeenCalled()
})
