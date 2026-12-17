/**
 * The invitations sent to the signed-in user, in the teams settings: nothing while there are none, a row per
 * invitation with team, role, inviter and expiry, Accept and Decline (after a confirmation),
 * an expired invitation that cannot be accepted, and the error of a failed answer next to its row.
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
const mockToast = { success: jest.fn(), error: jest.fn() }
jest.mock('sonner', () => ({ toast: mockToast }))
jest.mock('@/core/components/ui/alert-dialog', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>
  return {
    AlertDialog: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? <>{children}</> : null),
    AlertDialogContent: Pass, AlertDialogHeader: Pass, AlertDialogFooter: Pass,
    AlertDialogTitle: ({ children }: { children?: React.ReactNode }) => <h2>{children}</h2>,
    AlertDialogDescription: ({ children }: { children?: React.ReactNode }) => <p>{children}</p>,
    AlertDialogCancel: ({ children }: { children?: React.ReactNode }) => <button>{children}</button>,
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

it('shows the error of a failed answer next to its row, in an alert, and keeps the buttons usable', async () => {
  mockAccept.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'HookError', code: 'TEAM_INVITATION_ACCEPT_FAILED', apiCode: 'INVITATION_EXPIRED' }))
  render(<TeamInvitationsForYou />)
  fireEvent.click(screen.getAllByRole('button', { name: /acceptLabel/ })[0])
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe('errors.INVITATION_EXPIRED')
  expect((screen.getAllByRole('button', { name: /acceptLabel/ })[0] as HTMLButtonElement).disabled).toBe(false)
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

it('shows a failed decline next to its row, with the dialog closed', async () => {
  mockDecline.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'HookError', code: 'TEAM_INVITATION_DECLINE_FAILED', apiCode: 'INVITATION_NOT_PENDING' }))
  render(<TeamInvitationsForYou />)
  fireEvent.click(screen.getAllByRole('button', { name: /declineLabel/ })[0])
  fireEvent.click(screen.getByText('invitations.received.declineConfirm'))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe('errors.INVITATION_NOT_PENDING')
  expect(screen.queryByText('invitations.received.declineTitle|Team 1')).toBeNull()
})

it('is a labelled region', () => {
  render(<TeamInvitationsForYou />)
  expect(screen.getByRole('region', { name: /invitations\.received\.title/ })).toBeTruthy()
})
