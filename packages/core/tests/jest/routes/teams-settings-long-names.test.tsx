/**
 * A team whose name or slug has no spaces (a new account's slug is `team-` and about 24 characters) must not push the
 * role badge and the arrow out of its card on a phone: the text wraps and the badge keeps its size. jsdom has no layout,
 * so the test reads the classes that do it.
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'

const team = { id: 't1', name: 'NombreSinEspaciosNombreSinEspacios', slug: 'team-mxrve6mq-edlf8qik7ib2kcfbor12ytvok0woblkb', description: null, avatarUrl: null }
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ userTeams: [{ team, role: 'owner' }], currentTeam: team, isLoading: false, appRole: 'member' }) }))
jest.mock('@/core/hooks/useTeamsConfig', () => ({ useTeamsConfig: () => ({ mode: 'multi-tenant', canCreate: false, canSwitch: false, canInvite: false }) }))
jest.mock('@/core/components/teams/TeamInvitationsForYou', () => ({ TeamInvitationsForYou: () => null }))
jest.mock('@/core/components/teams/TeamMembersList', () => ({ TeamMembersList: () => null }))
jest.mock('@/core/components/teams/TeamPendingInvitations', () => ({ TeamPendingInvitations: () => null }))
jest.mock('@/core/components/teams/LeaveTeamButton', () => ({ LeaveTeamButton: () => null }))
jest.mock('@/core/components/teams/InlineEditableField', () => ({ InlineEditableField: ({ fieldType }: { fieldType: string }) => <span data-testid={`field-${fieldType}`} /> }))
jest.mock('@/core/components/teams/CreateTeamDialog', () => ({ CreateTeamDialog: () => null }))

import TeamsSettingsPage from '@/core/routes/dashboard/settings/teams/page'

it('lets the name and slug of a team wrap inside its row, and the badge go to the next line when it does not fit', () => {
  render(<TeamsSettingsPage />)
  // [overflow-wrap:anywhere], not break-all: a normal name is not cut in the middle of a word
  expect(screen.getByText(team.name).className).toContain('[overflow-wrap:anywhere]')
  expect(screen.getByText(team.slug).className).toContain('[overflow-wrap:anywhere]')
  expect(screen.getByText(team.slug).className).not.toContain('break-all')
  expect(screen.getByText(team.slug).parentElement?.className).toContain('min-w-0')
  const badgeBox = screen.getByText('roles.owner').parentElement as HTMLElement
  expect(badgeBox.className).toContain('shrink-0')
  const row = screen.getByText(team.slug).closest('button') as HTMLElement
  expect(row.className).toContain('flex-wrap')
  expect(row.className).toContain('sm:flex-nowrap') // wide screens keep the badge on the row
})

it('lets the title of the details shrink, so the name of the team can wrap', () => {
  render(<TeamsSettingsPage />)
  fireEvent.click(screen.getByText(team.slug).closest('button') as HTMLElement)
  expect(screen.getByTestId('field-name').parentElement?.className).toContain('min-w-0')
})
