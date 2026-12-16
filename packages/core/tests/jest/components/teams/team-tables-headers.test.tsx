/**
 * The pending invitations table heads its role column "Role" (the invited role, not "Your Role").
 */
import React from 'react'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const TEXTS: Record<string, string> = { 'invite.roleLabel': 'Role', 'fields.role': 'Your Role', 'fields.email': 'Email Address', 'invitations.invitedBy': 'Invited by', 'invitations.expiresAt': 'Expires', 'invitations.pending': 'Pending', 'roles.member': 'Member', 'invitations.cancel': 'Cancel Invitation' }
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => TEXTS[key] ?? key, useLocale: () => 'en' }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('@/core/hooks/useTeamMembers', () => ({ useTeamMembers: () => ({ members: [] }) }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => ({ appRole: 'developer' }) }))
jest.mock('@/core/lib/permissions/app-role-bypass', () => ({ hasTeamPermission: () => true }))

import { TeamPendingInvitations } from '@/core/components/teams/TeamPendingInvitations'

it('heads the role column "Role"', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [{ id: 'i1', email: 'a@example.test', role: 'member', inviterName: 'Ana', inviterEmail: 'ana@example.test', expiresAt: new Date(Date.now() + 86400000).toISOString() }] }) }) as never
  render(<QueryClientProvider client={new QueryClient()}><TeamPendingInvitations teamId="t1" /></QueryClientProvider>)
  expect(await screen.findByText('Invited by')).toBeTruthy()
  expect(screen.getByRole('columnheader', { name: 'Role' })).toBeTruthy()
  expect(screen.queryByText('Your Role')).toBeNull()
})

// Below 640 px the rows stack with CSS alone (same markup): the semantics are kept by explicit roles, the head row stays
// for screen readers, and who invited, the expiry and the cancel button have a caption or a name of their own.
it('stacks on the phone with the table semantics kept and the invited by, expiry and cancel cells captioned', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [{ id: 'i1', email: 'a@example.test', role: 'member', inviterName: 'Ana', inviterEmail: 'ana@example.test', expiresAt: new Date(Date.now() + 86400000).toISOString() }] }) }) as never
  const { container } = render(<QueryClientProvider client={new QueryClient()}><TeamPendingInvitations teamId="t1" /></QueryClientProvider>)
  await screen.findByRole('table')
  expect(container.querySelector('thead')!.className).toContain('max-sm:sr-only')
  expect(container.querySelector('tbody')!.className).toContain('max-sm:block')
  const row = container.querySelector('[data-cy="invitation-row-i1"]')!
  expect(row.className).toContain('max-sm:flex-wrap')
  expect(row.getAttribute('role')).toBe('row')
  const captioned = Array.from(row.querySelectorAll('td[data-label]'))
  expect(captioned.map(td => td.getAttribute('data-label'))).toEqual(['Invited by:', 'Expires:'])
  for (const td of captioned) expect(td.className).toContain('before:content-[attr(data-label)]')
  expect(screen.getByRole('button', { name: 'Cancel Invitation' })).toBeTruthy()
})
