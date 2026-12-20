/**
 * #706: the posts entity's migration of the taxonomy relations (004) must run in a project created without the
 * pages entity (a project with posts and no pages, from an interactive run that leaves pages out or a template
 * that has none), and keep the pages policy, trigger and index when the pages table exists. Runs both copies of the
 * file (the starter's and the blog feature's) on a throwaway cluster, skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'

const COPIES = [
  'templates/projects/starter/entities/posts/migrations/004_entity_taxonomy_relations.sql',
  'templates/features/blog/entities/posts/migrations/004_entity_taxonomy_relations.sql',
]

for (const copy of COPIES) {
  const sql = fs.readFileSync(path.join(CORE, copy), 'utf8')
  const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'

  test(`${path.basename(path.dirname(path.dirname(path.dirname(path.dirname(copy)))))}: posts without pages migrate, with the posts policy, trigger and index only`, { skip, timeout: 240000 }, async t => {
    const { owner } = await cutoverDatabase(t)
    await owner.query(`CREATE TABLE posts (id TEXT PRIMARY KEY, status TEXT, locale TEXT)`)
    await owner.query(sql)
    // run twice: a migration is allowed to be re-run
    await owner.query(sql)

    const policy = (await owner.query(`SELECT qual FROM pg_policies WHERE tablename = 'entity_taxonomy_relations' AND policyname = 'Entity taxonomy relations public read'`)).rows
    assert.equal(policy.length, 1)
    assert.match(policy[0].qual, /posts/)
    assert.doesNotMatch(policy[0].qual, /pages/)
    const triggers = (await owner.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('cleanup_page_entity_taxonomy', 'cleanup_post_entity_taxonomy')`)).rows.map(r => r.tgname)
    assert.deepEqual(triggers, ['cleanup_post_entity_taxonomy'])
    assert.equal((await owner.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'idx_posts_status_locale'`)).rowCount, 1)
    assert.equal((await owner.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'idx_pages_status_locale'`)).rowCount, 0)
  })

  test(`${path.basename(path.dirname(path.dirname(path.dirname(path.dirname(copy)))))}: with a pages table the pages policy, trigger and index are there`, { skip, timeout: 240000 }, async t => {
    const { owner } = await cutoverDatabase(t)
    await owner.query(`CREATE TABLE posts (id TEXT PRIMARY KEY, status TEXT, locale TEXT); CREATE TABLE pages (id TEXT PRIMARY KEY, status TEXT, locale TEXT)`)
    await owner.query(sql)

    const policy = (await owner.query(`SELECT qual FROM pg_policies WHERE tablename = 'entity_taxonomy_relations' AND policyname = 'Entity taxonomy relations public read'`)).rows
    assert.equal(policy.length, 1)
    assert.match(policy[0].qual, /pages/)
    const triggers = (await owner.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('cleanup_page_entity_taxonomy', 'cleanup_post_entity_taxonomy') ORDER BY 1`)).rows.map(r => r.tgname)
    assert.deepEqual(triggers, ['cleanup_page_entity_taxonomy', 'cleanup_post_entity_taxonomy'])
    assert.equal((await owner.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'idx_pages_status_locale'`)).rowCount, 1)
  })
}
