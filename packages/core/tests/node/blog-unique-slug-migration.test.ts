/**
 * 008_posts_unique_slug.sql of the blog template (#721): a post's slug is unique across the site. A database that already
 * has the same slug twice (the old rule was per author) must not fail the migration: the post that owns the public address
 * keeps the slug, the others are renamed and no row is lost. A second run does nothing, and the API-visible violation names
 * the slug column.
 *
 * Throwaway cluster on a free port; skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import pg from 'pg'
import { CORE, HAS_POSTGRES } from './_pg-cutover'
import { startCluster } from '../support/throwaway-postgres'

const RUNNER = path.join(CORE, 'scripts/db/run-migrations.mjs')
const BLOG = path.join(CORE, 'templates/projects/blog')
const NEW = '008_posts_unique_slug.sql'
const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'

type TestContext = { after: (fn: () => void | Promise<void>) => void }

/** A blog project made before the migration: the template's posts and categories, without it. */
function project(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-unique-slug-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'config'), { recursive: true })
  fs.mkdirSync(path.join(root, 'migrations'))
  fs.writeFileSync(path.join(root, 'nextspark.config.ts'), 'export default { plugins: [] }\n')
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture', private: true, dependencies: { next: '16.4.5' } }))
  fs.writeFileSync(path.join(root, 'config/theme.config.ts'), "export const themeConfig = { name: 'fixture' }\n")
  fs.copyFileSync(path.join(BLOG, 'migrations/003_categories_table.sql'), path.join(root, 'migrations/003_categories_table.sql'))
  fs.cpSync(path.join(BLOG, 'entities/posts'), path.join(root, 'entities/posts'), { recursive: true })
  fs.rmSync(path.join(root, 'entities/posts/migrations', NEW))
  return root
}

const copyNew = (root: string) => fs.copyFileSync(path.join(BLOG, 'entities/posts/migrations', NEW), path.join(root, 'entities/posts/migrations', NEW))

function migrate(root: string, url: string) {
  const env = { ...process.env, DATABASE_URL: url }
  delete env.MIGRATE_DATABASE_URL
  delete env.MIGRATION_TIMEOUT_SECONDS
  const result = spawnSync(process.execPath, [RUNNER, '--no-env-file'], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

async function database(t: TestContext) {
  const { port, stop } = await startCluster('blog-unique-slug-pg')
  t.after(stop)
  const url = `postgresql://owner@127.0.0.1:${port}/postgres?sslmode=disable`
  const client = new pg.Client({ connectionString: url })
  client.on('error', () => {})
  await client.connect()
  t.after(() => client.end())
  await client.query('SET session_replication_role = replica')
  return { url, client }
}

const md5 = (id: string) => createHash('md5').update(id).digest('hex').slice(0, 8)
const insert = (client: pg.Client, id: string, slug: string, userId: string, status: string, publishedAt: string | null, createdAt: string) =>
  client.query(`INSERT INTO public.posts (id, "userId", "teamId", slug, title, content, status, "publishedAt", "createdAt") VALUES ($1, $2, 't', $3, $3, 'c', $4, $5, $6)`, [id, userId, slug, status, publishedAt, createdAt])

test('a database with the same slug on several posts: the public one keeps it, the others are renamed, no row is lost, and a second run changes nothing', { skip, timeout: 240000 }, async t => {
  const { url, client } = await database(t)
  const root = project(t)
  assert.equal(migrate(root, url).status, 0)
  // the old rule: unique per author, so the same slug exists for several authors
  await insert(client, 'aaaaaaaa-old', 'dup', 'u1', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
  await insert(client, 'bbbbbbbb-new', 'dup', 'u2', 'published', '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z') // what /posts/dup shows today
  await insert(client, 'cccccccc-drf', 'dup', 'u3', 'draft', null, '2026-03-01T00:00:00Z')
  await insert(client, 'dddddddd-fut', 'dup', 'u4', 'published', '2999-01-01T00:00:00Z', '2026-04-01T00:00:00Z') // not public yet: the older post still owns the address
  await insert(client, 'eeeeeeee-solo', 'solo', 'u1', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
  const before = (await client.query(`SELECT id FROM public.posts WHERE slug = 'dup' AND status = 'published' AND ("publishedAt" IS NULL OR "publishedAt" <= NOW()) ORDER BY "publishedAt" DESC NULLS LAST LIMIT 1`)).rows[0].id
  assert.equal(before, 'bbbbbbbb-new')

  copyNew(root)
  for (const run of [migrate(root, url), migrate(root, url)]) assert.equal(run.status, 0, run.output)
  const slugs = Object.fromEntries((await client.query(`SELECT id, slug FROM public.posts ORDER BY id`)).rows.map(r => [r.id, r.slug]))
  assert.deepEqual(slugs, {
    'aaaaaaaa-old': `dup-${md5('aaaaaaaa-old')}`,
    'bbbbbbbb-new': 'dup', // the address does not change for the post that had it
    'cccccccc-drf': `dup-${md5('cccccccc-drf')}`,
    'dddddddd-fut': `dup-${md5('dddddddd-fut')}`,
    'eeeeeeee-solo': 'solo',
  })

  // the site-wide index replaced the per-author one, and a new duplicate is a unique violation on the slug
  const indexes = (await client.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'posts' AND indexname LIKE 'posts_slug%' ORDER BY 1`)).rows.map(r => r.indexname)
  assert.deepEqual(indexes, ['posts_slug_key'])
  await assert.rejects(insert(client, 'ffffffff-x', 'dup', 'u9', 'draft', null, '2026-05-01T00:00:00Z'), (error: { code?: string; detail?: string }) => error.code === '23505' && /^Key \(slug\)=/.test(error.detail ?? ''))
})

test('duplicates whose ids share a long prefix get different suffixes and the migration does not fail', { skip, timeout: 240000 }, async t => {
  const { url, client } = await database(t)
  const root = project(t)
  assert.equal(migrate(root, url).status, 0)
  await insert(client, 'post-lucia-001', 'same', 'u1', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
  await insert(client, 'post-lucia-002', 'same', 'u2', 'draft', null, '2026-02-01T00:00:00Z')
  await insert(client, 'post-lucia-003', 'same', 'u3', 'draft', null, '2026-03-01T00:00:00Z')
  copyNew(root)
  const run = migrate(root, url)
  assert.equal(run.status, 0, run.output)
  const slugs = (await client.query(`SELECT slug FROM public.posts ORDER BY slug`)).rows.map(r => r.slug)
  assert.equal(new Set(slugs).size, 3)
  assert.ok(slugs.includes('same'))
})

test('a new database takes the migration, and a project that applied it is not asked to run it again', { skip, timeout: 240000 }, async t => {
  const { url, client } = await database(t)
  const root = project(t)
  copyNew(root)
  const first = migrate(root, url)
  assert.equal(first.status, 0, first.output)
  const ledger = async () => (await client.query(`SELECT filename FROM public."_entity_migrations" WHERE entity_name = 'posts' ORDER BY 1`)).rows.map(r => r.filename)
  assert.deepEqual(await ledger(), ['001_posts_table.sql', '002_add_featured.sql', '003_post_categories_pivot.sql', NEW])
  assert.equal(migrate(root, url).status, 0)
  assert.deepEqual(await ledger(), ['001_posts_table.sql', '002_add_featured.sql', '003_post_categories_pivot.sql', NEW])
})

test('the migration is a new file: the applied ones of the template are not edited', () => {
  // content_hash of an applied migration is checked on every db:migrate (docs/10-backend/02-migrations.md)
  const dir = path.join(BLOG, 'entities/posts/migrations')
  assert.deepEqual(fs.readdirSync(dir).sort(), ['001_posts_table.sql', '002_add_featured.sql', '003_post_categories_pivot.sql', NEW])
})
