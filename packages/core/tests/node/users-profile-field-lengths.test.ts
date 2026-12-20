/**
 * Migration 049 against a real PostgreSQL: an account whose first or last name, or avatar URL, is past the limits the
 * write paths now apply is brought within them (the name is rebuilt from the cut parts), every other row is left as it
 * is, and running it again changes nothing.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'

const MIGRATION = '049_users_profile_field_lengths.sql'

test('migration 049 cuts long names and clears long avatars', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 240000 }, async (t) => {
  const db = await cutoverDatabase(t, { except: [MIGRATION] })
  const insert = (id: string, first: string | null, last: string | null, image: string | null, name?: string) =>
    db.owner.query(
      `INSERT INTO users (id, email, role, "emailVerified", "firstName", "lastName", image, "createdAt", "updatedAt") VALUES ($1, $1 || '@example.com', 'member', true, $2, $3, $4, now(), now())`,
      [id, first, last, image]
    ).then(() => name === undefined ? undefined : db.owner.query('UPDATE users SET name = $2 WHERE id = $1', [id, name]))
  await insert('long-first', 'A'.repeat(10000), 'Diaz', null)
  await insert('long-last', 'Ana', 'B'.repeat(150), 'https://example.com/a.png')
  await insert('long-image', 'Ana', 'Diaz', `https://example.com/${'x'.repeat(3000)}`)
  // update-user can set name alone, which the name trigger does not rebuild
  await insert('long-name', 'Ana', 'Diaz', null, 'N'.repeat(10000))
  await insert('fine', 'Luis', 'Paz', '/api/v1/media/files/a.png')
  const before = (await db.owner.query(`SELECT "updatedAt" FROM users WHERE id = 'fine'`)).rows[0]

  const run = () => db.owner.query(fs.readFileSync(path.join(CORE, 'migrations', MIGRATION), 'utf8'))
  await run()
  const rows = Object.fromEntries((await db.owner.query('SELECT id, name, "firstName", "lastName", image, "updatedAt" FROM users')).rows.map((r) => [r.id, r]))
  assert.equal(rows['long-first'].firstName, 'A'.repeat(100))
  assert.equal(rows['long-first'].name, `${'A'.repeat(100)} Diaz`)
  assert.equal(rows['long-last'].lastName, 'B'.repeat(100))
  assert.equal(rows['long-last'].image, 'https://example.com/a.png')
  assert.equal(rows['long-image'].image, null)
  assert.equal(rows['long-name'].name, 'Ana Diaz')
  assert.deepEqual([rows.fine.name, rows.fine.image, rows.fine.updatedAt], ['Luis Paz', '/api/v1/media/files/a.png', before.updatedAt])

  await run()
  const again = Object.fromEntries((await db.owner.query('SELECT id, name, "firstName", "lastName", image FROM users')).rows.map((r) => [r.id, r]))
  for (const id of Object.keys(again)) {
    const { updatedAt: _updatedAt, ...first } = rows[id]
    assert.deepEqual(again[id], first, id)
  }
})
