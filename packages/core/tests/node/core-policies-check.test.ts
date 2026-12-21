/**
 * `nextspark doctor` names a policy of core that a table lacks (scripts/db/check-core-policies.mjs). The expected policies are
 * read from core's migration files, so this test compares them with what the migrations really leave in a database (PostgreSQL
 * of the PATH: 15 here, 18 in CI), and then checks the cases where the check must say nothing.
 *
 * Starts a throwaway cluster with initdb and pg_ctl on a free port; skipped when they are not on the PATH.
 */
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
// @ts-expect-error plain ES module
import { corePolicies, coreMigrationFiles, missingPolicies } from '../../scripts/db/check-core-policies.mjs'

const CHECK = path.join(CORE, 'scripts/db/check-core-policies.mjs')
const OPTS = { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 180000 }

const files = () => coreMigrationFiles().map((file: string) => ({ file, sql: fs.readFileSync(path.join(CORE, 'migrations', file), 'utf8') }))
const key = (item: { table: string; policy: string }) => `${item.table}\0${item.policy}`
type Policy = { table: string; policy: string; command: string }
const present = async (owner: { query: (sql: string) => Promise<{ rows: Policy[] }> }) =>
  (await owner.query(`SELECT c.relname AS "table", p.polname AS policy, CASE p.polcmd WHEN '*' THEN 'ALL' WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' END AS command FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relnamespace = 'public'::regnamespace`)).rows

async function database(t: TestContext) {
  const { owner, ownerUrl } = await cutoverDatabase(t)
  await owner.query('CREATE TABLE _migrations (filename text PRIMARY KEY)')
  for (const { file } of files()) await owner.query('INSERT INTO _migrations VALUES ($1)', [file])
  const check = () => {
    const run = spawnSync(process.execPath, [CHECK], { env: { ...process.env, DATABASE_URL: ownerUrl, MIGRATE_DATABASE_URL: '' }, encoding: 'utf8', timeout: 30000 })
    return { status: run.status, lines: run.stdout.trim().split('\n') }
  }
  return { owner, check }
}

test('the policies read from the migration files are the ones the migrations leave in the database', OPTS, async t => {
  const { owner } = await database(t)
  const expected = corePolicies(files()) as Policy[]
  const actual = await present(owner)
  // the tables of the project's entities (pages, posts) are not core's: their policies come with them, so those two are not in this database
  const tables = new Set(actual.map(item => item.table))
  const there = expected.filter(item => tables.has(item.table))
  assert.deepEqual(there.map(key).sort(), actual.map(key).sort())
  assert.deepEqual(there.map(item => `${key(item)}\0${item.command}`).sort(), actual.map(item => `${key(item)}\0${item.command}`).sort())
  assert.ok(there.length > 40)
})

test('a database with the policies of core, or with a policy of its own in place of one, gets no finding', OPTS, async t => {
  const { owner, check } = await database(t)
  assert.deepEqual(check(), { status: 0, lines: ['Every policy of core is there'] })
  // replaced on purpose: dropped, and one of the project's own with another name for the same command
  await owner.query('DROP POLICY "taxonomies public can select" ON taxonomies')
  assert.equal(check().status, 1)
  await owner.query(`CREATE POLICY my_taxonomies_read ON taxonomies FOR SELECT TO authenticated USING (true)`)
  assert.equal(check().status, 0)
  // changed in place: same name, other expression
  await owner.query(`ALTER POLICY "Plans public read" ON plans USING (false)`)
  assert.equal(check().status, 0)
})

test('a missing policy of core is named, with its table and command', OPTS, async t => {
  const { owner, check } = await database(t)
  await owner.query('DROP POLICY "invoices_update_policy" ON invoices')
  await owner.query('DROP POLICY "Usage system write" ON usage')
  const { status, lines } = check()
  assert.equal(status, 1)
  assert.equal(lines[0], 'Policies of core are missing: "invoices_update_policy" on invoices, "Usage system write" on usage')
  assert.deepEqual(JSON.parse(lines[1]), [{ table: 'invoices', policy: 'invoices_update_policy', command: 'UPDATE', file: '011_invoices_table.sql' }, { table: 'usage', policy: 'Usage system write', command: 'ALL', file: '035_team_admin_metas_and_billing_policies.sql' }])
  // a policy of the project's own for another command does not stand in for it
  await owner.query(`CREATE POLICY my_invoices_delete ON invoices FOR DELETE TO authenticated USING (true)`)
  assert.equal(check().status, 1)
  // one for the same command does
  await owner.query(`CREATE POLICY my_invoices_update ON invoices FOR UPDATE TO authenticated USING (true)`)
  assert.equal(check().lines[0], 'Policies of core are missing: "Usage system write" on usage')
})

test('it says nothing for a half migrated database, a table that is not there, or one without a ledger', OPTS, async t => {
  const { owner, check } = await database(t)
  await owner.query('DROP POLICY "invoices_update_policy" ON invoices')
  assert.equal(check().status, 1)
  // a table a project dropped with its feature
  await owner.query('DROP TABLE invoices CASCADE')
  assert.equal(check().status, 0)
  // a migration still to run
  await owner.query('DROP POLICY "Usage system write" ON usage')
  assert.equal(check().status, 1)
  await owner.query(`DELETE FROM _migrations WHERE filename = '051_team_invitations_answered_history.sql'`)
  const half = check()
  assert.equal(half.status, 0)
  assert.match(half.lines[0], /^Not checked: 1 core migration\(s\) are not applied yet/)
  await owner.query('DROP TABLE _migrations')
  assert.deepEqual(check(), { status: 0, lines: ['Not checked: the database has no _migrations ledger'] })
})

// the form of the loop in 052, with other names
const LOOP = `DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'zebra', 'camelCase', -- a comment
    'it''s'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || ' old', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)',
      t || ' read', t
    );
  END LOOP;
END $$;`
const read = (...sql: string[]) => corePolicies(sql.map((text, index) => ({ file: `${index}.sql`, sql: text }))) as (Policy & { file: string })[]

test('the policies of a static FOREACH loop are read from its array, in order', () => {
  assert.deepEqual(read(LOOP), [
    { table: 'zebra', policy: 'zebra read', command: 'SELECT', file: '0.sql' },
    { table: 'camelCase', policy: 'camelCase read', command: 'SELECT', file: '0.sql' },
    { table: "it's", policy: "it's read", command: 'SELECT', file: '0.sql' },
  ])
})

test('a static FOREACH loop takes its place among the statements around it', () => {
  const before = 'CREATE POLICY "zebra old" ON zebra; CREATE POLICY "zebra read" ON zebra FOR DELETE;'
  const after = 'DROP POLICY "camelCase read" ON "camelCase"; CREATE POLICY last ON zebra FOR INSERT;'
  assert.deepEqual(read(`${before}\n${LOOP}\n${after}`).map(item => [item.policy, item.command]), [['zebra read', 'SELECT'], ["it's read", 'SELECT'], ['last', 'INSERT']])
  assert.deepEqual(read(LOOP, 'DROP TABLE zebra;').map(item => item.table), ['camelCase', "it's"])
})

test('a FOREACH loop of any other form is not read, and hides nothing around it', () => {
  const change = (from: string, to: string) => {
    assert.ok(LOOP.includes(from), from)
    return LOOP.replace(from, () => to)
  }
  const others = {
    'an array that is not of literals': LOOP.replace(/ARRAY ARRAY\[[^\]]*\]/, 'ARRAY some_tables'),
    'an element that is not a literal': change("'zebra',", 'current_user,'),
    'a condition in the body': change('    EXECUTE format(\n', "    IF t <> 'zebra' THEN CONTINUE; END IF;\n    EXECUTE format(\n"),
    'an argument that is not the loop variable': change("t || ' read', t", "t || ' read', other"),
    'a specifier other than %I': change('CREATE POLICY %I', 'CREATE POLICY %s'),
    'an argument missing': change("t || ' read', t", "t || ' read'"),
    'the body of a function, which does not run': change('DO $$', 'CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$'),
    'a loop commented out': `/* ${LOOP} */`,
  }
  for (const [name, loop] of Object.entries(others)) {
    assert.notEqual(loop, LOOP, name)
    assert.deepEqual(read(`CREATE POLICY one ON a;\n${loop}\nCREATE POLICY two ON b;`).map(item => item.policy), ['one', 'two'], name)
  }
})

test('every table 052 creates has its service policy among the ones read', () => {
  const migration = files().find((item: { file: string }) => item.file === '052_oauth_provider.sql')
  assert.ok(migration)
  const tables = [...migration.sql.matchAll(/^CREATE TABLE IF NOT EXISTS public\."(\w+)"/gm)].map(match => match[1])
  assert.ok(tables.length > 1)
  const policies = corePolicies([migration]) as Policy[]
  assert.deepEqual(policies.map(key).sort(), tables.map(table => key({ table, policy: `${table} service all` })).sort())
  assert.ok(policies.every(item => item.command === 'ALL'))
})

test('missingPolicies only looks at tables that are there', () => {
  const expected = [{ table: 'a', policy: 'p', command: 'ALL' }, { table: 'b', policy: 'q', command: 'SELECT' }]
  assert.deepEqual(missingPolicies(expected, [], new Set(['a'])), [expected[0]])
})

test('a policy ALL of core is stood in for only by the project\'s own policies that cover the four commands', () => {
  const expected = [{ table: 'a', policy: 'p', command: 'ALL' }]
  const own = (command: string, policy = command) => ({ table: 'a', policy: `own ${policy}`, command })
  const tables = new Set(['a'])
  assert.deepEqual(missingPolicies(expected, [own('SELECT')], tables), expected)
  assert.deepEqual(missingPolicies(expected, [own('SELECT'), own('INSERT'), own('UPDATE')], tables), expected)
  assert.deepEqual(missingPolicies(expected, [own('SELECT'), own('INSERT'), own('UPDATE'), own('DELETE')], tables), [])
  assert.deepEqual(missingPolicies(expected, [own('ALL')], tables), [])
  assert.deepEqual(missingPolicies(expected, [own('SELECT'), own('ALL', 'rest')], tables), [])
})

test('coreMigrationFiles lists the migrations in order and leaves out the sample data (09x) and what is not a migration', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-migrations-'))
  try {
    for (const name of ['010_b.sql', '002_a.sql', '090_sample_data.sql', '091_more_sample.sql', 'README.md', 'notes.sql']) fs.writeFileSync(path.join(dir, name), '')
    assert.deepEqual(coreMigrationFiles(dir), ['002_a.sql', '010_b.sql'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
