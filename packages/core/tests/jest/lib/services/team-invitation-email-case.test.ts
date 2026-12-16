/**
 * Creating an invitation stores the address in lower case and looks it up without regard to case; two invitations to
 * one address at once leave one invitation and answer the other with INVITATION_EXISTS.
 */
const mockQueryOneWithRLS = jest.fn()
const mockMutateWithRLS = jest.fn()

jest.mock('@/core/lib/db', () => ({
  queryOneWithRLS: (...args: unknown[]) => mockQueryOneWithRLS(...args),
  mutateWithRLS: (...args: unknown[]) => mockMutateWithRLS(...args),
}))
jest.mock('@/core/lib/api/rate-limit', () => ({ checkRateLimit: () => ({ allowed: true, resetTime: 0 }) }))
jest.mock('@/core/lib/services/membership.service', () => ({
  MembershipService: {
    get: jest.fn().mockResolvedValue({ role: 'owner', canPerformAction: () => ({ allowed: true }) }),
  },
}))
jest.mock('@/core/lib/email/factory', () => ({ EmailFactory: { getInstance: () => ({ send: jest.fn().mockResolvedValue({ success: true }) }) } }))
jest.mock('@/core/lib/email/send', () => ({ sendTeamInvitationEmail: jest.fn().mockResolvedValue({ subject: 's', html: 'h' }) }))

import { TeamInvitationService } from '@/core/lib/services/team-invitation.service'

const params = {
  teamId: 'team-1',
  actor: { id: 'owner-1', email: 'o@example.test' },
  input: { email: '  New@Example.TEST ', role: 'member' },
}

beforeEach(() => {
  jest.clearAllMocks()
  mockQueryOneWithRLS.mockImplementation(async (sql: string) => (sql.includes('FROM "teams"') ? { id: 'team-1', name: 'Acme' } : null))
})

test('the address is looked up with lower() and stored without capitals or spaces', async () => {
  mockMutateWithRLS.mockResolvedValue({ rows: [{ id: 'inv-1', token: 't' }], rowCount: 1 })

  await TeamInvitationService.create(params)

  const lookups = mockQueryOneWithRLS.mock.calls.filter(([sql]) => /"users"|"team_invitations"/.test(String(sql)))
  expect(lookups).toHaveLength(2)
  for (const [sql, values] of lookups) {
    expect(String(sql)).toMatch(/lower\(email\) = \$/)
    expect(values).toContain('new@example.test')
  }
  expect(mockMutateWithRLS.mock.calls[0][1][1]).toBe('new@example.test')
})

test('a second invitation to the same address at the same moment is INVITATION_EXISTS, not an error', async () => {
  mockMutateWithRLS.mockRejectedValue(Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }))

  const result = await TeamInvitationService.create(params)

  expect(result).toMatchObject({ success: false, status: 409, code: 'INVITATION_EXISTS' })
})

test('another error of the insert is not turned into INVITATION_EXISTS', async () => {
  mockMutateWithRLS.mockRejectedValue(Object.assign(new Error('boom'), { code: '08006' }))
  await expect(TeamInvitationService.create(params)).rejects.toThrow('boom')
})
