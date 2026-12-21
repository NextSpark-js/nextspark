/**
 * Creating an invitation for a team that was deleted meanwhile (#314): no pending row is left behind.
 */
const mockQueryWithRLS = jest.fn()
const mockQueryOneWithRLS = jest.fn()
const mockMutateWithRLS = jest.fn()
const mockState = { teamActive: true }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mockTx = require('./_invite-tx').makeInviteTx((...args: unknown[]) => mockMutateWithRLS(...args), mockState)

jest.mock('@/core/lib/db', () => ({
  queryWithRLS: (...args: unknown[]) => mockQueryWithRLS(...args),
  queryOneWithRLS: (...args: unknown[]) => mockQueryOneWithRLS(...args),
  mutateWithRLS: (...args: unknown[]) => mockMutateWithRLS(...args),
  getServiceTransactionClient: async () => mockTx,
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
  input: { email: 'new@example.test', role: 'member' },
}

beforeEach(() => {
  jest.clearAllMocks()
  mockState.teamActive = true
  mockQueryWithRLS.mockResolvedValue([])
  mockQueryOneWithRLS.mockImplementation(async (sql: string) => (sql.includes('FROM "teams"') ? { id: 'team-1', name: 'Acme' } : null))
})

test('inserts only into an active team, under a row lock, and answers 404 when the team was deleted meanwhile', async () => {
  mockState.teamActive = false

  const result = await TeamInvitationService.create(params)

  expect(result).toMatchObject({ success: false, status: 404, code: 'TEAM_NOT_FOUND' })
  expect(String(mockTx.queryOne.mock.calls[0][0])).toMatch(/"deletedAt" IS NULL FOR UPDATE/)
  expect(mockMutateWithRLS).not.toHaveBeenCalled()
  expect(mockTx.rollback).toHaveBeenCalled()
})

test('an active team gets its invitation', async () => {
  mockMutateWithRLS.mockResolvedValue({ rows: [{ id: 'inv-1', token: 't' }], rowCount: 1 })

  const result = await TeamInvitationService.create(params)

  expect(result).toMatchObject({ success: true })
  expect(JSON.stringify(result)).not.toContain('token')
})
