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

/**
 * First list has the row, later ones are empty; the answer comes from `answer`.
 * With `hold`, a later list does not answer until `release()`: the refetch is in flight for as long as the test needs, whatever the timing.
 */
const realFetch = global.fetch
let release: () => void = () => {}
let refetchStarted: Promise<void> = Promise.resolve() // resolves when the first later list is requested (and held)
const turn = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
function mockApi(answer: () => Response | Promise<Response>, hold = false) {
  let lists = 0
  const gate = new Promise<void>(r => { release = r })
  let started: () => void = () => {}
  refetchStarted = new Promise<void>(r => { started = r })
  global.fetch = (async (url: string) => {
    if (/\/(accept|decline)$/.test(String(url))) return answer()
    if (lists > 0 && hold) { started(); await gate }
    return json({ data: lists++ === 0 ? [row] : [] })
  }) as never
}

beforeEach(() => mockToastError.mockClear())
afterEach(() => { release(); global.fetch = realFetch })

describe('component: the focus after a refusal of an invitation answered elsewhere', () => {
  it('goes to the heading once the row has left (accept, 409)', async () => {
    mockApi(() => json({ error: 'x', code: 'INVITATION_NOT_PENDING' }, 409), true)
    render(<QueryClientProvider client={client()}><h1 tabIndex={-1}>Teams</h1><TeamInvitationsForYou /></QueryClientProvider>)
    const button = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('[data-cy=accept-invitation-for-you-1]')
      expect(b).toBeTruthy()
      return b!
    })
    button.focus()
    fireEvent.click(button)
    await act(async () => { await refetchStarted })
    await turn()
    // the list is still being fetched: the error must not be shown yet (the row would still be there, the focus lost with it)
    expect(mockToastError).not.toHaveBeenCalled()
    expect(document.querySelector('[data-cy=invitations-for-you]')).not.toBeNull()
    release()
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(document.querySelector('[data-cy=invitations-for-you]')).toBeNull())
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H1'))
  })
})

describe('hook: when onSettled waits for the list', () => {
  const run = async (answer: () => Response | Promise<Response>, action: 'acceptInvitationAsync' | 'declineInvitationAsync', hold = false) => {
    mockApi(answer, hold)
    const c = client()
    const { result } = renderHook(() => useTeamInvitations(), { wrapper: ({ children }) => <QueryClientProvider client={c}>{children}</QueryClientProvider> })
    await waitFor(() => expect(result.current.invitations).toHaveLength(1))
    let rejected: unknown
    let settled = false
    let call: Promise<void> = Promise.resolve()
    await act(async () => {
      call = result.current[action]('t1').then(() => undefined, e => { rejected = e }).then(() => { settled = true })
      await refetchStarted
    })
    await turn() // the refetch is in flight and held: a call that waits for it cannot have settled
    const settledWhileHeld = settled
    const heldInvitations = c.getQueryData<unknown[]>(['team-invitations']) ?? []
    release()
    await act(async () => { await call })
    // the list was fetched again before the call settled, or not
    return { rejected, settledWhileHeld, heldInvitations, invitations: c.getQueryData<unknown[]>(['team-invitations']) ?? [] }
  }

  it.each(['acceptInvitationAsync', 'declineInvitationAsync'] as const)('%s: a success waits for the refetch', async action => {
    const { rejected, settledWhileHeld, invitations } = await run(() => json({ success: true }), action, true)
    expect(settledWhileHeld).toBe(false)
    expect(rejected).toBeUndefined()
    expect(invitations).toHaveLength(0)
  })

  it.each(['acceptInvitationAsync', 'declineInvitationAsync'] as const)('%s: a 409 waits for the refetch', async action => {
    const { rejected, settledWhileHeld, invitations } = await run(() => json({ error: 'x', code: 'INVITATION_NOT_PENDING' }, 409), action, true)
    expect(settledWhileHeld).toBe(false)
    expect(rejected).toMatchObject({ status: 409, apiCode: 'INVITATION_NOT_PENDING' })
    expect(invitations).toHaveLength(0)
  })

  it.each(['acceptInvitationAsync', 'declineInvitationAsync'] as const)('%s: a request with no answer does not wait', async action => {
    const { rejected, settledWhileHeld, heldInvitations } = await run(() => { throw new TypeError('Failed to fetch') }, action, true)
    expect(settledWhileHeld).toBe(true) // the refetch is held: the mutation settled without waiting for it
    expect(rejected).toMatchObject({ name: 'HookError', cause: expect.any(TypeError) })
    expect(heldInvitations).toHaveLength(1)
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
