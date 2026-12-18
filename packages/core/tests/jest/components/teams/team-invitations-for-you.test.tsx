/**
 * The invitations sent to the signed-in user, in the teams settings: nothing while there are none, a row per
 * invitation with team, role, inviter and expiry, Accept and Decline (after a confirmation),
 * an expired invitation that cannot be accepted, and the error of a failed answer as a toast.
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

jest.mock('next-intl', () => ({
  useTranslations: () => Object.assign(
    (key: string, values?: Record<string, string>) => (values ? `${key}|${Object.values(values).join('|')}` : key),
    { has: () => true },
  ),
  useLocale: () => 'en',
}))
const mockClose = { current: () => undefined as void }
const mockToast = { success: jest.fn(), error: jest.fn() }
jest.mock('sonner', () => ({ toast: mockToast }))
jest.mock('@/core/components/ui/alert-dialog', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>
  return {
    AlertDialog: ({ open, onOpenChange, children }: { open: boolean; onOpenChange?: (open: boolean) => void; children?: React.ReactNode }) => {
      mockClose.current = () => onOpenChange?.(false)
      return open ? <>{children}</> : null
    },
    // like Radix: when the dialog closes it asks for the focus
    AlertDialogContent: ({ children, onCloseAutoFocus }: { children?: React.ReactNode; onCloseAutoFocus?: (e: { preventDefault: () => void }) => void }) => {
      React.useEffect(() => () => onCloseAutoFocus?.({ preventDefault: () => undefined }), []) // eslint-disable-line react-hooks/exhaustive-deps
      return <>{children}</>
    },
    AlertDialogHeader: Pass, AlertDialogFooter: Pass,
    AlertDialogTitle: ({ children }: { children?: React.ReactNode }) => <h2>{children}</h2>,
    AlertDialogDescription: ({ children }: { children?: React.ReactNode }) => <p>{children}</p>,
    AlertDialogCancel: ({ children }: { children?: React.ReactNode }) => <button onClick={() => mockClose.current()}>{children}</button>,
    AlertDialogAction: ({ children, onClick, disabled }: { children?: React.ReactNode; onClick?: (e: { preventDefault: () => void }) => void; disabled?: boolean }) => (
      <button disabled={disabled} onClick={() => onClick?.({ preventDefault: () => undefined })}>{children}</button>
    ),
  }
})
const future = new Date(Date.now() + 3 * 86400000).toISOString()
const past = new Date(Date.now() - 86400000).toISOString()
const invitation = (id: string, over: Record<string, unknown> = {}) => ({
  id, token: `tok-${id}`, role: 'member', teamName: `Team ${id}`, inviterName: 'Ana', inviterEmail: 'ana@example.test', expiresAt: future, ...over,
})
let mockInvitations: ReturnType<typeof invitation>[] = []
const mockAccept = jest.fn(async (_token: string) => ({}))
const mockDecline = jest.fn(async (_token: string) => ({}))
jest.mock('@/core/hooks/useTeamInvitations', () => ({
  useTeamInvitations: () => ({ invitations: mockInvitations, acceptInvitationAsync: mockAccept, declineInvitationAsync: mockDecline }),
}))

import { TeamInvitationsForYou } from '@/core/components/teams/TeamInvitationsForYou'

beforeEach(() => { jest.clearAllMocks(); mockInvitations = [invitation('1'), invitation('2', { inviterName: null, expiresAt: past })] })

it('renders nothing when there are no invitations', () => {
  mockInvitations = []
  const { container } = render(<TeamInvitationsForYou />)
  expect(container.innerHTML).toBe('')
})

it('lists team, inviter (name, or email without one) and expiry, and cannot accept an expired invitation', () => {
  render(<TeamInvitationsForYou />)
  expect(screen.getByText('Team 1')).toBeTruthy()
  expect(screen.getByText('invitations.received.from|Ana')).toBeTruthy()
  expect(screen.getByText('invitations.received.from|ana@example.test')).toBeTruthy()
  expect(screen.getByText('invitations.received.expired')).toBeTruthy()
  const accepts = screen.getAllByRole('button', { name: /acceptLabel/ })
  expect((accepts[0] as HTMLButtonElement).disabled).toBe(false)
  expect((accepts[1] as HTMLButtonElement).disabled).toBe(true)
})

// A team name with no spaces wraps inside the row ([overflow-wrap:anywhere]), and the buttons go to the next line when they do not fit
it('lets a long team name without spaces wrap inside the row, and the buttons wrap', () => {
  render(<TeamInvitationsForYou />)
  expect(screen.getByText('Team 1').className).toContain('[overflow-wrap:anywhere]')
  expect(screen.getAllByRole('button', { name: /acceptLabel/ })[0].parentElement?.className).toContain('flex-wrap')
})

it('accepts with the invitation token and says so', async () => {
  render(<TeamInvitationsForYou />)
  fireEvent.click(screen.getAllByRole('button', { name: /acceptLabel/ })[0])
  await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('invitations.received.acceptSuccess|Team 1'))
  expect(mockAccept).toHaveBeenCalledWith('tok-1')
})

it('declines only after the confirmation', async () => {
  render(<TeamInvitationsForYou />)
  fireEvent.click(screen.getAllByRole('button', { name: /declineLabel/ })[0])
  expect(mockDecline).not.toHaveBeenCalled()
  expect(screen.getByText('invitations.received.declineTitle|Team 1')).toBeTruthy()
  fireEvent.click(screen.getByText('invitations.received.declineConfirm'))
  await waitFor(() => expect(mockDecline).toHaveBeenCalledWith('tok-1'))
})

const hookFailure = (code: string, apiCode: string) => Object.assign(new Error('x'), { name: 'HookError', code, apiCode })

// The reason of a failed answer is a toast: the list is fetched again and the row may be gone by then
it.each([
  ['accept', 'TEAM_INVITATION_ACCEPT_FAILED', 'INVITATION_NOT_FOUND'],
  ['accept', 'TEAM_INVITATION_ACCEPT_FAILED', 'INVITATION_NOT_PENDING'],
  ['accept', 'TEAM_INVITATION_ACCEPT_FAILED', 'INTERNAL_ERROR'],
  ['decline', 'TEAM_INVITATION_DECLINE_FAILED', 'INVITATION_NOT_FOUND'],
])('says why a failed %s failed with a toast, also when the invitation leaves the list (%s, %s)', async (action, code, apiCode) => {
  const reject = action === 'accept' ? mockAccept : mockDecline
  reject.mockImplementationOnce(async () => { mockInvitations = []; throw hookFailure(code, apiCode) })
  const view = render(<TeamInvitationsForYou />)
  fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`${action}Label`) })[0])
  if (action === 'decline') fireEvent.click(screen.getByText('invitations.received.declineConfirm'))
  await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(`errors.${apiCode}`))
  view.rerender(<TeamInvitationsForYou />)
  expect(view.container.innerHTML).toBe('') // the row, and the card, are gone; the reason is not
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps the buttons usable after a failed answer, and gives the focus back to the button', async () => {
  // a browser drops the focus from a button that gets disabled; jsdom does not, so the test does
  mockAccept.mockImplementationOnce(async () => { (document.activeElement as HTMLElement).blur(); throw hookFailure('TEAM_INVITATION_ACCEPT_FAILED', 'INTERNAL_ERROR') })
  render(<TeamInvitationsForYou />)
  const accept = screen.getAllByRole('button', { name: /acceptLabel/ })[0] as HTMLButtonElement
  accept.focus()
  fireEvent.click(accept)
  await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
  await waitFor(() => expect(accept.disabled).toBe(false))
  await waitFor(() => expect(document.activeElement).toBe(accept))
  expect(accept.hasAttribute('tabindex')).toBe(false) // only a non-button gets tabIndex=-1 to take the focus
})

// After a good answer the focus is not left on the body: the title of the card while invitations remain, the title of the page after the last
it('gives the focus back to the button that opened the decline dialog when it closes without confirming', async () => {
  render(<TeamInvitationsForYou />)
  const decline = screen.getAllByRole('button', { name: /declineLabel/ })[0] as HTMLButtonElement
  decline.focus()
  fireEvent.click(decline)
  decline.blur() // the dialog takes the focus
  fireEvent.click(screen.getByText('actions.cancel'))
  await waitFor(() => expect(document.activeElement).toBe(decline))
})

it('does not scroll the page when it moves the focus', async () => {
  const focus = jest.spyOn(HTMLElement.prototype, 'focus')
  const view = render(<><h1>Teams</h1><TeamInvitationsForYou /></>)
  fireEvent.click(screen.getAllByRole('button', { name: /acceptLabel/ })[0])
  await waitFor(() => expect(document.activeElement?.id).toBe('invitations-for-you-title'))
  expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  focus.mockRestore(); view.unmount()
})

it('goes where a good answer goes when a failed answer finds its row gone', async () => {
  mockInvitations = [invitation('1')]
  mockAccept.mockImplementationOnce(async () => { mockInvitations = []; throw hookFailure('TEAM_INVITATION_ACCEPT_FAILED', 'INVITATION_NOT_FOUND') })
  render(<><h1>Teams</h1><TeamInvitationsForYou /></>)
  fireEvent.click(screen.getAllByRole('button', { name: /acceptLabel/ })[0])
  await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
  await waitFor(() => expect(document.activeElement?.tagName).toBe('H1'))
})

describe('the focus after a good answer', () => {
  const renderWithPage = () => render(<><h1>Teams</h1><TeamInvitationsForYou /></>)

  it.each(['accept', 'decline'] as const)('goes to the title of the card after a %s when invitations remain', async action => {
    renderWithPage()
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`${action}Label`) })[0])
    if (action === 'decline') fireEvent.click(screen.getByText('invitations.received.declineConfirm'))
    await waitFor(() => expect(document.activeElement?.id).toBe('invitations-for-you-title'))
  })

  it.each(['accept', 'decline'] as const)('goes to the title of the page after a %s of the last one', async action => {
    mockInvitations = [invitation('1')]
    renderWithPage()
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`${action}Label`) })[0])
    if (action === 'decline') fireEvent.click(screen.getByText('invitations.received.declineConfirm'))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H1'))
  })
})

// While an answer is on its way the invitation cannot be answered again, either way
it('disables Accept and Decline of every row while an answer is in flight', async () => {
  let finish: () => void = () => undefined
  mockAccept.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({}) }))
  render(<TeamInvitationsForYou />)
  fireEvent.click(screen.getAllByRole('button', { name: /acceptLabel/ })[0])
  await waitFor(() => expect((screen.getAllByRole('button', { name: /declineLabel/ })[0] as HTMLButtonElement).disabled).toBe(true))
  expect((screen.getAllByRole('button', { name: /acceptLabel/ })[0] as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getAllByRole('button', { name: /declineLabel/ })[1] as HTMLButtonElement).disabled).toBe(true)
  finish()
  await waitFor(() => expect((screen.getAllByRole('button', { name: /declineLabel/ })[0] as HTMLButtonElement).disabled).toBe(false))
})

it('is a labelled region', () => {
  render(<TeamInvitationsForYou />)
  expect(screen.getByRole('region', { name: /invitations\.received\.title/ })).toBeTruthy()
})
