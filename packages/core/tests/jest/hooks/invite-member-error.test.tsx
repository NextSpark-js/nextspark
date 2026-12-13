/** @jest-environment jsdom */
/** #722 - a failed invite shows the Spanish text in a Spanish project (and the English one otherwise). */
import { beforeEach, expect, jest, test } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import esTeams from '../../../src/messages/es/teams.json'

const mockToast = { error: jest.fn(), success: jest.fn() }
jest.mock('sonner', () => ({ toast: mockToast }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 't1' }) }))
jest.mock('next-intl', () => {
  const lookup = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], esTeams)
  const t = Object.assign((key: string) => String(lookup(key) ?? key), { has: (key: string) => typeof lookup(key) === 'string' })
  return { useTranslations: () => t }
})

import { InviteMemberDialog } from '@/core/components/teams/InviteMemberDialog'

beforeEach(() => {
  mockToast.error.mockReset()
  // The body the API sends for a person who is already a member (createApiError)
  global.fetch = (async () => new Response(JSON.stringify({ success: false, error: 'User is already a member of this team', code: 'ALREADY_MEMBER' }), { status: 409 })) as unknown as typeof fetch
})

test('the toast of a failed invite is Spanish', async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><InviteMemberDialog open onOpenChange={() => {}} teamId="t1" /></QueryClientProvider>)
  const input = document.querySelector('input[type="email"]') as HTMLInputElement
  fireEvent.change(input, { target: { value: 'a@b.c' } })
  fireEvent.submit(input.closest('form') as HTMLFormElement)
  await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('Esta persona ya es miembro del equipo'))
})
