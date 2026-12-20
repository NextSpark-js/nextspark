/**
 * Whether the roles the policies are written to exist, and whether nextspark_app can use the privileges of
 * `authenticated`. Migration 001 creates authenticated, anon and service_role; 022 creates nextspark_app.
 * Every policy is written TO authenticated, so a nextspark_app that is not a member (022 skips the GRANT when the
 * migration role has no CREATEROLE) gets none of them: /api/v1/users/me answers 404 USER_NOT_FOUND, lists come back
 * empty and api_audit_log writes fail with 42501.
 * `nextspark doctor` runs this file. It only reads pg_roles and the catalog; any role can run it.
 *
 *   node check-app-role.mjs   (DATABASE_URL in the environment)
 *   first line: the report; when something is missing, the second line is what to run.
 *   exit 0: nothing to say; 1: nextspark_app is not a member (the second line is the statement); 2: no DATABASE_URL;
 *   3: the roles could not be read; 4: roles or policies are missing (the second line says what to do).
 *   It only warns about what is missing, never about whether the connection works.
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { scriptClient } from './ssl-config.mjs'

// "migrated": the schema of core (its `users` table) is there and either its ledger or a policy of authenticated is.
// `_migrations` alone is not enough: the runner creates it before the first migration runs. Tables and policies are
// counted where `users` is, not in the first schema of the search_path, which may be the project's own.
export const APP_ROLE_SQL = `
  SELECT a.oid IS NOT NULL AS "hasAppRole", u.oid IS NOT NULL AS "hasAuthenticated",
         an.oid IS NOT NULL AS "hasAnon", sr.oid IS NOT NULL AS "hasServiceRole",
         CASE WHEN a.oid IS NOT NULL AND u.oid IS NOT NULL THEN pg_has_role(a.oid, u.oid, 'USAGE') END AS usage,
         CASE WHEN a.oid IS NOT NULL AND u.oid IS NOT NULL THEN pg_has_role(a.oid, u.oid, 'MEMBER') END AS member,
         a.rolinherit AS inherit,
         s.users IS NOT NULL AND (to_regclass('_migrations') IS NOT NULL OR s.policies > 0) AS migrated,
         coalesce(s.rls, 0) AS "rlsTables", coalesce(s.policies, 0) AS policies,
         current_setting('server_version_num')::int AS version
  FROM (SELECT 1) one
  LEFT JOIN pg_roles a ON a.rolname = 'nextspark_app'
  LEFT JOIN pg_roles u ON u.rolname = 'authenticated'
  LEFT JOIN pg_roles an ON an.rolname = 'anon'
  LEFT JOIN pg_roles sr ON sr.rolname = 'service_role'
  LEFT JOIN LATERAL (
    SELECT to_regclass('users') AS users,
      (SELECT count(*) FROM pg_class c WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
         AND c.relnamespace = (SELECT relnamespace FROM pg_class WHERE oid = to_regclass('users')))::int AS rls,
      (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
         WHERE u.oid = ANY(p.polroles) AND c.relnamespace = (SELECT relnamespace FROM pg_class WHERE oid = to_regclass('users')))::int AS policies
  ) s ON true`

/** The statement that makes nextspark_app a member of authenticated that inherits it. */
function membershipStatement({ version, member, inherit }) {
  // from PostgreSQL 16 the INHERIT option belongs to the membership; before, to the role
  if (version >= 160000) return 'GRANT authenticated TO nextspark_app WITH INHERIT TRUE;'
  // 022 creates the role NOINHERIT: the GRANT alone leaves the policies not applying
  return [member ? '' : 'GRANT authenticated TO nextspark_app;', inherit ? '' : 'ALTER ROLE nextspark_app INHERIT;'].filter(Boolean).join(' ')
}

/**
 * { status: 'ok' | 'missing' | 'roles', message, fix? } for the row of APP_ROLE_SQL.
 *
 * Only what the policies need counts: 001 creates service_role and nothing uses it, and without nextspark_app the
 * application connects as another role (the owner, or one that is a member of authenticated), so neither is reported
 * on a migrated database. A database that works gets no warning.
 */
export function appRoleReport(row) {
  // First, as it always was: a role that is there and not a member is the cause that dump or db:migrate cannot fix
  // (pg_dump leaves memberships out), so it is said before anything that is missing
  if (row.hasAppRole && row.hasAuthenticated && !row.usage) {
    return {
      status: 'missing',
      message: `nextspark_app is not a member of authenticated that inherits it: the policies written TO authenticated do not apply to it (users/me answers 404 USER_NOT_FOUND, lists come back empty, api_audit_log writes fail with 42501)`,
      fix: membershipStatement(row),
    }
  }
  const missing = [['authenticated', row.hasAuthenticated], ['anon', row.hasAnon], ['service_role', row.hasServiceRole], ['nextspark_app', row.hasAppRole]]
    .filter(([, present]) => !present).map(([name]) => name)
  if (!row.migrated) {
    if (missing.length) {
      return { status: 'roles', message: `Missing roles: ${missing.join(', ')}. This database is not migrated yet`, fix: 'Run `pnpm db:migrate`: migration 001 creates authenticated, anon and service_role, and 022 creates nextspark_app' }
    }
  } else {
    // roles cannot be dropped while policies name them, so this is a dump restored into a cluster without them
    const roles = missing.filter(name => name === 'authenticated' || name === 'anon')
    const noPolicies = row.rlsTables > 0 && row.policies === 0
    if (roles.length || noPolicies) {
      const create = roles.concat(row.hasAppRole ? [] : ['nextspark_app'])
        .map(name => name === 'nextspark_app' ? 'CREATE ROLE nextspark_app NOLOGIN NOINHERIT;' : `CREATE ROLE ${name};`)
      return {
        status: 'roles',
        message: [roles.length && `Missing roles: ${roles.join(', ')}`, noPolicies && `${row.rlsTables} table(s) have row-level security and no policy written TO authenticated`]
          .filter(Boolean).join('. ') + '. A dump restored into a cluster without the roles loses the policies that name them',
        fix: `As a superuser, ${create.length ? `create the roles (${create.join(' ')}) and ` : ''}restore the dump again into a new database: creating the roles alone does not bring the policies back, and \`pnpm db:migrate\` does not run migrations 001 and 022 again`,
      }
    }
  }
  return { status: 'ok', message: row.usage ? 'nextspark_app inherits the policies of authenticated' : 'Nothing to check: nextspark_app or authenticated is not there' }
}

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.log('DATABASE_URL is not set')
    return 2
  }
  let client
  try {
    // inside the try: a URL that cannot be parsed is "could not check" (exit 3), never "not a member" (exit 1)
    client = scriptClient(url, { connectionTimeoutMillis: 10000 })
    await client.connect()
    const report = appRoleReport((await client.query(APP_ROLE_SQL)).rows[0])
    console.log(report.message)
    if (report.fix) console.log(report.fix)
    return { ok: 0, missing: 1, roles: 4 }[report.status]
  } catch (error) {
    // never the URL: it holds the password
    console.log(`Could not read the roles: ${error.message}`)
    return 3
  } finally {
    await client?.end().catch(() => {})
  }
}

// run directly, also through a symlink (a project's node_modules/@nextsparkjs/core under pnpm)
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main()
}
