/**
 * 005_drop_published.sql (pages) and 007_drop_published.sql (posts) drop the unused "published" boolean (#639).
 * A project created before them has the column and its indexes; copying the files and running db:migrate drops both,
 * keeps every row, and a second run does nothing. A project without the tables is not an error either.
 *
 * Throwaway cluster on a free port; skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { CORE, HAS_POSTGRES } from './_pg-cutover'
import { startCluster } from '../support/throwaway-postgres'

const RUNNER = path.join(CORE, 'scripts/db/run-migrations.mjs')
const STARTER = path.join(CORE, 'templates/projects/starter/entities')
const NEW = { pages: '005_drop_published.sql', posts: '007_drop_published.sql' }
const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'

type TestContext = { after: (fn: () => void | Promise<void>) => void }

/** A project with the starter's pages and posts entities, without the drop migrations (as a project created before them). */
function project(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-published-project-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'config'), { recursive: true })
  fs.writeFileSync(path.join(root, 'nextspark.config.ts'), 'export default { plugins: [] }\n')
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture', private: true, dependencies: { next: '16.4.5' } }))
  fs.writeFileSync(path.join(root, 'config/theme.config.ts'), "export const themeConfig = { name: 'fixture' }\n")
  for (const entity of ['pages', 'posts'] as const) {
    fs.cpSync(path.join(STARTER, entity), path.join(root, 'entities', entity), { recursive: true })
    fs.rmSync(path.join(root, 'entities', entity, 'migrations', NEW[entity]))
  }
  return root
}

function copyNew(root: string) {
  for (const entity of ['pages', 'posts'] as const) {
    fs.copyFileSync(path.join(STARTER, entity, 'migrations', NEW[entity]), path.join(root, 'entities', entity, 'migrations', NEW[entity]))
  }
}

function migrate(root: string, url: string) {
  const env = { ...process.env, DATABASE_URL: url }
  delete env.MIGRATE_DATABASE_URL
  delete env.MIGRATION_TIMEOUT_SECONDS
  const result = spawnSync(process.execPath, [RUNNER, '--no-env-file'], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const publishedColumns = async (client: pg.Client) =>
  (await client.query(`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('pages', 'posts') AND column_name = 'published' ORDER BY 1`)).rows.map(r => r.table_name)

const publishedIndexes = async (client: pg.Client) =>
  (await client.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('pages', 'posts') AND indexname LIKE '%published%' AND indexname NOT LIKE '%publishedAt%' ORDER BY 1`)).rows.map(r => r.indexname)

const count = async (client: pg.Client, table: string) => Number((await client.query(`SELECT count(*) FROM public.${table}`)).rows[0].count)

test('a project made before the drop migrations: copying them and running db:migrate drops the column, keeps the rows, and a second run changes nothing', { skip, timeout: 240000 }, async t => {
  const { port, stop } = await startCluster('drop-published-pg')
  t.after(stop)
  const url = `postgresql://owner@127.0.0.1:${port}/postgres?sslmode=disable`
  const client = new pg.Client({ connectionString: url })
  client.on('error', () => {})
  await client.connect()
  t.after(() => client.end())
  await client.query('SET session_replication_role = replica')

  const root = project(t)
  const first = migrate(root, url)
  assert.equal(first.status, 0, first.output)
  assert.deepEqual(await publishedColumns(client), ['pages', 'posts'])
  assert.deepEqual(await publishedIndexes(client), ['idx_pages_published', 'idx_pages_published_locale', 'idx_posts_published', 'idx_posts_published_locale'])

  await client.query(`INSERT INTO public.pages ("userId", "teamId", slug, title, status, published) VALUES ('u', 't', 'aa', 'A', 'published', false), ('u', 't', 'bb', 'B', 'draft', true)`)
  await client.query(`INSERT INTO public.posts ("userId", "teamId", slug, title, status, published) VALUES ('u', 't', 'aa', 'A', 'published', false)`)

  copyNew(root)
  for (const run of [migrate(root, url), migrate(root, url)]) assert.equal(run.status, 0, run.output)
  assert.deepEqual(await publishedColumns(client), [])
  assert.deepEqual(await publishedIndexes(client), [])
  assert.equal(await count(client, 'pages'), 2)
  assert.equal(await count(client, 'posts'), 1)
  // the public read still goes by status
  const policies = (await client.query(`SELECT qual FROM pg_policies WHERE tablename IN ('pages', 'posts') AND roles = '{anon}'`)).rows.map(r => r.qual)
  assert.equal(policies.length, 2)
  for (const qual of policies) assert.match(qual, /status/)
})

test('the migration files do nothing, and do not fail, when the table or the column is missing', { skip, timeout: 120000 }, async t => {
  const { port, stop } = await startCluster('drop-published-empty-pg')
  t.after(stop)
  const client = new pg.Client({ connectionString: `postgresql://owner@127.0.0.1:${port}/postgres?sslmode=disable` })
  client.on('error', () => {})
  await client.connect()
  t.after(() => client.end())
  for (const entity of ['pages', 'posts'] as const) {
    const sql = fs.readFileSync(path.join(STARTER, entity, 'migrations', NEW[entity]), 'utf8')
    await client.query(sql) // no table
    await client.query(`CREATE TABLE public.${entity} (id text)`)
    await client.query(sql) // a table without the column
    await client.query(sql)
  }
})

// A project with migrations of its own in entities/pages/migrations, numbered like the template's (#639): the ledger records
// an entity migration by entity and full file name, and files run by number, then by name.
const OWN = '005_migrate_to_status.sql'
const OWN_SQL = `UPDATE public.pages SET status = 'published' WHERE published = true;\n`

function withOwnMigration(root: string) {
  fs.writeFileSync(path.join(root, 'entities/pages/migrations', OWN), OWN_SQL)
}

async function database(t: TestContext, name: string) {
  const { port, stop } = await startCluster(name)
  t.after(stop)
  const url = `postgresql://owner@127.0.0.1:${port}/postgres?sslmode=disable`
  const client = new pg.Client({ connectionString: url })
  client.on('error', () => {})
  await client.connect()
  t.after(() => client.end())
  await client.query('SET session_replication_role = replica')
  return { url, client }
}

test('a project that already applied a 005_* of its own: the template file with the same number is another migration, runs once, and keeps the rows', { skip, timeout: 240000 }, async t => {
  const { url, client } = await database(t, 'drop-published-own-pg')
  const root = project(t)
  withOwnMigration(root)
  assert.equal(migrate(root, url).status, 0)
  await client.query(`INSERT INTO public.pages ("userId", "teamId", slug, title, status, published) VALUES ('u', 't', 'aa', 'A', 'draft', true)`)
  const ledger = async () => (await client.query(`SELECT filename FROM public."_entity_migrations" WHERE entity_name = 'pages' AND filename LIKE '005%' ORDER BY 1`)).rows.map(r => r.filename)
  assert.deepEqual(await ledger(), [OWN])

  copyNew(root) // 005_drop_published.sql next to 005_migrate_to_status.sql
  for (const run of [migrate(root, url), migrate(root, url)]) assert.equal(run.status, 0, run.output)
  assert.deepEqual(await ledger(), ['005_drop_published.sql', OWN])
  assert.deepEqual(await publishedColumns(client), [])
  assert.equal(await count(client, 'pages'), 1)
})

test('a new database of a project whose own 005_* reads published: the template file needs a number after it', { skip, timeout: 240000 }, async t => {
  // same number: "005_drop..." sorts before "005_migrate...", so the column is gone when the project's own file reads it
  const same = await database(t, 'drop-published-same-pg')
  const sameRoot = project(t)
  withOwnMigration(sameRoot)
  copyNew(sameRoot)
  const clash = migrate(sameRoot, same.url)
  assert.notEqual(clash.status, 0)
  assert.match(clash.output, /published/)

  // the next free number: it runs last and everything applies
  const next = await database(t, 'drop-published-next-pg')
  const nextRoot = project(t)
  withOwnMigration(nextRoot)
  copyNew(nextRoot)
  const pages = path.join(nextRoot, 'entities/pages/migrations')
  fs.renameSync(path.join(pages, NEW.pages), path.join(pages, '008_drop_published.sql'))
  const run = migrate(nextRoot, next.url)
  assert.equal(run.status, 0, run.output)
  assert.deepEqual(await publishedColumns(next.client), [])
})
