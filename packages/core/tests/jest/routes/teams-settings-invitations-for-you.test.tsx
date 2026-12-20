/**
 * The teams settings page shows the invitations sent to the user above the teams list, and only where the teams
 * mode admits invitations (not in single-user mode).
 */
import React from 'react'
import { render, screen } from '@testing-library/react'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
let mockCanInvite = true
jest.mock('@/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ userTeams: [], currentTeam: null, isLoading: false, appRole: 'member' }) }))
jest.mock('@/core/hooks/useTeamsConfig', () => ({ useTeamsConfig: () => ({ mode: mockCanInvite ? 'multi-tenant' : 'single-user', canCreate: false, canSwitch: false, canInvite: mockCanInvite }) }))
jest.mock('@/core/components/teams/TeamInvitationsForYou', () => ({ TeamInvitationsForYou: () => <div data-testid="for-you" /> }))
jest.mock('@/core/components/teams/TeamMembersList', () => ({ TeamMembersList: () => null }))
jest.mock('@/core/components/teams/TeamPendingInvitations', () => ({ TeamPendingInvitations: () => null }))
jest.mock('@/core/components/teams/LeaveTeamButton', () => ({ LeaveTeamButton: () => null }))
jest.mock('@/core/components/teams/InlineEditableField', () => ({ InlineEditableField: () => null }))
jest.mock('@/core/components/teams/CreateTeamDialog', () => ({ CreateTeamDialog: () => null }))

import TeamsSettingsPage from '@/core/routes/dashboard/settings/teams/page'

it('shows the invitations for the user where the mode admits invitations, above the teams list', () => {
  mockCanInvite = true
  render(<TeamsSettingsPage />)
  const forYou = screen.getByTestId('for-you')
  const list = screen.getByText('teams.yourTeam')
  expect(forYou.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('does not show them in single-user mode', () => {
  mockCanInvite = false
  render(<TeamsSettingsPage />)
  expect(screen.queryByTestId('for-you')).toBeNull()
})
