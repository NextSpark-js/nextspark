/**
 * `pnpm db:drop` / `pnpm db:reset` (scripts/db/drop-all.mjs): every refusal, which happens before it connects, and
 * what a confirmed run drops and keeps, against a real PostgreSQL.
 *
 * The refusals use destinations nothing answers at (port 1, a name of the reserved `.invalid` domain): a run that got as
 * far as a connection would say so. The cases with a database are skipped when initdb and pg_ctl are not on the PATH.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { HAS_POSTGRES, startCluster } from '../support/throwaway-postgres'
import { describeObjects, dropStatement, isLocalHost, parseArguments, readEnvironment, refusal } from '../../scripts/db/drop-all.mjs'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPT = path.join(CORE, 'scripts/db/drop-all.mjs')
const REMOTE = 'postgres://appuser:s3cretpass@db.shared.invalid:1/app'
const LOCAL_CLOSED = 'postgres://appuser:s3cretpass@127.0.0.1:1/app?sslmode=disable'

type Hooks = { after: (fn: () => void | Promise<void>) => void }

function emptyDir(t: Hooks) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'db-drop-all-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function run(cwd: string, args: string[], env: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = { PATH: process.env.PATH, HOME: process.env.HOME, ...env }
  const clean = Object.fromEntries(Object.entries(base).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: clean, encoding: 'utf8', timeout: 180000 })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}

const noSecret = (out: string) => assert.ok(!out.includes('s3cretpass') && !out.includes('appuser'), 'no credential is shown')
const neverConnected = (out: string) => assert.doesNotMatch(out, /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|Dropped|public schema has/)

// ---------------------------------------------------------------- the rules, as functions

test('this machine is a loopback name or address, a socket directory or no host at all', () => {
  for (const host of ['localhost', 'LOCALHOST', 'localhost.', '127.0.0.1', '::1', '[::1]', '/var/run/postgresql', '']) assert.equal(isLocalHost(host), true, host)
  for (const host of ['db.example.com', '10.0.0.5', '127.0.0.2', 'localhost.example.com', 'aws-0-us-east-1.pooler.supabase.com', '0.0.0.0']) assert.equal(isLocalHost(host), false, host)
})

test('the arguments: the flags, the options in both spellings, and what is refused', () => {
  assert.deepEqual(parseArguments([]), { yes: false, reseed: false, envFile: true, expectHost: null, expectDatabase: null })
  assert.deepEqual(parseArguments(['--yes', '--reseed', '--no-env-file', '--expect-host', 'db.example.com', '--expect-database=app']), {
    yes: true, reseed: true, envFile: false, expectHost: 'db.example.com', expectDatabase: 'app',
  })
  assert.match(parseArguments(['--force']).error, /Unknown argument: "--force"/)
  assert.match(parseArguments(['-y']).error, /Unknown argument/)
  assert.match(parseArguments(['--expect-host']).error, /--expect-host needs a value/)
  assert.match(parseArguments(['--expect-host', '--yes']).error, /--expect-host needs a value/)
  assert.match(parseArguments(['--expect-host=']).error, /--expect-host needs a value/)
})

test('the environment beats the files, the first file wins, MIGRATE_DATABASE_URL is the one used, and production in any of them counts', () => {
  const files = ['# DATABASE_URL=postgres://commented\nDATABASE_URL="postgres://local-file/a"\n', 'DATABASE_URL=postgres://env-file/b\nexport NODE_ENV=production # the deployed copy\n']
  assert.equal(readEnvironment({}, files).url, 'postgres://local-file/a')
  assert.equal(readEnvironment({ DATABASE_URL: 'postgres://exported/c' }, files).url, 'postgres://exported/c')
  assert.equal(readEnvironment({ DATABASE_URL: 'postgres://app/c', MIGRATE_DATABASE_URL: 'postgres://owner/c' }, []).url, 'postgres://owner/c')
  assert.equal(readEnvironment({}, ['MIGRATE_DATABASE_URL=postgres://owner-file/d\nDATABASE_URL=postgres://app-file/d\n']).url, 'postgres://owner-file/d')
  assert.equal(readEnvironment({}, files).production, true)
  assert.equal(readEnvironment({ NODE_ENV: 'development' }, files).production, true, 'a file that says production counts whatever is exported')
  assert.equal(readEnvironment({ NODE_ENV: 'production' }, []).production, true)
  assert.equal(readEnvironment({ NODE_ENV: 'development' }, ['NODE_ENV=development\n']).production, false)
  assert.equal(readEnvironment({}, []).url, null)
})

test('what is refused: production, no URL, an unreadable URL, another host, and a host or database that is not the expected one', () => {
  const ask = (over: Record<string, unknown>) => refusal({ url: LOCAL_CLOSED, production: false, expectHost: null, expectDatabase: null, ...over }, {})
  assert.equal(ask({}), null)
  assert.equal(ask({ url: 'postgres://u:p@localhost/app' }), null)
  assert.equal(ask({ url: 'postgres://u:p@[::1]:5432/app' }), null)
  assert.equal(ask({ url: 'postgres:///app?host=/var/run/postgresql' }), null)
  assert.match(ask({ production: true }), /NODE_ENV is production/)
  assert.match(ask({ production: true, url: REMOTE, expectHost: 'db.shared.invalid' }), /NODE_ENV is production/, 'no option overrides production')
  assert.match(ask({ url: null }), /DATABASE_URL is not set/)
  assert.match(ask({ url: 'postgres://user:pa/ss@localhost/app' }), /cannot be read/)
  assert.match(ask({ url: REMOTE }), /host db\.shared\.invalid, which is not this machine.*--expect-host db\.shared\.invalid$/)
  assert.equal(ask({ url: REMOTE, expectHost: 'DB.Shared.invalid' }), null, 'the named host is let through, ignoring case')
  assert.match(ask({ url: REMOTE, expectHost: 'other.invalid' }), /--expect-host other\.invalid: the connection points at host db\.shared\.invalid/)
  assert.match(ask({ expectHost: 'db.shared.invalid' }), /the connection points at host 127\.0\.0\.1 \(expected db\.shared\.invalid\)/)
  assert.match(ask({ expectDatabase: 'other' }), /database app \(expected other\)/)
  // a host in the query string is the one pg connects to
  assert.match(ask({ url: 'postgres://u:p@localhost/app?host=db.shared.invalid' }), /not this machine/)
})

test('what a run would drop is counted by kind, and each kind has its DROP', () => {
  assert.equal(describeObjects([]), 'nothing')
  assert.equal(describeObjects([{ kind: 'table' }, { kind: 'table' }, { kind: 'view' }, { kind: 'routine' }]), '2 tables, 1 view, 1 routine')
  assert.equal(dropStatement({ kind: 'table', identity: 'public."Order"' }), 'DROP TABLE IF EXISTS public."Order" CASCADE')
  assert.equal(dropStatement({ kind: 'materialized view', identity: 'public.totals' }), 'DROP MATERIALIZED VIEW IF EXISTS public.totals CASCADE')
  assert.equal(dropStatement({ kind: 'routine', identity: 'public.f(integer, text)' }), 'DROP ROUTINE IF EXISTS public.f(integer, text) CASCADE')
})

// ---------------------------------------------------------------- the refusals of a run, before it connects

test('a database on another host is refused before connecting, with or without --yes, and the message names the option', t => {
  const cwd = emptyDir(t)
  for (const args of [[], ['--yes'], ['--yes', '--reseed']]) {
    const { status, out } = run(cwd, args, { DATABASE_URL: REMOTE })
    assert.equal(status, 1)
    assert.match(out, /host db\.shared\.invalid, which is not this machine.*--expect-host db\.shared\.invalid Nothing was changed\./)
    neverConnected(out)
    noSecret(out)
  }
  // a user name that is a word of the message does not garble it
  const worded = run(cwd, ['--yes'], { DATABASE_URL: 'postgres://expect:s3cretpass@db.shared.invalid:1/app' })
  assert.match(worded.out, /name the host: --expect-host db\.shared\.invalid Nothing was changed\./)
})

test('the URL of the .env of the directory is refused the same way, and --no-env-file does not read it', t => {
  const cwd = emptyDir(t)
  fs.writeFileSync(path.join(cwd, '.env'), `DATABASE_URL="${REMOTE}"\n`)
  const fromFile = run(cwd, ['--yes'])
  assert.equal(fromFile.status, 1)
  assert.match(fromFile.out, /not this machine/)
  neverConnected(fromFile.out)
  noSecret(fromFile.out)
  const ignored = run(cwd, ['--yes', '--no-env-file'])
  assert.equal(ignored.status, 1)
  assert.match(ignored.out, /DATABASE_URL is not set/)
})

test('production is refused whatever the options, from the environment and from the .env', t => {
  const cwd = emptyDir(t)
  const exported = run(cwd, ['--yes', '--expect-host', '127.0.0.1'], { DATABASE_URL: LOCAL_CLOSED, NODE_ENV: 'production' })
  assert.equal(exported.status, 1)
  assert.match(exported.out, /NODE_ENV is production/)
  neverConnected(exported.out)
  fs.writeFileSync(path.join(cwd, '.env'), 'NODE_ENV=production\n')
  const fromFile = run(cwd, ['--yes'], { DATABASE_URL: LOCAL_CLOSED, NODE_ENV: 'development' })
  assert.equal(fromFile.status, 1)
  assert.match(fromFile.out, /NODE_ENV is production/)
  neverConnected(fromFile.out)
})

test('an unknown argument, a host that is not the expected one and a missing URL are refused', t => {
  const cwd = emptyDir(t)
  const unknown = run(cwd, ['--force'], { DATABASE_URL: LOCAL_CLOSED })
  assert.equal(unknown.status, 1)
  assert.match(unknown.out, /Unknown argument: "--force"/)
  neverConnected(unknown.out)
  const wrongHost = run(cwd, ['--yes', '--expect-host', 'other.invalid'], { DATABASE_URL: REMOTE })
  assert.equal(wrongHost.status, 1)
  assert.match(wrongHost.out, /--expect-host other\.invalid: the connection points at host db\.shared\.invalid/)
  neverConnected(wrongHost.out)
  assert.match(run(cwd, ['--yes']).out, /DATABASE_URL is not set/)
})

test('the named host goes on to connect, and a failed connection changes nothing and shows no credential', t => {
  const cwd = emptyDir(t)
  const named = run(cwd, ['--yes', '--expect-host', 'db.shared.invalid'], { DATABASE_URL: REMOTE })
  assert.equal(named.status, 1)
  assert.match(named.out, /Database: host db\.shared\.invalid, database app \(the expected host\)/)
  assert.match(named.out, /Nothing was changed\./)
  assert.doesNotMatch(named.out, /not this machine|Dropped/)
  noSecret(named.out)
  const local = run(cwd, ['--yes'], { DATABASE_URL: LOCAL_CLOSED })
  assert.equal(local.status, 1)
  assert.match(local.out, /Database: host 127\.0\.0\.1, database app\n/)
  assert.match(local.out, /Nothing was changed\./)
  noSecret(local.out)
})

// ---------------------------------------------------------------- against a real PostgreSQL

const skip = !HAS_POSTGRES && 'initdb, pg_ctl or postgres not on PATH'
let cluster: Awaited<ReturnType<typeof startCluster>>
let admin: pg.Client
let databases = 0

before(async () => {
  if (!HAS_POSTGRES) return
  cluster = await startCluster('db-drop-all')
  admin = new pg.Client({ connectionString: `postgresql://owner@127.0.0.1:${cluster.port}/postgres?sslmode=disable` })
  admin.on('error', () => {})
  await admin.connect()
}, { timeout: 120000 })

after(async () => {
  await admin?.end()
  cluster?.stop()
})

async function database(t: Hooks) {
  const name = `drop_${++databases}`
  await admin.query(`CREATE DATABASE ${name}`)
  const url = `postgresql://owner@127.0.0.1:${cluster.port}/${name}?sslmode=disable`
  const client = new pg.Client({ connectionString: url })
  client.on('error', () => {})
  await client.connect()
  t.after(() => client.end())
  return { url, client }
}

const SCHEMA = `
  CREATE TYPE mood AS ENUM ('ok', 'not ok');
  CREATE DOMAIN short_text AS text CHECK (length(VALUE) < 20);
  CREATE TABLE "Order" (id serial PRIMARY KEY, mood mood, note short_text);
  CREATE TABLE line (id int PRIMARY KEY, "orderId" int REFERENCES "Order"(id));
  CREATE TABLE measured (at date NOT NULL) PARTITION BY RANGE (at);
  CREATE TABLE measured_2026 PARTITION OF measured FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
  CREATE SEQUENCE loose_numbers;
  CREATE VIEW open_orders AS SELECT id FROM "Order" WHERE mood = 'ok';
  CREATE MATERIALIZED VIEW totals AS SELECT count(*) AS n FROM line;
  CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER order_touch BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION touch();
  CREATE FUNCTION add(a integer, b integer) RETURNS integer LANGUAGE sql AS 'SELECT a + b';
  CREATE PROCEDURE noop() LANGUAGE sql AS 'SELECT 1';
  ALTER TABLE "Order" ENABLE ROW LEVEL SECURITY;
  CREATE POLICY all_orders ON "Order" USING (add(1, 1) = 2);
  INSERT INTO "Order" (mood) VALUES ('ok');
  CREATE SCHEMA other;
  CREATE TABLE other.kept (id int);`

/** What is left in `public`, by name, and whether the table of the other schema is still there. */
async function contents(client: pg.Client) {
  const { rows } = await client.query(`
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
    UNION ALL SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    UNION ALL SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd')
    ORDER BY 1`)
  const { rows: [{ kept }] } = await client.query(`SELECT to_regclass('other.kept') IS NOT NULL AS kept`)
  return { public: rows.map(r => r.name), kept }
}

test('without --yes it says what it would drop and changes nothing', { skip }, async t => {
  const { url, client } = await database(t)
  await client.query(SCHEMA)
  const before = await contents(client)
  const { status, out } = run(emptyDir(t), [], { DATABASE_URL: url })
  assert.equal(status, 1)
  assert.match(out, /Database: host 127\.0\.0\.1, database drop_\d+/)
  assert.match(out, /The public schema has 4 tables, 1 domain, 1 materialized view, 3 routines, 2 sequences, 1 type, 1 view\./)
  assert.match(out, /Run it again with --yes to do it\. Nothing was changed\./)
  assert.deepEqual(await contents(client), before)
  assert.equal((await client.query('SELECT count(*)::int AS n FROM "Order"')).rows[0].n, 1)
})

test('with --yes the public schema is emptied, another schema is left alone, and a second run has nothing to drop', { skip }, async t => {
  const { url, client } = await database(t)
  await client.query(SCHEMA)
  const cwd = emptyDir(t)
  const { status, out } = run(cwd, ['--yes'], { DATABASE_URL: url })
  assert.equal(status, 0, out)
  assert.match(out, /Dropped 4 tables, 1 domain, 1 materialized view, 3 routines, 2 sequences, 1 type, 1 view from the public schema\./)
  assert.deepEqual(await contents(client), { public: [], kept: true })
  // the schema itself and its default privilege stay: a new table can be created in it
  await client.query('CREATE TABLE again (id int)')
  await client.query('DROP TABLE again')
  const again = run(cwd, ['--yes'], { DATABASE_URL: url })
  assert.equal(again.status, 0, again.out)
  assert.match(again.out, /Dropped nothing from the public schema\./)
})

test('what an extension put in public stays', { skip }, async t => {
  const { url, client } = await database(t)
  const installed = await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA public').then(() => true, () => false)
  if (!installed) return t.skip('this PostgreSQL has no pgcrypto to install')
  await client.query('CREATE TABLE mine (id int)')
  const { status, out } = run(emptyDir(t), ['--yes'], { DATABASE_URL: url })
  assert.equal(status, 0, out)
  assert.match(out, /Dropped 1 table from the public schema\./)
  assert.equal((await client.query(`SELECT encode(digest('a', 'sha256'), 'hex') AS h`)).rows[0].h.length, 64, "pgcrypto's functions still work")
})

test('the .env of the directory names the database, and MIGRATE_DATABASE_URL is the one dropped', { skip }, async t => {
  const app = await database(t)
  const owner = await database(t)
  await app.client.query('CREATE TABLE in_app (id int)')
  await owner.client.query('CREATE TABLE in_owner (id int)')
  const cwd = emptyDir(t)
  fs.writeFileSync(path.join(cwd, '.env'), `DATABASE_URL="${app.url}"\nMIGRATE_DATABASE_URL="${owner.url}"\n`)
  const { status, out } = run(cwd, ['--yes'])
  assert.equal(status, 0, out)
  assert.deepEqual((await contents(owner.client)).public, [])
  assert.deepEqual((await contents(app.client)).public, ['in_app'])
})

test('--reseed runs the migrations with the sample data on the emptied schema', { skip, timeout: 300000 }, async t => {
  const { url, client } = await database(t)
  const root = emptyDir(t)
  fs.mkdirSync(path.join(root, 'packages/core'), { recursive: true })
  fs.symlinkSync(path.join(CORE, 'migrations'), path.join(root, 'packages/core/migrations'))
  fs.mkdirSync(path.join(root, 'config'))
  fs.writeFileSync(path.join(root, 'nextspark.config.ts'), 'export default { plugins: [] }\n')
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture', private: true, dependencies: { next: '16.4.5' } }))
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: []\n')
  fs.writeFileSync(path.join(root, 'config/theme.config.ts'), "export const themeConfig = { name: 'fixture' }\n")
  await client.query('CREATE TABLE leftover (id int); CREATE TABLE users (id int)')

  const { status, out } = run(root, ['--yes', '--reseed', '--no-env-file'], { DATABASE_URL: url })
  assert.equal(status, 0, out)
  assert.match(out, /Dropped 2 tables from the public schema\./)
  const { rows: [{ leftover, users }] } = await client.query(`SELECT to_regclass('public.leftover') IS NOT NULL AS leftover, (SELECT count(*)::int FROM "users") AS users`)
  assert.equal(leftover, false)
  assert.ok(users > 0, 'the sample users are back')
})
