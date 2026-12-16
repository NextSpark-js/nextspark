/**
 * The pending invitations table heads its role column "Role" (the invited role, not "Your Role").
 */
import React from 'react'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const TEXTS: Record<string, string> = { 'invite.roleLabel': 'Role', 'fields.role': 'Your Role', 'fields.email': 'Email Address', 'invitations.invitedBy': 'Invited by', 'invitations.expiresAt': 'Expires', 'invitations.pending': 'Pending', 'roles.member': 'Member' }
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => TEXTS[key] ?? key, useLocale: () => 'en' }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('@/core/hooks/useTeamMembers', () => ({ useTeamMembers: () => ({ members: [] }) }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => ({ appRole: 'member' }) }))

import { TeamPendingInvitations } from '@/core/components/teams/TeamPendingInvitations'

it('heads the role column "Role"', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [{ id: 'i1', email: 'a@example.test', role: 'member', inviterName: 'Ana', inviterEmail: 'ana@example.test', expiresAt: new Date(Date.now() + 86400000).toISOString() }] }) }) as never
  render(<QueryClientProvider client={new QueryClient()}><TeamPendingInvitations teamId="t1" /></QueryClientProvider>)
  expect(await screen.findByText('Invited by')).toBeTruthy()
  expect(screen.getByRole('columnheader', { name: 'Role' })).toBeTruthy()
  expect(screen.queryByText('Your Role')).toBeNull()
})
