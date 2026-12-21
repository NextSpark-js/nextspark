/** @jest-environment jsdom */
/** #744: an invite refused because the team is full says so, in the language of the project, not "could not invite". */
import { beforeEach, expect, jest, test } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import esTeams from '../../../src/messages/es/teams.json'
import enTeams from '../../../src/messages/en/teams.json'

const mockToast = { error: jest.fn(), success: jest.fn() }
jest.mock('sonner', () => ({ toast: mockToast }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 't1' }) }))
jest.mock('next-intl', () => {
  const lookup = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], esTeams)
  const t = Object.assign((key: string) => String(lookup(key) ?? key), { has: (key: string) => typeof lookup(key) === 'string' })
  return { useTranslations: () => t }
})

import { InviteMemberDialog } from '@/core/components/teams/InviteMemberDialog'

const refuse = (code: string, error: string) => {
  global.fetch = (async () => new Response(JSON.stringify({ success: false, error, code, details: { limit: 3, members: 1, pendingInvitations: 2 } }), { status: 403 })) as unknown as typeof fetch
}

const invite = async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><InviteMemberDialog open onOpenChange={() => {}} teamId="t1" /></QueryClientProvider>)
  const input = document.querySelector('input[type="email"]') as HTMLInputElement
  fireEvent.change(input, { target: { value: 'a@b.c' } })
  fireEvent.submit(input.closest('form') as HTMLFormElement)
}

beforeEach(() => { mockToast.error.mockReset() })

test('a full team: the toast says there are no free seats', async () => {
  refuse('SEAT_LIMIT_REACHED', 'This team has reached its limit of 3 members')
  await invite()
  await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(esTeams.errors.SEAT_LIMIT_REACHED))
  expect(mockToast.error).not.toHaveBeenCalledWith(esTeams.errors.TEAM_MEMBER_INVITE_FAILED)
})

test('a single-user project: the toast says invitations are not used', async () => {
  refuse('INVITATIONS_DISABLED', 'Invitations are not available in single-user mode')
  await invite()
  await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(esTeams.errors.INVITATIONS_DISABLED))
})

test('the English and Spanish catalogs both carry the texts', () => {
  for (const catalog of [enTeams, esTeams]) {
    expect(typeof catalog.errors.SEAT_LIMIT_REACHED).toBe('string')
    expect(typeof catalog.errors.INVITATIONS_DISABLED).toBe('string')
    expect(typeof catalog.errors.maxTeamsReached).toBe('string')
  }
})
