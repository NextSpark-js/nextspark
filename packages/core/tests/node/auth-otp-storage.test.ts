/**
 * Email codes are stored encrypted with the server secret (lib/auth/otp-storage), and `nextspark auth:otp <email>`
 * (scripts/db/read-otp.mjs) reads the current one back with the project's secret, against a real PostgreSQL with core's
 * migrations: it prints the code and nothing else, refuses without a secret, and a plain code stored before the upgrade
 * reads as no code instead of failing.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { encryptedOtpStorage } from '../../src/lib/auth/otp-storage'

const SECRET = 'a-test-secret-of-at-least-thirty-two-characters'
const SCRIPT = path.join(CORE, 'scripts/db/read-otp.mjs')

test('encrypted storage: the digits are not stored, the same secret reads them, a plain or foreign value matches no code', async () => {
  const storage = encryptedOtpStorage(async () => SECRET)
  const stored = await storage.encrypt('482913')
  assert.ok(!stored.includes('482913'))
  assert.equal(await storage.decrypt(stored), '482913')
  // Better Auth compares the decrypted value with the submitted code: an unreadable value equals no code a person can submit
  for (const unreadable of [await storage.decrypt('482913'), await encryptedOtpStorage(async () => `${SECRET}-other`).decrypt(stored)]) {
    assert.ok(unreadable.length > 0 && !['', '482913'].includes(unreadable))
  }
  assert.notEqual(await storage.decrypt('482913'), await storage.decrypt('482913'))
})

test('nextspark auth:otp reads the current code', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 240000 }, async (t) => {
  const db = await cutoverDatabase(t)
  const run = (email: string, env: Record<string, string>) => {
    const result = spawnSync(process.execPath, [SCRIPT, email], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', DATABASE_URL: db.ownerUrl, ...env } })
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }
  const store = (identifier: string, value: string) =>
    db.owner.query(`INSERT INTO "verification" (id, identifier, value, "expiresAt") VALUES (gen_random_uuid()::text, $1, $2, now() + interval '5 minutes')`, [identifier, value])

  await store('sign-in-otp-ana@example.com', `${await encryptedOtpStorage(async () => SECRET).encrypt('482913')}:0`)
  const read = run('Ana@Example.com', { BETTER_AUTH_SECRET: SECRET })
  assert.equal(read.status, 0, read.stderr)
  assert.equal(read.stdout, '482913\n')

  const noSecret = run('ana@example.com', {})
  assert.equal(noSecret.status, 1)
  assert.equal(noSecret.stdout, '')
  assert.match(noSecret.stderr, /No secret/)

  const otherSecret = run('ana@example.com', { BETTER_AUTH_SECRET: `${SECRET}-other` })
  assert.equal(otherSecret.status, 1)
  assert.equal(otherSecret.stdout, '')

  // versioned secrets: the envelope names the version
  const versioned = { keys: new Map([[2, 'second-secret-of-at-least-thirty-two-chars']]), currentVersion: 2 }
  await store('forget-password-otp-luis@example.com', `${await encryptedOtpStorage(async () => versioned).encrypt('100200')}:1`)
  const fromVersioned = run('luis@example.com', { BETTER_AUTH_SECRETS: '2:second-secret-of-at-least-thirty-two-chars', BETTER_AUTH_SECRET: SECRET })
  assert.equal(fromVersioned.status, 0, fromVersioned.stderr)
  assert.equal(fromVersioned.stdout, '100200\n')

  // a plain code from before the upgrade: no code to print, and a message saying to ask for a new one
  await store('sign-in-otp-old@example.com', '654321:0')
  const plain = run('old@example.com', { BETTER_AUTH_SECRET: SECRET })
  assert.equal(plain.status, 1)
  assert.equal(plain.stdout, '')
  assert.match(plain.stderr, /ask for a new one/)

  const none = run('nobody@example.com', { BETTER_AUTH_SECRET: SECRET })
  assert.equal(none.status, 1)
  assert.match(none.stderr, /No current code/)
})
