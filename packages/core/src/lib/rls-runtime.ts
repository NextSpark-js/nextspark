/**
 * Whether the role DATABASE_URL connects as is subject to row-level security. RLS is skipped for a superuser, for a
 * role with BYPASSRLS and for the owner of a table (unless the table has FORCE ROW LEVEL SECURITY), and the default
 * setup connects as the owner until the `nextspark_app` cutover (docs/10-backend/03-rls-policies.md).
 *
 * The same query and verdict live in scripts/db/check-rls-runtime.mjs, which `nextspark doctor` runs.
 */

export interface RlsRuntimeRow {
  role: string
  superuser: boolean
  bypassRls: boolean
  /** RLS-enabled tables of the current schema that the role owns, directly or through an inherited role, and that do not FORCE row-level security */
  ownedTables: number
  /** RLS-enabled tables in the current schema */
  rlsTables: number
}

export type RlsRuntimeVerdict = 'enforced' | 'bypassed' | 'unknown'

type Run = (sql: string) => Promise<{ rows: RlsRuntimeRow[] }>

export const RLS_RUNTIME_SQL = `
  SELECT r.rolname AS role, r.rolsuper AS superuser, r.rolbypassrls AS "bypassRls",
         count(c.oid) FILTER (WHERE pg_has_role(r.oid, c.relowner, 'USAGE') AND NOT c.relforcerowsecurity)::int AS "ownedTables",
         count(c.oid)::int AS "rlsTables"
  FROM pg_roles r
  LEFT JOIN pg_class c ON c.relkind IN ('r', 'p') AND c.relrowsecurity AND c.relnamespace = to_regnamespace(current_schema())
  WHERE r.rolname = current_user
  GROUP BY r.oid, r.rolname, r.rolsuper, r.rolbypassrls`

/** No RLS-enabled table means the migrations have not run: nothing to judge. */
export function rlsRuntimeVerdict(row: RlsRuntimeRow): RlsRuntimeVerdict {
  if (row.rlsTables === 0) return 'unknown'
  return row.superuser || row.bypassRls || row.ownedTables > 0 ? 'bypassed' : 'enforced'
}

export async function readRlsRuntime(run: Run): Promise<RlsRuntimeRow | null> {
  return (await run(RLS_RUNTIME_SQL)).rows[0] ?? null
}

export function rlsBypassReason(row: RlsRuntimeRow): string {
  return [
    row.superuser && 'is a superuser',
    row.bypassRls && 'has BYPASSRLS',
    row.ownedTables > 0 && `owns ${row.ownedTables} of the tables with row-level security`,
  ].filter(Boolean).join(', ')
}

/** `true` accepts, in this environment, that the policies of the database are not applied. */
export const ALLOW_RLS_BYPASS_ENV = 'NEXTSPARK_ALLOW_RLS_BYPASS'

/** How long the start waits for the answer. A database slower than this, or down, does not hold the server. */
export const RLS_CHECK_WAIT_MS = 3_000

// On globalThis: Next bundles this module separately for instrumentation and for the routes.
const WARNED = Symbol.for('nextspark.rlsBypassWarned')

/**
 * At production server start, one error when the role of DATABASE_URL skips RLS, and one warning when it does not and
 * DATABASE_SERVICE_URL is not set (#492). Resolves to true when the server must not start: the role skips RLS, the
 * project sets `security.requireRls` (`required`) and the environment does not accept it (#758). It never throws, and
 * says nothing when there is no database, no permission to read the catalogs, or the role is subject to RLS.
 * `run` is for tests; by default it uses the app pool.
 */
export async function logRlsBypassAtStartup(run?: Run, env: NodeJS.ProcessEnv = process.env, required = false): Promise<boolean> {
  const state = globalThis as Record<symbol, unknown>
  if (state[WARNED] || env.NODE_ENV !== 'production' || env.NEXT_PHASE === 'phase-production-build' || !env.DATABASE_URL) return false
  state[WARNED] = true
  try {
    const query = run ?? ((sql: string) => import('./db').then(({ pool }) => pool.query(sql) as unknown as ReturnType<Run>))
    const row = await readRlsRuntime(query)
    if (!row) return false
    const verdict = rlsRuntimeVerdict(row)
    // RLS applies to the app role, so the auth lookups need the service connection: without DATABASE_SERVICE_URL the
    // first sign-in answers 401 INVALID_EMAIL_OR_PASSWORD. Same query, no second one; the variable's name, never a URL (#492)
    if (verdict === 'enforced') {
      if (!env.DATABASE_SERVICE_URL?.trim()) {
        console.warn(
          `[rls] The role DATABASE_URL connects as (${row.role}) is subject to row-level security, and DATABASE_SERVICE_URL is not set: ` +
            'sign-in fails with 401 INVALID_EMAIL_OR_PASSWORD because the auth lookups need a role that skips RLS. Set DATABASE_SERVICE_URL ' +
            'to the owner or a BYPASSRLS role: see docs/10-backend/03-rls-policies.md ("Runtime role + cutover"), and check with `nextspark doctor`.'
        )
      }
      return false
    }
    if (verdict !== 'bypassed') return false
    const accepted = env[ALLOW_RLS_BYPASS_ENV]?.trim() === 'true'
    const refused = required && !accepted
    console[accepted ? 'warn' : 'error'](
      `[rls] The role DATABASE_URL connects as (${row.role}) ${rlsBypassReason(row)}, so row-level security is not applied ` +
        'to the application\'s queries. Connect as nextspark_app: see docs/10-backend/03-rls-policies.md ("Runtime role + cutover"), ' +
        'and check with `nextspark doctor`.' +
        (refused ? ` security.requireRls is set in config/app.config.ts: the server will not start. To accept it in this environment, set ${ALLOW_RLS_BYPASS_ENV}=true.` : '')
    )
    return refused
  } catch {
    // no database, or no read access to the catalogs: nothing to say
    return false
  }
}
