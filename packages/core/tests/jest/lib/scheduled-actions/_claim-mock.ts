/**
 * The processor claims rows with one UPDATE ... RETURNING (mutateWithRLS) and recovers expired leases with another.
 * These helpers make a mocked mutateWithRLS answer the claim with `rows`, the recovery with nothing recovered, and
 * every other write (lease renewal, completed, failed, rescheduled) with one row affected.
 */
type Mock = jest.Mock

export const isClaimSql = (sql: unknown) => typeof sql === 'string' && sql.includes('WHERE sa.id IN')
export const isReapSql = (sql: unknown) => typeof sql === 'string' && sql.includes('Lease expired while running')

export function mockClaim(mutate: Mock, rows: unknown[] | Error): void {
  mutate.mockImplementation(async (sql: unknown) => {
    if (isClaimSql(sql)) {
      if (rows instanceof Error) throw rows
      return { rows, rowCount: rows.length }
    }
    return { rows: [], rowCount: isReapSql(sql) ? 0 : 1 }
  })
}

export const claimCall = (mutate: Mock) => mutate.mock.calls.find(call => isClaimSql(call[0]))
