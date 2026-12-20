/**
 * #606 end to end: the dashboard and the other areas each mount their own QueryProvider and TeamProvider, and share the
 * page's query client. Moving from one to the next asks the server for the team list once, not once per area, and asks
 * again only when the list is older than its five minutes.
 */
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { QueryProvider } from '@/core/providers/query-provider'
import { TeamProvider, useTeamContext } from '@/core/contexts/TeamContext'
import { clearQueryCaches } from '@/core/lib/auth/query-caches'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('sonner', () => ({ toast: { info: jest.fn() } }))
jest.mock('@/core/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, session: { session: { id: 'session-1' } }, isLoading: false }),
}))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }))

const TEAM = {
  id: 'team-a', name: 'team-a', slug: 'team-a', description: null, owner_id: 'user-1', avatar_url: null, settings: {},
  created_at: '2026-01-01', updated_at: '2026-01-01', userRole: 'owner', joinedAt: '2026-01-01T00:00:00Z', isActive: true,
}

let calls: string[]
let client: QueryClient

function Probe() {
  client = useQueryClient()
  const { currentTeam, isReady } = useTeamContext()
  return <div data-testid="current">{isReady ? currentTeam?.id : 'loading'}</div>
}

/** One area of the app: its own providers, mounted on the page's shared client. */
async function enterArea() {
  render(<QueryProvider><TeamProvider><Probe /></TeamProvider></QueryProvider>)
  await waitFor(() => expect(screen.getByTestId('current').textContent).toBe('team-a'))
  await new Promise(resolve => setTimeout(resolve, 20)) // a refetch on mount would be on the wire by now
}
const teamListRequests = () => calls.filter(call => call === 'GET /api/v1/teams').length
const leaveArea = () => cleanup()

beforeEach(() => {
  clearQueryCaches()
  calls = []
  localStorage.clear()
  sessionStorage.clear()
  global.fetch = jest.fn((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    return Promise.resolve({ ok: true, json: async () => ({ data: [TEAM] }) })
  }) as unknown as typeof fetch
})
afterEach(cleanup)

it('moving from the dashboard to another area asks for the team list once', async () => {
  await enterArea()
  leaveArea()
  await enterArea()
  expect(teamListRequests()).toBe(1)
})

it('a team list older than its five minutes is asked for again when the next area mounts', async () => {
  await enterArea()
  const key = client.getQueryCache().getAll()[0].queryKey
  client.setQueryData(key, client.getQueryData(key), { updatedAt: Date.now() - 5 * 60 * 1000 - 1000 })
  leaveArea()
  await enterArea()
  expect(teamListRequests()).toBe(2)
})
