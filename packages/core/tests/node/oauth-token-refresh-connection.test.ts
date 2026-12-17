import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * `pgbouncer=true` is not a Postgres setting: `pg` reads it as an unknown config key and sends nothing to the server (measured: named
 * statements work, no startup parameter). Better Auth adds it only for a pooler URL (lib/auth.ts, tested there); the token refresh pool used to
 * add it to every URL, which said nothing true about the connection.
 */
test('the OAuth token refresh pool connects with the DATABASE_URL as it is', () => {
  const source = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/lib/oauth/token-refresh.ts'), 'utf8')
  assert.doesNotMatch(source, /pgbouncer/)
  assert.match(source, /connectionString: databaseUrl,/)
})
