// How verify-upgrade-183.mjs compares the migration ledgers before and after an upgrade. A ledger row is its identity and
// every column it already had; ids and timestamps are not part of it. A column a later release adds may be filled in:
// `content_hash` (#428) is null or a SHA-256 in hex, and is not compared because the rows from before the upgrade do not
// have it (it is ignored always, also when the row from before has one: revisit if a starting point that already has hashes
// is added). Any other new column, or any change in a column the row had, makes the row differ.

export const LATER_COLUMN = 'content_hash'
const VOLATILE = /^id$|(_at|At)$|^created|^executed|^applied/

/** `table|json` of a ledger row (a `to_jsonb` object), for comparing rows from before and after an upgrade. */
export function ledgerRow(table, row) {
  const kept = { ...row }
  for (const key of Object.keys(kept)) if (VOLATILE.test(key)) delete kept[key]
  if (LATER_COLUMN in kept) {
    const hash = kept[LATER_COLUMN]
    if (hash !== null && !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`${table} has a ${LATER_COLUMN} that is neither null nor a SHA-256: ${JSON.stringify(hash)}`)
    delete kept[LATER_COLUMN]
  }
  return `${table}|${JSON.stringify(Object.fromEntries(Object.entries(kept).sort()))}`
}
