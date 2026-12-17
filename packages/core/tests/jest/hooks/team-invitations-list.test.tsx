/** @jest-environment jsdom */
/**
 * useTeamInvitations lists what GET /api/v1/team-invitations answers: `createApiResponse`'s `{ success, data, info }`,
 * the list in `data`.
 */
import { beforeEach, expect, jest, test } from '@jest/globals'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTeamInvitations } from '@/core/hooks/useTeamInvitations'

const mockFetch = jest.fn<(url: string, init?: RequestInit) => Promise<Response>>()
beforeEach(() => {
  mockFetch.mockReset()
  global.fetch = ((url: string, init?: RequestInit) => mockFetch(url, init)) as unknown as typeof fetch
})

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
beforeEach(() => client.clear())
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

test('invitations is the list the route answers in data', async () => {
  const row = { id: 'inv-1', teamName: 'Team One', teamSlug: 'team-one', inviterName: 'Owner One', inviterEmail: 'o@example.test', token: 'tok-1' }
  mockFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: [row], info: { page: 1, limit: 20, total: 1 } }), { status: 200 }))
  const { result } = renderHook(() => useTeamInvitations(), { wrapper })
  await waitFor(() => expect(result.current.invitations).toEqual([row]))
  expect(mockFetch.mock.calls[0][0]).toContain('/api/v1/team-invitations')
})

// The cache keys: the invitations of the list and the teams of TeamContext ('user-teams') are fetched again after an answer
const listCalls = () => mockFetch.mock.calls.filter(([url]) => url.endsWith('/api/v1/team-invitations')).length
const answer = (ok: boolean) => new Response(JSON.stringify(ok ? { success: true } : { error: 'no', code: 'INVITATION_NOT_PENDING' }), { status: ok ? 201 : 409 })

test.each([
  ['accept', true], ['accept', false], ['decline', true], ['decline', false],
] as const)('the list is fetched again after a %s that %s', async (action, ok) => {
  mockFetch.mockImplementation(async url => (url.includes('/accept') || url.includes('/decline') ? answer(ok) : new Response(JSON.stringify({ data: [] }), { status: 200 })))
  const { result } = renderHook(() => useTeamInvitations(), { wrapper })
  await waitFor(() => expect(listCalls()).toBe(1))
  await act(async () => {
    await (action === 'accept' ? result.current.acceptInvitationAsync('tok') : result.current.declineInvitationAsync('tok')).catch(() => undefined)
  })
  await waitFor(() => expect(listCalls()).toBe(2))
})
