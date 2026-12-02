/**
 * #606: with `providers.scope: 'groups'` each area mounts its own QueryProvider. In the browser they share one client per
 * page, so a client navigation from the dashboard to superadmin or devtools keeps the cache (the team list is not asked
 * for again). A sign-in in between empties it, even when no provider was mounted. The server render never shares one: see query-provider.server-render.test.tsx.
 */
import { render, cleanup } from '@testing-library/react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { QueryProvider } from '@/core/providers/query-provider'
import { clearQueryCaches } from '@/core/lib/auth/query-caches'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('sonner', () => ({ toast: { info: jest.fn() } }))

let client: QueryClient | undefined
function Probe() {
  client = useQueryClient()
  return null
}
const mountArea = () => { render(<QueryProvider><Probe /></QueryProvider>); return client! }

beforeEach(() => clearQueryCaches())
afterEach(cleanup)

it('the next area keeps the cache the previous one filled', () => {
  const dashboard = mountArea()
  dashboard.setQueryData(['user-teams', 'user-a'], [{ team: { id: 'team-a' } }])
  cleanup()
  const superadmin = mountArea()
  expect(superadmin).toBe(dashboard)
  expect(superadmin.getQueryData(['user-teams', 'user-a'])).toEqual([{ team: { id: 'team-a' } }])
})

it('after a sign-in with no area mounted, the next area starts from an empty cache', () => {
  const dashboard = mountArea()
  dashboard.setQueryData(['subscription'], { plan: 'pro' })
  cleanup()
  clearQueryCaches() // a sign-in on /login
  expect(mountArea().getQueryCache().getAll()).toHaveLength(0)
})
