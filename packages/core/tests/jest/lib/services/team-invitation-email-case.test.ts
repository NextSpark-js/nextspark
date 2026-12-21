/**
 * Creating an invitation stores the address in lower case and looks it up without regard to case; two invitations to
 * one address at once leave one invitation and answer the other with INVITATION_EXISTS.
 */
const mockQueryWithRLS = jest.fn()
const mockQueryOneWithRLS = jest.fn()
const mockMutateWithRLS = jest.fn()
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mockTx = require('./_invite-tx').makeInviteTx((...args: unknown[]) => mockMutateWithRLS(...args))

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
const mockSendEmail = jest.fn().mockResolvedValue({ subject: 's', html: 'h' })
jest.mock('@/core/lib/email/send', () => ({ sendTeamInvitationEmail: (...args: unknown[]) => mockSendEmail(...args) }))
jest.mock('@/core/lib/config', () => ({
  ...jest.requireActual('@/core/lib/config'),
  I18N_CONFIG: { defaultLocale: 'en', supportedLocales: ['en', 'es'] },
}))

import { TeamInvitationService } from '@/core/lib/services/team-invitation.service'

const params = {
  teamId: 'team-1',
  actor: { id: 'owner-1', email: 'o@example.test' },
  input: { email: '  New@Example.TEST ', role: 'member' },
}

beforeEach(() => {
  jest.clearAllMocks()
  mockQueryWithRLS.mockResolvedValue([])
  mockQueryOneWithRLS.mockImplementation(async (sql: string) => (sql.includes('FROM "teams"') ? { id: 'team-1', name: 'Acme' } : null))
})

test('the address is looked up with lower() and stored without capitals or spaces', async () => {
  mockMutateWithRLS.mockResolvedValue({ rows: [{ id: 'inv-1', token: 't' }], rowCount: 1 })

  await TeamInvitationService.create(params)

  const lookups = [...mockQueryWithRLS.mock.calls, ...mockQueryOneWithRLS.mock.calls].filter(([sql]) => /"users"|"team_invitations"/.test(String(sql)))
  expect(lookups).toHaveLength(2)
  for (const [sql, values] of lookups) {
    expect(String(sql)).toMatch(/lower\(email\) = \$/)
    expect(values).toContain('new@example.test')
  }
  expect(mockMutateWithRLS.mock.calls[0][1][1]).toBe('new@example.test')
})

test('a second invitation to the same address at the same moment is INVITATION_EXISTS, not an error', async () => {
  mockMutateWithRLS.mockRejectedValue(Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505', constraint: 'idx_unique_pending_invitation' }))

  const result = await TeamInvitationService.create(params)

  expect(result).toMatchObject({ success: false, status: 409, code: 'INVITATION_EXISTS' })
})

test('a unique violation of another constraint is not turned into INVITATION_EXISTS', async () => {
  mockMutateWithRLS.mockRejectedValue(Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505', constraint: 'team_invitations_token_key' }))
  await expect(TeamInvitationService.create(params)).rejects.toThrow('duplicate key')
})

test('another error of the insert is not turned into INVITATION_EXISTS', async () => {
  mockMutateWithRLS.mockRejectedValue(Object.assign(new Error('boom'), { code: '08006' }))
  await expect(TeamInvitationService.create(params)).rejects.toThrow('boom')
})

// The invitation email is written in the invitee's language when they have an account, else the inviter's, else the
// default one, among the supported languages; the accounts are read together in one query.
describe('the language of the invitation email', () => {
  const people = (invitee: string | null | undefined, inviter: string | null | undefined) => {
    const rows = [{ id: 'owner-1', email: 'o@example.test', language: inviter }]
    if (invitee !== undefined) rows.push({ id: 'user-2', email: 'new@example.test', language: invitee })
    return rows
  }
  const localeOf = async (rows: unknown[]) => {
    mockQueryWithRLS.mockResolvedValue(rows)
    mockMutateWithRLS.mockResolvedValue({ rows: [{ id: 'inv-1', token: 't' }], rowCount: 1 })
    await TeamInvitationService.create(params)
    return mockSendEmail.mock.calls[0][1]
  }

  it("uses the invitee's language when they have an account, whatever the inviter's", async () => {
    expect(await localeOf(people('es', 'en'))).toBe('es')
  })

  it("uses the inviter's language when the invitee has no account or no supported language", async () => {
    expect(await localeOf(people(undefined, 'es'))).toBe('es')
    mockSendEmail.mockClear()
    expect(await localeOf(people('xx', 'es'))).toBe('es')
    mockSendEmail.mockClear()
    expect(await localeOf(people(null, 'es'))).toBe('es')
  })

  it('uses the default language when neither has a supported one, and reads the accounts once', async () => {
    expect(await localeOf(people('xx', null))).toBe('en')
    expect(mockQueryWithRLS).toHaveBeenCalledTimes(1)
  })
})

// The "expires in" of the email is the number of days written in the language of the email
describe('the expiry written in the email', () => {
  const expiresIn = async (language: string) => {
    mockQueryWithRLS.mockResolvedValue([{ id: 'owner-1', email: 'o@example.test', language }])
    mockMutateWithRLS.mockResolvedValue({ rows: [{ id: 'inv-1', token: 't' }], rowCount: 1 })
    await TeamInvitationService.create(params)
    return mockSendEmail.mock.calls[0][0].expiresIn
  }

  it('says 7 days in English and 7 días in Spanish', async () => {
    expect(await expiresIn('en')).toBe('7 days')
    mockSendEmail.mockClear()
    expect(await expiresIn('es')).toBe('7 días')
  })
})
