/**
 * #625: signing in again after the session ended while another area was open (Cache Components keeps that area
 * mounted, hidden, with the last thing it rendered: no user). When it is shown again its effects run on that render
 * before the new one lands, and the signed-out clean-up emptied the page's query client, the team list the dashboard
 * had just loaded included. The first move into that area afterwards must not ask for the list again.
 */
import { Activity, createContext, type ReactNode } from 'react'
import { render, screen, waitFor, cleanup, act } from '@testing-library/react'
import { QueryProvider } from '@/core/providers/query-provider'
import { TeamProvider, useTeamContext } from '@/core/contexts/TeamContext'
import { clearQueryCaches } from '@/core/lib/auth/query-caches'

// What a group last rendered with: a hidden Activity keeps its own, while the page moves on.
const AuthSnapshot = createContext<{ id: string } | null>(null)

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('sonner', () => ({ toast: { info: jest.fn() } }))
// A provider mounted after the sign-in reads the live session (the store holds it); one that was hidden through it keeps
// the render it had, which the test sets through the context.
let mockSignedInAgain = false
jest.mock('@/core/hooks/useAuth', () => {
  const { useContext, useRef } = jest.requireActual('react')
  return {
    useAuth: () => {
      const bornAfterSignIn = useRef(mockSignedInAgain)
      const snapshot = useContext(AuthSnapshot) as { id: string } | null
      const user = bornAfterSignIn.current ? { id: 'user-1' } : snapshot
      return { user, session: user ? { session: { id: `session-${user.id}` } } : null, isLoading: false }
    },
  }
})
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }))

const TEAM = {
  id: 'team-a', name: 'team-a', slug: 'team-a', description: null, owner_id: 'user-1', avatar_url: null, settings: {},
  created_at: '2026-01-01', updated_at: '2026-01-01', userRole: 'owner', joinedAt: '2026-01-01T00:00:00Z', isActive: true,
}
const USER = { id: 'user-1' }

let calls: string[]

function Probe({ id }: { id: string }) {
  const { currentTeam, isReady } = useTeamContext()
  return <div data-testid={id}>{isReady ? currentTeam?.id : 'loading'}</div>
}

function Area({ id, mode, user }: { id: string; mode: 'visible' | 'hidden'; user: { id: string } | null }): ReactNode {
  return (
    <Activity mode={mode}>
      <AuthSnapshot.Provider value={user}>
        <QueryProvider><TeamProvider><Probe id={id} /></TeamProvider></QueryProvider>
      </AuthSnapshot.Provider>
    </Activity>
  )
}
const teamListRequests = () => calls.filter(call => call === 'GET /api/v1/teams').length
const settle = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 30)))

beforeEach(() => {
  mockSignedInAgain = false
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

it('moving to the area that stayed hidden through a sign-in reuses the list the dashboard loaded', async () => {
  const { rerender } = render(<Area id="superadmin" mode="visible" user={USER} />)
  await waitFor(() => expect(screen.getByTestId('superadmin').textContent).toBe('team-a'))
  await settle()

  // the session ends on the area: it shows "session not found", then the user goes to the login page (the area is hidden)
  rerender(<Area id="superadmin" mode="visible" user={null} />)
  await settle()
  rerender(<Area id="superadmin" mode="hidden" user={null} />)
  // signing in empties every cache and lands on the dashboard
  clearQueryCaches()
  mockSignedInAgain = true
  rerender(
    <>
      <Area id="superadmin" mode="hidden" user={null} />
      <Area id="dashboard" mode="visible" user={USER} />
    </>,
  )
  await waitFor(() => expect(screen.getByTestId('dashboard').textContent).toBe('team-a'))
  await settle()
  const afterSignIn = teamListRequests()

  // first move to the area: it comes back showing what it last rendered (no user) before it renders with the new session
  rerender(
    <>
      <Area id="superadmin" mode="visible" user={null} />
      <Area id="dashboard" mode="hidden" user={USER} />
    </>,
  )
  await settle()
  rerender(
    <>
      <Area id="superadmin" mode="visible" user={USER} />
      <Area id="dashboard" mode="hidden" user={USER} />
    </>,
  )
  await waitFor(() => expect(screen.getByTestId('superadmin').textContent).toBe('team-a'))
  await settle()

  expect(teamListRequests() - afterSignIn).toBe(0)
})
