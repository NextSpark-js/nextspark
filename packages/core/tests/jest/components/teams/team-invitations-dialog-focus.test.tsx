/**
 * The decline dialog of the invitations, with the real AlertDialog (the other test replaces it): closing it with Escape,
 * not only with Cancel, gives the focus back to the button that opened it, and not to the body.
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
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
const invitation = { id: '1', token: 'tok-1', role: 'member', teamName: 'Team 1', inviterName: 'Ana', inviterEmail: 'ana@example.test', expiresAt: new Date(Date.now() + 86400000).toISOString() }
const mockDecline = jest.fn(async (_token: string) => ({}))
jest.mock('@/core/hooks/useTeamInvitations', () => ({
  useTeamInvitations: () => ({ invitations: [invitation], acceptInvitationAsync: jest.fn(), declineInvitationAsync: mockDecline }),
}))

import { TeamInvitationsForYou } from '@/core/components/teams/TeamInvitationsForYou'

it('gives the focus back to the Decline button when Escape closes the dialog', async () => {
  render(<TeamInvitationsForYou />)
  const decline = screen.getByRole('button', { name: /declineLabel/ })
  decline.focus()
  fireEvent.click(decline)
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog.contains(document.activeElement)).toBe(true) // the dialog took the focus

  fireEvent.keyDown(dialog, { key: 'Escape' })

  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(decline))
  expect(mockDecline).not.toHaveBeenCalled()
})
