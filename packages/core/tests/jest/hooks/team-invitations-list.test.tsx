/** @jest-environment jsdom */
/**
 * useTeamInvitations lists what GET /api/v1/team-invitations answers: `createApiResponse`'s `{ success, data, info }`,
 * the list in `data`.
 */
import { beforeEach, expect, jest, test } from '@jest/globals'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTeamInvitations } from '@/core/hooks/useTeamInvitations'

const mockFetch = jest.fn<(url: string, init?: RequestInit) => Promise<Response>>()
beforeEach(() => {
  mockFetch.mockReset()
  global.fetch = ((url: string, init?: RequestInit) => mockFetch(url, init)) as unknown as typeof fetch
})

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

test('invitations is the list the route answers in data', async () => {
  const row = { id: 'inv-1', teamName: 'Team One', teamSlug: 'team-one', inviterName: 'Owner One', inviterEmail: 'o@example.test', token: 'tok-1' }
  mockFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: [row], info: { page: 1, limit: 20, total: 1 } }), { status: 200 }))
  const { result } = renderHook(() => useTeamInvitations(), { wrapper })
  await waitFor(() => expect(result.current.invitations).toEqual([row]))
  expect(mockFetch.mock.calls[0][0]).toContain('/api/v1/team-invitations')
})
