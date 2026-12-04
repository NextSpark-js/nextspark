/**
 * @jest-environment jsdom
 *
 * #655 - a dashboard load asks for the profile once: useUserProfile (the home page, the locale, the settings pages) and
 * useEnsureUserMetadata (every dashboard layout) share one query, and the prefetch of the settings pages fills it.
 */
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

jest.mock('@/core/lib/auth-client', () => ({ authClient: { useSession: () => ({ data: { user: { id: 'u1' } } }) } }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isLoading: false, signOut: jest.fn() }) }))

import { useUserProfile } from '@/core/hooks/useUserProfile'
import { useEnsureUserMetadata } from '@/core/hooks/useEnsureUserMetadata'
import { usePrefetchSettings } from '@/core/hooks/usePrefetch'

const PROFILE = { id: 'u1', email: 'a@b.c', authMethod: 'Email', hasPassword: true, canSetPassword: false, meta: { uiPreferences: {}, securityPreferences: {}, notificationsPreferences: {} } }
let urls: string[]

beforeEach(() => {
  urls = []
  global.fetch = jest.fn(async (url: string) => { urls.push(String(url)); return Response.json(PROFILE) }) as unknown as typeof fetch
})

const wrapperFor = (client: QueryClient) => ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

test('the profile hooks of one dashboard load make one request', async () => {
  const client = new QueryClient()
  const { result } = renderHook(() => ({ profile: useUserProfile(), ensure: useEnsureUserMetadata() }), { wrapper: wrapperFor(client) })
  await waitFor(() => expect(result.current.profile.profile?.id).toBe('u1'))
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(urls.filter(url => url.includes('/api/user/profile'))).toEqual(['/api/user/profile?includeMeta=true'])
})

test('the prefetch on hover fills the query the profile page reads, so it makes no request of its own', async () => {
  const client = new QueryClient()
  const prefetch = renderHook(() => usePrefetchSettings(), { wrapper: wrapperFor(client) })
  await prefetch.result.current.prefetchProfile()
  await waitFor(() => expect(urls).toHaveLength(1))
  const { result } = renderHook(() => useUserProfile(), { wrapper: wrapperFor(client) })
  await waitFor(() => expect(result.current.profile?.id).toBe('u1'))
  expect(urls).toHaveLength(1)
})
