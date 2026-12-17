/**
 * #393: nextspark_app has to inherit `authenticated`, because every policy is written TO authenticated. When the
 * migration role cannot run the GRANT (no CREATEROLE, nextspark_app already there), 022 warns and goes on:
 * - scripts/db/check-app-role.mjs (what `nextspark doctor` runs) exits 1 with the exact statement while the
 *   membership is missing, exits 0 once it is granted, and names the roles or policies a database lacks (exit 4,
 *   a warning only), with what to run; a missing membership is said first, whatever else is missing;
 * - db:migrate repeats the warning as a summary after "All migrations completed", and prints no summary on a
 *   cluster where the grant was in place.
 *
 * Starts a throwaway cluster with initdb and pg_ctl on a free port; skipped when they are not on the PATH.
 */
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { HAS_POSTGRES, startCluster as startThrowawayCluster } from '../support/throwaway-postgres'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const RUNNER = path.join(CORE, 'scripts/db/run-migrations.mjs')
const CHECK = path.join(CORE, 'scripts/db/check-app-role.mjs')
const OPTS = { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 120000 }

async function startCluster(t: TestContext) {
  const { port, stop } = await startThrowawayCluster('app-role-pg')
  t.after(stop)
  const admin = new pg.Client({ connectionString: `postgresql://owner@127.0.0.1:${port}/postgres?sslmode=disable` })
  admin.on('error', () => {})
  await admin.connect()
  t.after(() => admin.end())
  return { admin, port, url: (user: string, database: string) => `postgresql://${user}@127.0.0.1:${port}/${database}?sslmode=disable` }
}

function check(url: string) {
  const env = { ...process.env, DATABASE_URL: url }
  const run = spawnSync(process.execPath, [CHECK], { env, encoding: 'utf8', timeout: 30000 })
  return { status: run.status, lines: run.stdout.trim().split('\n') }
}

/** A project whose only core migration is 022, plus an entity migration so PHASE 2 prints too, run by the real runner as `url`. */
function migrate(t: TestContext, url: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-role-project-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'packages/core/migrations'), { recursive: true })
  fs.mkdirSync(path.join(root, 'config'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities/widgets/migrations'), { recursive: true })
  fs.writeFileSync(path.join(root, 'entities/widgets/migrations/100_widgets.sql'), 'CREATE TABLE IF NOT EXISTS widgets (id int PRIMARY KEY);')
  fs.copyFileSync(path.join(CORE, 'migrations/022_rls_runtime_roles.sql'), path.join(root, 'packages/core/migrations/022_rls_runtime_roles.sql'))
  fs.writeFileSync(path.join(root, 'nextspark.config.ts'), 'export default { plugins: [] }\n')
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture', private: true, dependencies: { next: '16.4.5' } }))
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: []\n')
  fs.writeFileSync(path.join(root, 'config/theme.config.ts'), "export const themeConfig = { name: 'fixture' }\n")
  const env = { ...process.env, DATABASE_URL: url }
  delete env.MIGRATE_DATABASE_URL
  delete env.MIGRATION_TIMEOUT_SECONDS
  const run = spawnSync(process.execPath, [RUNNER, '--no-env-file'], { cwd: root, env, encoding: 'utf8', timeout: 60000 })
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`)
  return run.stdout
}

test('the check and the db:migrate summary report a nextspark_app that is not a member of authenticated, and pass once it is', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  for (const sql of [
    'CREATE ROLE authenticated', 'CREATE ROLE anon', 'CREATE ROLE service_role', 'CREATE ROLE nextspark_app NOLOGIN NOINHERIT', 'CREATE ROLE limited LOGIN',
    'CREATE DATABASE firstdb OWNER limited', 'CREATE DATABASE seconddb OWNER limited',
  ]) await admin.query(sql)

  // a table whose only policy is TO authenticated: nextspark_app sees its row only when the policy applies to it
  await admin.query('CREATE TABLE rls_probe (id int); INSERT INTO rls_probe VALUES (1); GRANT SELECT ON rls_probe TO nextspark_app; ALTER TABLE rls_probe ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON rls_probe FOR SELECT TO authenticated USING (true)')
  const visible = async () => {
    await admin.query('BEGIN; SET LOCAL ROLE nextspark_app')
    try { return (await admin.query('SELECT count(*)::int AS n FROM rls_probe')).rows[0].n } finally { await admin.query('ROLLBACK') }
  }
  assert.equal(await visible(), 0)

  // a migrated database has the policies of core: one stands in for them in firstdb
  const first = new pg.Client({ connectionString: url('owner', 'firstdb') })
  await first.connect()
  await first.query('CREATE TABLE rls_probe (id int); ALTER TABLE rls_probe ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON rls_probe FOR SELECT TO authenticated USING (true); ALTER TABLE rls_probe OWNER TO limited')
  await first.end()

  // the migration role has no CREATEROLE: 022 warns in the middle of the output, and the summary repeats it as the last thing printed
  const output = migrate(t, url('limited', 'firstdb'))
  const done = output.lastIndexOf('All migrations completed successfully')
  assert.ok(output.includes('PHASE 2'), 'the entity phase ran')
  assert.ok(output.indexOf('Role setup: could not run the GRANT of authenticated') < output.indexOf('PHASE 2'), 'the warning is in the middle of the output')
  const summary = output.slice(done)
  assert.match(summary, /Needs a superuser, by hand[\s\S]*Role setup: could not run the GRANT of authenticated to nextspark_app/)
  assert.doesNotMatch(summary, /comment on role/, 'the comment on the role is only a description')
  assert.ok(output.trimEnd().split('\n').slice(-4).join('\n').includes('Role setup:'), 'nothing but the summary follows the completion line')

  const missing = check(url('limited', 'firstdb'))
  assert.equal(missing.status, 1, missing.lines.join('\n'))
  assert.match(missing.lines[0], /nextspark_app is not a member of authenticated/)
  assert.match(missing.lines[0], /USER_NOT_FOUND/)
  const version = Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num)
  // 022 creates the role NOINHERIT: before PostgreSQL 16 the GRANT alone would leave the policy not applying
  assert.equal(missing.lines[1], version >= 160000 ? 'GRANT authenticated TO nextspark_app WITH INHERIT TRUE;' : 'GRANT authenticated TO nextspark_app; ALTER ROLE nextspark_app INHERIT;')

  // the statement it prints is the whole fix: the policy applies afterwards, and the check passes
  await admin.query(missing.lines[1])
  assert.equal(await visible(), 1)
  const granted = check(url('limited', 'firstdb'))
  assert.equal(granted.status, 0, granted.lines.join('\n'))
  assert.match(granted.lines[0], /inherits the policies of authenticated/)
  assert.doesNotMatch(migrate(t, url('limited', 'seconddb')), /Needs a superuser/)
})

test('on PostgreSQL 15 and before, a member that does not inherit is told to ALTER ROLE ... INHERIT', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  const version = Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num)
  if (version >= 160000) return t.skip('PostgreSQL 16 and later keep INHERIT on the membership')
  for (const sql of ['CREATE ROLE authenticated', 'CREATE ROLE anon', 'CREATE ROLE service_role', 'CREATE ROLE nextspark_app NOLOGIN NOINHERIT', 'GRANT authenticated TO nextspark_app']) await admin.query(sql)
  const result = check(url('owner', 'postgres'))
  assert.equal(result.status, 1)
  assert.equal(result.lines[1], 'ALTER ROLE nextspark_app INHERIT;')
})

test('a DATABASE_URL that cannot be read exits 3, never 1 (not a member)', OPTS, async t => {
  const { url } = await startCluster(t)
  for (const bad of ['postgresql://[bad', 'postgresql://owner@127.0.0.1:1/postgres?sslmode=disable']) {
    const result = check(bad)
    assert.equal(result.status, 3, `${bad}: ${result.lines.join('\n')}`)
    assert.match(result.lines[0], /^Could not read the roles/)
  }
  // the database is read (the roles are missing, which is exit 4)
  assert.equal(check(url('owner', 'postgres')).status, 4)
  // the same for the row-level security check, which used to exit 1 (a verdict) on a URL the driver cannot parse
  const rls = spawnSync(process.execPath, [path.join(CORE, 'scripts/db/check-rls-runtime.mjs')], { env: { ...process.env, DATABASE_URL: 'postgresql://[bad' }, encoding: 'utf8', timeout: 30000 })
  assert.equal(rls.status, 2, rls.stdout)
})

test('a database that is not migrated and has no roles says which are missing and to run db:migrate (exit 4)', OPTS, async t => {
  const { url } = await startCluster(t)
  const result = check(url('owner', 'postgres'))
  assert.equal(result.status, 4, result.lines.join('\n'))
  assert.equal(result.lines[0], 'Missing roles: authenticated, anon, service_role, nextspark_app. This database is not migrated yet')
  assert.match(result.lines[1], /^Run `pnpm db:migrate`/)
  assert.equal(result.lines.length, 2)
})

/** The roles of 001 and 022, and `users` with row-level security and the policy every table of core has: TO authenticated. */
async function migratedDatabase(admin: pg.Client, { appRole = true, serviceRole = true } = {}) {
  const version = Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num)
  const sql = ['CREATE ROLE authenticated', 'CREATE ROLE anon']
  if (serviceRole) sql.push('CREATE ROLE service_role')
  if (appRole) {
    sql.push('CREATE ROLE nextspark_app NOLOGIN NOINHERIT')
    sql.push(version >= 160000 ? 'GRANT authenticated TO nextspark_app WITH INHERIT TRUE' : 'GRANT authenticated TO nextspark_app; ALTER ROLE nextspark_app INHERIT')
  }
  sql.push('CREATE TABLE _migrations (id int)', 'CREATE TABLE users (id int); INSERT INTO users VALUES (1); ALTER TABLE users ENABLE ROW LEVEL SECURITY',
    'CREATE POLICY p ON users FOR SELECT TO authenticated USING (true)', 'GRANT SELECT ON users TO authenticated')
  for (const statement of sql) await admin.query(statement)
}

test('a migrated database that works is never reported, in any form it can have: no service_role, no nextspark_app, any login that can use authenticated', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  // 001 only creates service_role, and nothing uses it: a dump restored into a cluster without it is whole
  await migratedDatabase(admin, { serviceRole: false })
  await admin.query('CREATE ROLE applogin LOGIN IN ROLE nextspark_app; CREATE ROLE custom LOGIN IN ROLE authenticated; CREATE ROLE stranger LOGIN; GRANT SELECT ON users TO stranger')
  // tables of the project with row-level security and no policy, in public and in a schema of their own, and the other forms of login
  await admin.query('CREATE TABLE own_rls (id int); ALTER TABLE own_rls ENABLE ROW LEVEL SECURITY; CREATE SCHEMA mine; CREATE TABLE mine.t (id int); ALTER TABLE mine.t ENABLE ROW LEVEL SECURITY')
  await admin.query('CREATE ROLE bypass LOGIN BYPASSRLS; CREATE ROLE heir LOGIN IN ROLE owner')
  for (const user of ['owner', 'applogin', 'custom', 'bypass', 'heir', 'stranger']) {
    const result = check(url(user, 'postgres'))
    assert.equal(result.status, 0, `${user}: ${result.lines.join('\n')}`)
  }
})

test('without nextspark_app the check says nothing, for the owner and for a login that reads its rows through authenticated', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  await migratedDatabase(admin, { appRole: false })
  await admin.query('CREATE ROLE custom LOGIN IN ROLE authenticated; CREATE ROLE stranger LOGIN; GRANT SELECT ON users TO stranger, custom')
  for (const user of ['owner', 'custom']) {
    const result = check(url(user, 'postgres'))
    assert.equal(result.status, 0, `${user}: ${result.lines.join('\n')}`)
  }
  // the check says what the database lacks, not whether a connection works: a login without authenticated gets the same answer
  assert.equal(check(url('stranger', 'postgres')).status, 0)
})

test('a dump restored into a cluster without the roles has no policies: the check does not pass it, and does not call creating the roles the fix', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  // what the restore leaves: the tables with row-level security, the policies that name the missing roles failed to restore
  await admin.query('CREATE TABLE _migrations (id int); CREATE TABLE users (id int); ALTER TABLE users ENABLE ROW LEVEL SECURITY; CREATE ROLE limited LOGIN; GRANT SELECT ON users TO limited')
  const owner = check(url('owner', 'postgres'))
  assert.equal(owner.status, 4, owner.lines.join('\n'))
  assert.match(owner.lines[0], /^Missing roles: authenticated, anon\. 1 table\(s\) have row-level security and no policy written TO authenticated/)
  assert.match(owner.lines[1], /CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE nextspark_app[^;]*;.*restore the dump again/i)
  assert.equal(check(url('limited', 'postgres')).status, 4, 'a warning for any connection: the check does not judge the connection')

  // with the roles created and no policy, still not a pass: the schema has row-level security and nothing allows a row
  for (const statement of ['CREATE ROLE authenticated', 'CREATE ROLE anon', 'CREATE ROLE nextspark_app NOLOGIN NOINHERIT',
    Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num) >= 160000 ? 'GRANT authenticated TO nextspark_app WITH INHERIT TRUE' : 'GRANT authenticated TO nextspark_app; ALTER ROLE nextspark_app INHERIT']) await admin.query(statement)
  const still = check(url('owner', 'postgres'))
  assert.equal(still.status, 4, still.lines.join('\n'))
  assert.match(still.lines.join(' '), /row-level security[^.]*no polic/i)
  assert.match(still.lines.join(' '), /restore the dump again/i)
  await admin.query('CREATE ROLE custom LOGIN IN ROLE authenticated; GRANT SELECT ON users TO custom')
  assert.equal(check(url('custom', 'postgres')).status, 4)
  await admin.query('CREATE POLICY p ON users FOR SELECT TO authenticated USING (true)')
  assert.equal(check(url('owner', 'postgres')).status, 0)
})

test('a restore that lacks only anon warns and does not fail: the application reads its rows (a real pg_dump and psql)', OPTS, async t => {
  const source = await startCluster(t)
  const version = Number((await source.admin.query('SHOW server_version_num')).rows[0].server_version_num)
  await migratedDatabase(source.admin)
  await source.admin.query('CREATE TABLE things (id int); ALTER TABLE things ENABLE ROW LEVEL SECURITY; CREATE POLICY pa ON things FOR SELECT TO anon USING (true); GRANT SELECT ON users TO nextspark_app')
  const dump = spawnSync('pg_dump', ['-h', '127.0.0.1', '-p', String(source.port), '-U', 'owner', '-d', 'postgres'], { encoding: 'utf8', maxBuffer: 1 << 26 })
  assert.equal(dump.status, 0, dump.stderr)

  // a cluster that has authenticated and nextspark_app, but not anon
  const target = await startCluster(t)
  await target.admin.query('CREATE ROLE authenticated; CREATE ROLE nextspark_app NOLOGIN NOINHERIT')
  await target.admin.query(version >= 160000 ? 'GRANT authenticated TO nextspark_app WITH INHERIT TRUE' : 'GRANT authenticated TO nextspark_app; ALTER ROLE nextspark_app INHERIT')
  const restore = spawnSync('psql', ['-h', '127.0.0.1', '-p', String(target.port), '-U', 'owner', '-d', 'postgres', '-q'], { input: dump.stdout, encoding: 'utf8' })
  assert.match(restore.stderr, /anon/, 'the policy that names anon did not restore')
  await target.admin.query('CREATE ROLE applogin LOGIN IN ROLE nextspark_app')
  // the application reads its row through the policy of authenticated
  const app = new pg.Client({ connectionString: target.url('applogin', 'postgres') })
  await app.connect()
  try { assert.equal((await app.query('SELECT count(*)::int AS n FROM users')).rows[0].n, 1) } finally { await app.end() }

  const result = check(target.url('applogin', 'postgres'))
  assert.equal(result.status, 4, result.lines.join('\n'))
  assert.match(result.lines[0], /^Missing roles: anon\./)
  assert.equal(check(target.url('owner', 'postgres')).status, 4)
})

test('one policy of the project without TO does not stand in for the ones that name authenticated; a healthy database with tables of its own is never reported', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  // the restore into a cluster without the roles: the tables are there, every policy that names a role is not; one that names none is
  await admin.query('CREATE TABLE _migrations (id int); CREATE TABLE users (id int); INSERT INTO users VALUES (1); ALTER TABLE users ENABLE ROW LEVEL SECURITY; CREATE ROLE limited LOGIN; GRANT SELECT ON users TO limited')
  await admin.query('CREATE TABLE own (id int); ALTER TABLE own ENABLE ROW LEVEL SECURITY; CREATE POLICY q ON own USING (true)')
  for (const statement of ['CREATE ROLE authenticated', 'CREATE ROLE anon', 'CREATE ROLE nextspark_app NOLOGIN NOINHERIT']) await admin.query(statement)
  await admin.query(Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num) >= 160000 ? 'GRANT authenticated TO nextspark_app WITH INHERIT TRUE' : 'GRANT authenticated TO nextspark_app; ALTER ROLE nextspark_app INHERIT')
  const empty = check(url('owner', 'postgres'))
  assert.equal(empty.status, 4, empty.lines.join('\n'))
  assert.equal(check(url('limited', 'postgres')).status, 4)
  // core's policy comes back: healthy, with a table of the project that has row-level security and no policy at all
  await admin.query('CREATE POLICY p ON users FOR SELECT TO authenticated USING (true); CREATE TABLE bare (id int); ALTER TABLE bare ENABLE ROW LEVEL SECURITY')
  assert.equal(check(url('owner', 'postgres')).status, 0)
})

test('a database that is not migrated but has a users table of another application does not say it was restored', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  await admin.query('CREATE TABLE users (id int)')
  const result = check(url('owner', 'postgres'))
  assert.equal(result.status, 4, result.lines.join('\n'))
  assert.match(result.lines[0], /not migrated yet/)
  assert.doesNotMatch(result.lines.join(' '), /restor/i)
  assert.match(result.lines[1], /pnpm db:migrate/)
})

test('authenticated there, anon missing and no policy of authenticated: the roles and the policies are both said', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  await admin.query('CREATE ROLE authenticated; CREATE TABLE _migrations (id int); CREATE TABLE users (id int); ALTER TABLE users ENABLE ROW LEVEL SECURITY')
  const result = check(url('owner', 'postgres'))
  assert.equal(result.status, 4, result.lines.join('\n'))
  assert.match(result.lines[0], /^Missing roles: anon\. 1 table\(s\) have row-level security and no policy written TO authenticated/)
})

test('tables of the project with row-level security in a schema that comes first in the search_path do not hide the policies of core', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  await migratedDatabase(admin)
  await admin.query('CREATE ROLE shadow LOGIN IN ROLE authenticated; GRANT SELECT ON users TO shadow; CREATE SCHEMA shadow AUTHORIZATION shadow; CREATE TABLE shadow.t (id int); ALTER TABLE shadow.t ENABLE ROW LEVEL SECURITY')
  for (const user of ['shadow', 'owner']) {
    const result = check(url(user, 'postgres'))
    assert.equal(result.status, 0, `${user}: ${result.lines.join('\n')}`)
  }
  // and the tables and policies counted are the ones where users is: row-level security only elsewhere says nothing about core
  await admin.query('DROP POLICY p ON users; ALTER TABLE users DISABLE ROW LEVEL SECURITY')
  assert.equal(check(url('shadow', 'postgres')).status, 0)
})

test('a first db:migrate that failed leaves a ledger and no users: not migrated, and nothing about restoring a dump', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  await admin.query('CREATE TABLE _migrations (id int); ALTER TABLE _migrations ENABLE ROW LEVEL SECURITY')
  const result = check(url('owner', 'postgres'))
  assert.equal(result.status, 4, result.lines.join('\n'))
  assert.match(result.lines[0], /not migrated yet/)
  assert.doesNotMatch(result.lines.join(' '), /restor/i)
})

test('a migrated database whose ledger is not in the search_path is migrated all the same', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  await migratedDatabase(admin, { serviceRole: false })
  await admin.query('CREATE SCHEMA ledger; ALTER TABLE _migrations SET SCHEMA ledger')
  const result = check(url('owner', 'postgres'))
  assert.equal(result.status, 0, result.lines.join('\n'))
})

test('a nextspark_app that is not a member is said first (exit 1), whatever else is missing: pg_dump leaves memberships out', OPTS, async t => {
  const { admin, url } = await startCluster(t)
  const version = Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num)
  const roles = ['CREATE ROLE authenticated', 'CREATE ROLE nextspark_app NOLOGIN NOINHERIT']
  // 1. a restore that lacks anon, roles made by hand, no GRANT
  await admin.query([...roles, 'CREATE TABLE _migrations (id int); CREATE TABLE users (id int); ALTER TABLE users ENABLE ROW LEVEL SECURITY', 'CREATE POLICY p ON users FOR SELECT TO authenticated USING (true)'].join(';'))
  const noAnon = check(url('owner', 'postgres'))
  assert.equal(noAnon.status, 1, noAnon.lines.join('\n'))
  assert.match(noAnon.lines[1], /^GRANT authenticated TO nextspark_app/)
  // once granted, what is left is the warning about anon
  await admin.query(version >= 160000 ? 'GRANT authenticated TO nextspark_app WITH INHERIT TRUE' : 'GRANT authenticated TO nextspark_app; ALTER ROLE nextspark_app INHERIT')
  const granted = check(url('owner', 'postgres'))
  assert.equal(granted.status, 4, granted.lines.join('\n'))
  assert.match(granted.lines[0], /^Missing roles: anon\./)
  // 2. a restored database with no policies, roles created after, no GRANT
  await admin.query('DROP POLICY p ON users; REVOKE authenticated FROM nextspark_app')
  const noPolicies = check(url('owner', 'postgres'))
  assert.equal(noPolicies.status, 1, noPolicies.lines.join('\n'))
  // 3. not migrated, without service_role, the other roles there, no GRANT
  await admin.query('DROP TABLE users; DROP TABLE _migrations; CREATE ROLE anon')
  const unmigrated = check(url('owner', 'postgres'))
  assert.equal(unmigrated.status, 1, unmigrated.lines.join('\n'))
})
