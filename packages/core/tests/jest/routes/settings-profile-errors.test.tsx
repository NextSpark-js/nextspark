/**
 * @jest-environment jsdom
 *
 * #722: a profile save or account deletion the API refuses shows the page's own text, not the API's English message.
 */
import React from 'react'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const profile = { firstName: 'Ana', lastName: 'Pérez', country: null, timezone: null, language: 'es', email: 'a@example.com', createdAt: '2026-01-01' }
jest.mock('next-intl', () => ({ useTranslations: () => (key: string, values?: Record<string, string>) => (values?.error ? `${key}|${values.error}` : key), useLocale: () => 'es' }))
jest.mock('@nextsparkjs/core/hooks/useAuth', () => ({ useAuth: () => ({ signOut: jest.fn() }) }))
jest.mock('@nextsparkjs/core/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile, isLoading: false, error: null }) }))
jest.mock('@nextsparkjs/core/lib/locale-client', () => ({ setUserLocaleClient: jest.fn() }))
jest.mock('@nextsparkjs/core/lib/config/config-client', () => ({ I18N_CONFIG: { defaultLocale: 'en', supportedLocales: ['en', 'es'] } }))

import ProfilePage from '../../../src/routes/dashboard/settings/profile/page'

const refuse = (status: number, body: unknown) => { global.fetch = (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch }
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><ProfilePage /></QueryClientProvider>)

test('a refused save shows the text of the page for the failure, not the API text', async () => {
  refuse(400, { success: false, error: 'Invalid data', code: 'VALIDATION_ERROR' })
  const { container } = renderPage()
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(screen.getAllByText('profile.errors.updateFailed').length).toBeGreaterThan(0))
  expect(screen.queryByText('Invalid data')).toBeNull()
})

test('a refused account deletion shows the text of the page for the failure, not the API text', async () => {
  refuse(500, { success: false, error: 'Internal server error', code: 'INTERNAL_ERROR' })
  renderPage()
  fireEvent.click(screen.getByLabelText('profile.advanced.openLabel'))
  fireEvent.click(await screen.findByText('profile.danger.deleteButton'))
  fireEvent.click(await screen.findByText('profile.danger.confirmDelete'))
  await waitFor(() => expect(screen.getAllByText(/profile\.errors\.deleteFailed/).length).toBeGreaterThan(0))
  expect((await screen.findByText('profile.errors.deleteFailed')).getAttribute('data-cy')).toBe('profile-delete-error') // seen, not only announced
  expect(screen.queryByText(/Internal server error/)).toBeNull()
})

test('a user who still owns a team is told so', async () => {
  refuse(409, { success: false, error: 'Cannot delete account while owning teams', code: 'CONFLICT' })
  renderPage()
  fireEvent.click(screen.getByLabelText('profile.advanced.openLabel'))
  fireEvent.click(await screen.findByText('profile.danger.deleteButton'))
  fireEvent.click(await screen.findByText('profile.danger.confirmDelete'))
  expect((await screen.findByText('profile.errors.ownsTeams')).getAttribute('data-cy')).toBe('profile-delete-error')
})

test.each([
  ['a paid plan', { error: 'This team has a paid subscription.', code: 'TEAM_HAS_PAID_SUBSCRIPTION' }, 'profile.errors.paidPlan'],
  ['a hook of the project, with its message', { error: 'Active contract', code: 'TEAM_DELETE_VETOED' }, 'Active contract'],
])('a deletion refused by %s says so', async (_name, body, text) => {
  refuse(409, { success: false, ...body })
  renderPage()
  fireEvent.click(screen.getByLabelText('profile.advanced.openLabel'))
  fireEvent.click(await screen.findByText('profile.danger.deleteButton'))
  fireEvent.click(await screen.findByText('profile.danger.confirmDelete'))
  expect((await screen.findByText(text)).getAttribute('data-cy')).toBe('profile-delete-error')
})

test('a deletion with no connection shows the text of the page, not the one of the browser', async () => {
  global.fetch = (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
  renderPage()
  fireEvent.click(screen.getByLabelText('profile.advanced.openLabel'))
  fireEvent.click(await screen.findByText('profile.danger.deleteButton'))
  fireEvent.click(await screen.findByText('profile.danger.confirmDelete'))
  expect(await screen.findByText('profile.errors.deleteFailed')).toBeTruthy()
  expect(screen.queryByText(/Failed to fetch/)).toBeNull()
})
