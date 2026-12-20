/** @jest-environment jsdom */
/** #722 - a failed role change or removal shows a Spanish toast (both were silent), with the API's reason when it has one. */
import React from 'react'
import { beforeEach, expect, jest, test } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react'
import esTeams from '../../../src/messages/es/teams.json'

const mockToast = { error: jest.fn(), success: jest.fn() }
jest.mock('sonner', () => ({ toast: mockToast }))
jest.mock('next-intl', () => {
  const lookup = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], esTeams)
  const t = Object.assign((key: string) => String(lookup(key) ?? key), { has: (key: string) => typeof lookup(key) === 'string' })
  return { useTranslations: () => t, useLocale: () => 'es' }
})
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'owner1' } }) }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ team: { id: 't1' }, teamId: 't1' }) }))
jest.mock('@/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ appRole: 'member' }), useOptionalTeamContext: () => undefined }))
jest.mock('@/core/components/teams/InviteMemberDialog', () => ({ InviteMemberDialog: () => null }))
// Menus render their items inline
jest.mock('@/core/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>
  return {
    DropdownMenu: Pass, DropdownMenuTrigger: Pass, DropdownMenuContent: Pass,
    DropdownMenuItem: ({ children, onClick, ...rest }: { children?: React.ReactNode; onClick?: () => void; 'data-cy'?: string }) => <button data-cy={rest['data-cy']} onClick={onClick}>{children}</button>,
  }
})

// The mutations as the hook gives them: `mutate(variables, { onError })`, failing with what the hook throws for a 403
import { hookError } from '@/core/hooks/hook-error'
const failure = (code: 'TEAM_MEMBER_ROLE_UPDATE_FAILED' | 'TEAM_MEMBER_REMOVE_FAILED', apiCode?: string) => hookError(code, 'English', { status: 403, serverMessage: 'English text', apiCode })
let mockApiCode: string | undefined
jest.mock('@/core/hooks/useTeamMembers', () => ({
  useTeamMembers: () => ({
    members: [
      { id: 'm1', userId: 'owner1', role: 'owner', joinedAt: '2026-01-01T00:00:00Z', user: { name: 'Owner', email: 'o@x.y' } },
      { id: 'm2', userId: 'u2', role: 'member', joinedAt: '2026-01-02T00:00:00Z', user: { name: 'Member', email: 'm@x.y' } },
    ],
    isLoading: false,
    updateMemberRole: (_vars: unknown, options?: { onError?: (error: unknown) => void }) => options?.onError?.(failure('TEAM_MEMBER_ROLE_UPDATE_FAILED', mockApiCode)),
    removeMember: (_id: string, options?: { onError?: (error: unknown) => void }) => options?.onError?.(failure('TEAM_MEMBER_REMOVE_FAILED', mockApiCode)),
    transferOwnershipAsync: jest.fn(),
    isTransferringOwnership: false,
  }),
}))

import { TeamMembersList } from '@/core/components/teams/TeamMembersList'

beforeEach(() => { mockToast.error.mockReset(); mockApiCode = undefined })

test('a failed role change shows the generic Spanish text of the operation', async () => {
  render(<TeamMembersList />)
  fireEvent.click(await waitFor(() => { const item = document.querySelector('[data-cy="make-admin-action"]'); if (!item) throw new Error('no item'); return item as HTMLElement }))
  expect(mockToast.error).toHaveBeenCalledWith(esTeams.errors.TEAM_MEMBER_ROLE_UPDATE_FAILED)
})

test('a failed removal shows its Spanish text, and the reason when the catalog has one', async () => {
  render(<TeamMembersList />)
  fireEvent.click(document.querySelector('[data-cy="remove-member-action"]') as HTMLElement)
  expect(mockToast.error).toHaveBeenCalledWith(esTeams.errors.TEAM_MEMBER_REMOVE_FAILED)
  mockApiCode = 'FORBIDDEN'
  fireEvent.click(document.querySelector('[data-cy="remove-member-action"]') as HTMLElement)
  await waitFor(() => expect(mockToast.error).toHaveBeenLastCalledWith(esTeams.errors.FORBIDDEN))
})
