/**
 * #602 - one team switch asks the server for each thing once.
 *
 * A switch writes the activeTeamId cookie, then reloads the page. Before, the cache was cleared just before the
 * reload (the mounted teams query fetched again for a page about to go away), and every page load wrote the cookie
 * again, also when it already named the team. The teams list says which team the cookie names (`isActive`).
 */
import { useEffect, useState } from 'react'
import { render, screen, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TeamProvider, useTeamContext } from '@/core/contexts/TeamContext'

jest.mock('@/core/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, session: { session: { id: 'session-1' } }, isLoading: false }),
}))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }))
// The real modal finishes after an animation; the test finishes it when asked.
jest.mock('@/core/components/teams/TeamSwitchModal', () => ({
  TeamSwitchModal: ({ isOpen, onComplete }: { isOpen: boolean; onComplete: () => void }) =>
    isOpen ? <button data-testid="finish" onClick={onComplete} /> : null,
}))

const team = (id: string, joinedAt: string) => ({
  id, name: id, slug: id, description: null, owner_id: 'user-1', avatar_url: null, settings: {},
  created_at: '2026-01-01', updated_at: '2026-01-01', userRole: 'owner', joinedAt,
})
const TEAMS = [team('team-a', '2026-01-01T00:00:00Z'), team('team-b', '2026-02-01T00:00:00Z')]

let calls: string[]
// the team the session's cookie names, as the server would answer it
let cookieTeam: string | null

function Probe() {
  const { currentTeam, switchTeam, isReady, refreshTeams } = useTeamContext()
  // what the dashboard does when the switch completes: a component listens for the event and renders again
  const [, setSwitches] = useState(0)
  useEffect(() => {
    const onSwitched = () => setSwitches(n => n + 1)
    window.addEventListener('team-switched', onSwitched)
    return () => window.removeEventListener('team-switched', onSwitched)
  }, [])
  return (
    <>
      <div data-testid="current">{isReady ? currentTeam?.id : 'loading'}</div>
      <button data-testid="to-b" onClick={() => void switchTeam('team-b')} />
      <button data-testid="refresh" onClick={() => void refreshTeams()} />
    </>
  )
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TeamProvider><Probe /></TeamProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  calls = []
  cookieTeam = null
  // jsdom does not implement the navigation of reload() and reports it
  jest.spyOn(console, 'error').mockImplementation(() => {})
  global.fetch = jest.fn((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (init?.method === 'POST') cookieTeam = JSON.parse(String(init.body)).teamId
    return Promise.resolve({ ok: true, json: async () => ({ data: TEAMS.map(t => ({ ...t, isActive: t.id === cookieTeam })) }) })
  }) as unknown as typeof fetch
})
afterEach(() => jest.restoreAllMocks())

describe('a team switch', () => {
  it('sends the switch once and does not clear the cache, whose mounted queries would fetch again before the reload', async () => {
    // a mounted query fetches again when its entry is cleared and its component renders: in a browser the dashboard
    // does render after the switch, here nothing makes the provider render again, so the clear is asserted itself
    const clear = jest.spyOn(QueryClient.prototype, 'clear')
    renderPage()
    await waitFor(() => expect(screen.getByTestId('current').textContent).toBe('team-a'))
    await waitFor(() => expect(calls).toContain('POST /api/v1/teams/switch'))
    calls.length = 0

    await act(async () => { screen.getByTestId('to-b').click() })
    await act(async () => { screen.getByTestId('finish').click() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })

    expect(calls).toEqual(['POST /api/v1/teams/switch'])
    expect(clear).not.toHaveBeenCalled()
  })

  it('the page it reloads into, and any later load, sends no write: the cookie names the team already', async () => {
    renderPage()
    await waitFor(() => expect(screen.getByTestId('current').textContent).toBe('team-a'))
    await act(async () => { screen.getByTestId('to-b').click() })
    await act(async () => { screen.getByTestId('finish').click() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    expect(cookieTeam).toBe('team-b')

    // the reloaded page: a new query client, the teams list says the cookie names team-b
    document.body.innerHTML = ''
    calls.length = 0
    renderPage()
    await waitFor(() => expect(screen.getByTestId('current').textContent).toBe('team-b'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })

    expect(calls).toEqual(['GET /api/v1/teams'])
  })

  it('the cookie names another team than the one this browser chose: the page writes it', async () => {
    cookieTeam = 'team-a'
    localStorage.setItem('activeTeamId', 'team-b')
    renderPage()
    await waitFor(() => expect(screen.getByTestId('current').textContent).toBe('team-b'))
    await waitFor(() => expect(calls).toContain('POST /api/v1/teams/switch'))
    expect(cookieTeam).toBe('team-b')
  })

  it('refreshing the teams (a team created, left or renamed) asks for them once', async () => {
    renderPage()
    await waitFor(() => expect(screen.getByTestId('current').textContent).toBe('team-a'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    calls.length = 0
    await act(async () => { screen.getByTestId('refresh').click() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    expect(calls).toEqual(['GET /api/v1/teams'])
  })

  it('no cookie yet (a new session): the page writes it', async () => {
    localStorage.setItem('activeTeamId', 'team-b')
    renderPage()
    await waitFor(() => expect(screen.getByTestId('current').textContent).toBe('team-b'))
    await waitFor(() => expect(calls).toContain('POST /api/v1/teams/switch'))
  })
})
