/**
 * @jest-environment jsdom
 *
 * #605 - creating a team asks for the team list once. The dialog used `useTeams()`, whose query of the list has a cache
 * of its own (apart from the team context's) and refetched after the create, besides the context's refresh.
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TeamProvider } from '@/core/contexts/TeamContext'
import { CreateTeamDialog } from '@/core/components/teams/CreateTeamDialog'

jest.mock('@/core/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, session: { session: { id: 'session-1' } }, isLoading: false }),
}))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const row = { id: 'team-a', name: 'A', slug: 'a', description: null, owner_id: 'user-1', userRole: 'owner', joinedAt: '2026-01-01T00:00:00Z', isActive: true }

let calls: string[]

beforeEach(() => {
  localStorage.clear()
  calls = []
  global.fetch = jest.fn((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    return Promise.resolve({ ok: true, json: async () => ({ data: init?.method === 'POST' && url === '/api/v1/teams' ? { ...row, id: 'team-new' } : [row] }) })
  }) as unknown as typeof fetch
})

it('creating a team sends the creation and one request for the list', async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TeamProvider><CreateTeamDialog open onOpenChange={() => {}} /></TeamProvider>
    </QueryClientProvider>
  )
  await waitFor(() => expect(calls.filter(c => c === 'GET /api/v1/teams').length).toBeGreaterThan(0))
  await new Promise(resolve => setTimeout(resolve, 100)) // the team is chosen, nothing else is pending
  calls.length = 0

  fireEvent.change(screen.getByPlaceholderText('fields.name'), { target: { value: 'New team' } })
  fireEvent.change(screen.getByPlaceholderText('createTeam.slugPlaceholder'), { target: { value: 'new-team' } })
  fireEvent.click(document.querySelector('[data-cy="submit-create-team"]')!)
  await waitFor(() => expect(calls).toContain('POST /api/v1/teams'))
  await new Promise(resolve => setTimeout(resolve, 100))

  expect(calls.filter(c => c === 'POST /api/v1/teams')).toHaveLength(1)
  expect(calls.filter(c => c === 'GET /api/v1/teams')).toHaveLength(1)
})
