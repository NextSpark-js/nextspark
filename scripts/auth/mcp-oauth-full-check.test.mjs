import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { databaseHost, devPassword, isLocalDatabaseUrl, scrub, summary } from './mcp-oauth-full-check.mjs'

const script = fileURLToPath(new URL('./mcp-oauth-full-check.mjs', import.meta.url))
// The database URLs and the password of whoever runs the tests are not part of them
const { DATABASE_URL: _url, DATABASE_SERVICE_URL: _service, MCP_FULL_CHECK_PASSWORD: _password, ...cleanEnv } = process.env
const run = (args, env = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...cleanEnv, ...env } })

/** A directory on the PATH holding a `psql` that only knows `--version`, so that no test needs the real client. */
function fakePsqlDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-full-psql-'))
  writeFileSync(path.join(dir, 'psql'), '#!/bin/sh\necho "psql (PostgreSQL) 18.0"\n')
  chmodSync(path.join(dir, 'psql'), 0o755)
  return dir
}

/** An app directory: with a config/dev.config.ts stating the password when `devConfig` is given, a `next` binary when `built`. */
function fakeApp({ devConfig, built = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-full-app-'))
  if (devConfig) {
    mkdirSync(path.join(dir, 'config'))
    writeFileSync(path.join(dir, 'config/dev.config.ts'), devConfig)
  }
  if (built) {
    mkdirSync(path.join(dir, 'node_modules/next/dist/bin'), { recursive: true })
    writeFileSync(path.join(dir, 'node_modules/next/dist/bin/next'), '')
  }
  return dir
}

const LOCAL = 'postgresql://owner@127.0.0.1:5432/app'
const DEV_CONFIG = `devKeyring: { users: [ { email: 'carlos.mendoza@nextspark.dev', name: 'Carlos', password: 'sample-pw-1' } ] }`

test('a missing --app exits 2 and prints the usage', () => {
  const r = run([])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /usage: mcp-oauth-full-check\.mjs --app/)
})

test('a database on another host exits 2 and says why, whichever option names it', () => {
  const remote = run(['--app', fakeApp(), '--database-url', 'postgresql://owner:secret@db.example.com:5432/app'], { PATH: fakePsqlDir() })
  assert.equal(remote.status, 2, remote.stdout + remote.stderr)
  assert.match(remote.stderr, /--database-url points at the host "db\.example\.com"/)
  assert.match(remote.stderr, /only runs on a database on localhost, 127\.0\.0\.1 or ::1/)
  assert.doesNotMatch(remote.stdout + remote.stderr, /secret/)

  const rls = run(['--app', fakeApp(), '--database-url', LOCAL, '--rls-database-url', 'postgresql://app:secret@neon.tech/app'], { PATH: fakePsqlDir() })
  assert.equal(rls.status, 2, rls.stdout + rls.stderr)
  assert.match(rls.stderr, /--rls-database-url points at the host "neon\.tech"/)
})

test('the database of the environment or of the app\'s .env is held to the same rule', () => {
  const fromEnvironment = run(['--app', fakeApp()], { DATABASE_URL: 'postgresql://owner@db.example.com/app', PATH: fakePsqlDir() })
  assert.equal(fromEnvironment.status, 2)
  assert.match(fromEnvironment.stderr, /db\.example\.com/)
  const noDatabase = run(['--app', fakeApp()], { PATH: fakePsqlDir() })
  assert.equal(noDatabase.status, 2)
  assert.match(noDatabase.stderr, /no owner database/)
})

test('a missing psql exits 2 and says so', () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-full-nopsql-'))
  const r = run(['--app', fakeApp({ devConfig: DEV_CONFIG, built: true }), '--database-url', LOCAL], { PATH: empty })
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stderr, /psql is not on the PATH/)
})

test('a sample password that is nowhere exits 2 and names the variable to set', () => {
  const r = run(['--app', fakeApp({ built: true }), '--database-url', LOCAL], { PATH: fakePsqlDir() })
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stderr, /MCP_FULL_CHECK_PASSWORD/)
})

test('an --app that is not a built project exits 2', () => {
  const r = run(['--app', fakeApp({ devConfig: DEV_CONFIG }), '--database-url', LOCAL], { PATH: fakePsqlDir() })
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stderr, /not found: --app must be an installed, built project/)
  assert.doesNotMatch(r.stdout + r.stderr, /sample-pw-1/)
})

test('the host of a database URL is the machine the battery would change', () => {
  assert.equal(databaseHost('postgresql://u:p@db.example.com:5432/x'), 'db.example.com')
  assert.equal(databaseHost('postgresql://u@[::1]:5432/x'), '::1')
  assert.equal(databaseHost('not a url'), null)
  for (const url of ['postgresql://u@localhost/x', 'postgres://u:p@127.0.0.1:55433/x', 'postgresql://u@[::1]/x']) assert.equal(isLocalDatabaseUrl(url), true, url)
  // the tricks of a URL that only looks local
  for (const url of ['postgresql://u@db.example.com/x', 'postgresql://localhost@db.example.com/x', 'postgresql://u@localhost.example.com/x', 'postgresql://u@127.0.0.1.example.com/x', 'postgresql://u@10.0.0.5/x', 'postgresql:///x?host=db.example.com', '', undefined]) {
    assert.equal(isLocalDatabaseUrl(url), false, String(url))
  }
})

test('the sample password is read from the user\'s own entry of devKeyring, and from no other', () => {
  const text = `users: [
    { id: 'a', email: 'a@x.test', name: 'A', teamRoles: 'x' },
    { id: 'b', email: 'b@x.test', name: 'B', password: "pw-b", teamRoles: 'x' },
    { id: 'c', email: 'c@x.test', password: 'pw-c' },
  ]`
  assert.equal(devPassword(text, 'b@x.test'), 'pw-b')
  assert.equal(devPassword(text, 'c@x.test'), 'pw-c')
  assert.equal(devPassword(text, 'a@x.test'), undefined)
  assert.equal(devPassword(text, 'nobody@x.test'), undefined)
})

test('a message shows no token, code or password', () => {
  assert.equal(scrub('{"access_token":"aaa.bbb","scope":"x"} Test-pw-1', 'Test-pw-1'), '{"access_token":"[redacted]","scope":"x"} [redacted]')
  assert.equal(scrub({ location: 'http://127.0.0.1:1/cb?code=abc&state=s' }), '{"location":"http://127.0.0.1:1/cb?code=[redacted]&state=s"}')
  assert.equal(scrub(undefined), 'undefined')
  // cut inside the quotes, or a bare JWT
  assert.equal(scrub('200 {"access_token":"eyJ0eXAiOiJhdCtqd3QiLCJh'), '200 {"access_token":"[redacted]')
  assert.equal(scrub('Bearer eyJhbGciOiJFZERTQSJ9.eyJpc3MiOiJ4In0.c2ln ok'), 'Bearer [redacted] ok')
})

test('the summary counts the checks and lists the ones that failed', () => {
  const checks = [{ name: 'a', pass: true }, { name: 'b', pass: false, detail: 'why' }, { name: 'c', pass: true }]
  const result = summary(checks)
  assert.equal(result.line, '2 of 3 checks passed')
  assert.deepEqual(result.failed.map((c) => c.name), ['b'])
  assert.equal(summary([]).line, '0 of 0 checks passed')
})
