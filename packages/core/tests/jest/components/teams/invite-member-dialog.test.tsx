/**
 * The invite dialog names the field "Role" (the invitee's, not "Your Role"), starts on the least privileged role (member,
 * else the lowest the inviter can give) and describes the chosen role instead of repeating its name; the members and
 * pending tables head the name and role columns with "Name" and "Role".
 */
import React from 'react'
import { render, screen } from '@testing-library/react'

const TEXTS: Record<string, string> = {
  'invite.roleLabel': 'Role', 'fields.role': 'Your Role', 'fields.name': 'Team Name', 'members.name': 'Name',
  'roles.admin': 'Admin', 'roles.member': 'Member', 'roles.editor': 'Editor', 'roles.viewer': 'Viewer',
  'roleDescriptions.member': 'Can view team content', 'roleDescriptions.admin': 'Can manage members',
}
jest.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string) => TEXTS[key] ?? key, { has: (key: string) => key in TEXTS }),
  useLocale: () => 'en',
}))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('@/core/hooks/useTeamMembers', () => ({ useTeamMembers: () => ({ inviteMemberAsync: jest.fn(), isInviting: false }) }))
// A select that shows its value, so the starting role can be read
jest.mock('@/core/components/ui/select', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>
  return {
    Select: ({ value, children }: { value: string; children?: React.ReactNode }) => <div data-testid="select" data-value={value}>{children}</div>,
    SelectContent: Pass, SelectItem: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>, SelectTrigger: Pass, SelectValue: () => null,
  }
})

import { InviteMemberDialog } from '@/core/components/teams/InviteMemberDialog'

const open = (currentUserRole: string) => render(<InviteMemberDialog open onOpenChange={() => undefined} currentUserRole={currentUserRole as never} />)

it('labels the field "Role" and starts on member, even when an owner can give admin', () => {
  open('owner')
  expect(screen.getByText('Role')).toBeTruthy()
  expect(screen.queryByText('Your Role')).toBeNull()
  expect(screen.getByTestId('select').getAttribute('data-value')).toBe('member')
  expect(screen.getByText('Can view team content')).toBeTruthy()
})

it('shows no description under the selector for a role without one, and does not repeat the role name', () => {
  delete TEXTS['roleDescriptions.member']
  const { container } = open('owner')
  expect(container.ownerDocument.querySelector('[data-cy="member-role-description"]')).toBeNull()
  expect(screen.getAllByText('Member')).toHaveLength(1) // the option only
})
