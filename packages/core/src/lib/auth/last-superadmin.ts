import { queryWithRLS, withServiceTransaction } from '../db'

/** What `guardLastSuperadmin` answers instead of running the write. */
export const LAST_SUPERADMIN = 'LAST_SUPERADMIN' as const

/**
 * SQL condition on "users": a superadmin who can sign in. An account its owner deleted keeps its row, with the email
 * UserService.anonymizeAccount gives it; before #802 it kept the role too.
 */
export const LIVE_SUPERADMIN_SQL = `role = 'superadmin' AND email <> 'deleted+' || id || '@deleted.invalid'`

/**
 * Runs `write` (a demotion, suspension or deletion of `targetId`) in one service transaction, unless `targetId` is the
 * last account with the `superadmin` role: then nothing is written and LAST_SUPERADMIN comes back.
 *
 * The superadmin rows are locked first (`FOR NO KEY UPDATE`), so two requests that each remove one of the last two superadmins
 * run one after the other: the second waits for the first to commit, then no longer counts the account the first one
 * removed, and is refused. The caller authorizes; every db helper `write` calls on the service connection joins the
 * transaction. The lock lets foreign keys through (NO KEY): the removal of a superadmin from a team needs their row while
 * `write` waits for the member row.
 *
 * The deletion of one's own account runs the same rule in its own transaction (UserService.anonymizeAccount).
 */
export async function guardLastSuperadmin<T>(
  targetId: string,
  actorId: string,
  write: () => Promise<T>,
): Promise<T | typeof LAST_SUPERADMIN> {
  return withServiceTransaction(async () => {
    const superadmins = await queryWithRLS<{ id: string }>(
      `SELECT id FROM "users" WHERE ${LIVE_SUPERADMIN_SQL} ORDER BY id FOR NO KEY UPDATE`,
      [],
      actorId,
      { service: true },
    )
    if (superadmins.length <= 1 && superadmins.some((row) => row.id === targetId)) return LAST_SUPERADMIN
    return write()
  })
}
