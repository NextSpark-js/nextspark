/**
 * #606: with `providers.scope: 'groups'` each area mounts its own QueryProvider. In the browser they share one client per
 * page, so a client navigation from the dashboard to superadmin or devtools keeps the cache (the team list is not asked
 * for again). A sign-in in between empties it, even when no provider was mounted. The server render never shares one: see query-provider.server-render.test.tsx.
 */
import { Activity, useEffect } from 'react'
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

it('an area shown again after a sign-in while it was hidden shares its client with the area mounted meanwhile', () => {
  let a: QueryClient | undefined
  let b: QueryClient | undefined
  const ProbeA = () => { a = useQueryClient(); return null }
  const ProbeB = () => { b = useQueryClient(); return null }
  const area = (mode: 'visible' | 'hidden') => <Activity mode={mode}><QueryProvider><ProbeA /></QueryProvider></Activity>

  const first = render(area('visible'))
  first.rerender(area('hidden'))
  clearQueryCaches() // a sign-in while the area is hidden
  render(<QueryProvider><ProbeB /></QueryProvider>) // the next area, mounted after the sign-in
  b!.setQueryData(['user-teams', 'user-b'], [{ team: { id: 'team-b' } }])
  first.rerender(area('visible'))

  expect(a).toBe(b)
  expect(a!.getQueryData(['user-teams', 'user-b'])).toEqual([{ team: { id: 'team-b' } }])
})

it('an area that adopted the page client after a sign-in registers again: a sign-in while it is shown does not remount it on the next show', () => {
  let mounts = 0
  const Probe = () => { useEffect(() => { mounts++ }, []); return null }
  const area = (mode: 'visible' | 'hidden') => <Activity mode={mode}><QueryProvider><Probe /></QueryProvider></Activity>
  const page = render(area('visible'))
  page.rerender(area('hidden'))
  clearQueryCaches() // a sign-in while it is hidden: it adopts the page client when shown
  page.rerender(area('visible'))
  clearQueryCaches() // a sign-in while it is shown
  const before = mounts
  page.rerender(area('hidden'))
  page.rerender(area('visible'))
  expect(mounts - before).toBe(1) // the effects shown again, not a remount of the subtree
})
