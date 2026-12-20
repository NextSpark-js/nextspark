/**
 * The service transaction of TeamInvitationService.create for the Jest tests that mock the database: the team lock, the
 * seat counts (a team with room) and the insert, which goes to `insert` (the old `mutateWithRLS` mock of the tests).
 */
export function makeInviteTx(insert: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>, state: { teamActive: boolean } = { teamActive: true }) {
  return {
    queryOne: jest.fn(async (sql: string, params: unknown[] = []) => {
      if (/FOR UPDATE/.test(sql)) return state.teamActive ? { ok: 1 } : null
      if (/FROM "subscriptions"/.test(sql)) return null
      if (/COUNT\(\*\)/.test(sql)) return { members: '1', reserved: '0' }
      if (/INSERT INTO "team_invitations"/.test(sql)) return (await insert(sql, params)).rows[0] ?? null
      throw new Error(`unexpected query on the invitation transaction: ${sql}`)
    }),
    commit: jest.fn(async () => undefined),
    rollback: jest.fn(async () => undefined),
  }
}
