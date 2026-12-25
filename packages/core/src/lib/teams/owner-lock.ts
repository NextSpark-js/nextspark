/**
 * Holds the account that is about to own a team, so it cannot be deleted until the transaction ends, and refuses one
 * that is already deleted (#788). Call it before every write of `teams."ownerId"`, in the same transaction.
 *
 * It is the row lock the foreign key takes anyway, so creations do not wait for each other: only
 * UserService.anonymizeAccount, which locks the row FOR UPDATE, waits for them and they for it.
 *
 * @throws an Error with `.code === 'ACCOUNT_DELETED'` when the account is deleted or does not exist
 */
export async function lockTeamOwner(
  tx: { query: <T>(sql: string, params: unknown[]) => Promise<T[]> },
  userId: string
): Promise<void> {
  const [user] = await tx.query<{ id: string }>(
    `SELECT id FROM "users" WHERE id = $1 AND email <> 'deleted+' || id || '@deleted.invalid' FOR KEY SHARE`,
    [userId]
  )
  if (!user) throw Object.assign(new Error('User not found'), { code: 'ACCOUNT_DELETED' })
}
