/**
 * Real hook + real component: an answer waits for the list to be fetched again unless the request got no answer.
 * A refusal (409: answered elsewhere) must leave the list before the mutation settles, or the focus is lost with the row.
 */
import { render, waitFor, act, fireEvent, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

jest.mock('next-intl', () => ({ useTranslations: () => Object.assign((k: string) => k, { has: () => true }), useLocale: () => 'en' }))
const mockToastError = jest.fn()
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: (m: string) => mockToastError(m) } }))
import { TeamInvitationsForYou } from '@/core/components/teams/TeamInvitationsForYou'
import { useTeamInvitations } from '@/core/hooks/useTeamInvitations'
import { hookErrorMessage } from '@/core/hooks/hook-error-message'
import { setNetworkTexts } from '@/core/lib/api/offline'

const row = { id: '1', token: 't1', role: 'member', teamName: 'T', inviterName: 'I', inviterEmail: 'i@e.x', expiresAt: new Date(Date.now() + 864e5).toISOString() }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

/** First list has the row, later ones (each takes 60 ms) are empty; the answer comes from `answer`. */
function mockApi(answer: () => Response | Promise<Response>) {
  let lists = 0
  global.fetch = (async (url: string) => {
    if (/\/(accept|decline)$/.test(String(url))) return answer()
    await new Promise(r => setTimeout(r, 60))
    return json({ data: lists++ === 0 ? [row] : [] })
  }) as never
}

beforeEach(() => mockToastError.mockClear())

describe('component: the focus after a refusal of an invitation answered elsewhere', () => {
  it('goes to the heading once the row has left (accept, 409)', async () => {
    mockApi(() => json({ error: 'x', code: 'INVITATION_NOT_PENDING' }, 409))
    render(<QueryClientProvider client={client()}><h1 tabIndex={-1}>Teams</h1><TeamInvitationsForYou /></QueryClientProvider>)
    const button = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('[data-cy=accept-invitation-for-you-1]')
      expect(b).toBeTruthy()
      return b!
    })
    button.focus()
    fireEvent.click(button)
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(document.querySelector('[data-cy=invitations-for-you]')).toBeNull())
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    expect(document.activeElement?.tagName).toBe('H1')
  })
})

describe('hook: when onSettled waits for the list', () => {
  const run = async (answer: () => Response | Promise<Response>, action: 'acceptInvitationAsync' | 'declineInvitationAsync') => {
    mockApi(answer)
    const c = client()
    const { result } = renderHook(() => useTeamInvitations(), { wrapper: ({ children }) => <QueryClientProvider client={c}>{children}</QueryClientProvider> })
    await waitFor(() => expect(result.current.invitations).toHaveLength(1))
    let rejected: unknown
    await act(async () => { await result.current[action]('t1').catch(e => { rejected = e }) })
    // the list was fetched again before the call settled, or not
    return { rejected, invitations: c.getQueryData<unknown[]>(['team-invitations']) ?? [] }
  }

  it.each(['acceptInvitationAsync', 'declineInvitationAsync'] as const)('%s: a success waits for the refetch', async action => {
    const { rejected, invitations } = await run(() => json({ success: true }), action)
    expect(rejected).toBeUndefined()
    expect(invitations).toHaveLength(0)
  })

  it.each(['acceptInvitationAsync', 'declineInvitationAsync'] as const)('%s: a 409 waits for the refetch', async action => {
    const { rejected, invitations } = await run(() => json({ error: 'x', code: 'INVITATION_NOT_PENDING' }, 409), action)
    expect(rejected).toMatchObject({ status: 409, apiCode: 'INVITATION_NOT_PENDING' })
    expect(invitations).toHaveLength(0)
  })

  it.each(['acceptInvitationAsync', 'declineInvitationAsync'] as const)('%s: a request with no answer does not wait', async action => {
    const { rejected, invitations } = await run(() => { throw new TypeError('Failed to fetch') }, action)
    expect(rejected).toMatchObject({ name: 'HookError', cause: expect.any(TypeError) })
    expect(invitations).toHaveLength(1) // the refetch (60 ms) had not finished when the mutation settled
  })
})

describe('a TypeError that only ends like a browser text is not a network failure', () => {
  it('"x: Failed to fetch" is shown as it is, not translated', () => {
    setNetworkTexts('You are offline', 'The server did not answer')
    const t = Object.assign((k: string) => k, { has: () => false })
    expect(hookErrorMessage(new TypeError('x: Failed to fetch'), t)).toBe('x: Failed to fetch')
    expect(hookErrorMessage(new TypeError('Failed to fetch'), t)).toBe('The server did not answer')
    setNetworkTexts('', '')
  })
})
