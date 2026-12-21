import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  ASKED_SCOPE, REDIRECT, authorizeUrl, callbackOf, countPublicClient, countTooMany, expectedScope, mayCapture, sameWords, scopeOfBox, serverEnvironment,
} from './mcp-oauth-browser-check.mjs'

const script = fileURLToPath(new URL('./mcp-oauth-browser-check.mjs', import.meta.url))
// The database URLs and the password of whoever runs the tests are not part of them
const { DATABASE_URL: _url, DATABASE_SERVICE_URL: _service, MCP_FULL_CHECK_PASSWORD: _password, ...cleanEnv } = process.env
const run = (args, env = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...cleanEnv, ...env } })

/** A directory on the PATH holding a `psql` that only knows `--version`, so that no test needs the real client. */
function fakePsqlDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-browser-psql-'))
  writeFileSync(path.join(dir, 'psql'), '#!/bin/sh\necho "psql (PostgreSQL) 18.0"\n')
  chmodSync(path.join(dir, 'psql'), 0o755)
  return dir
}

test('a missing --app exits 2 and prints the usage', () => {
  const r = run([])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /usage: mcp-oauth-browser-check\.mjs --app/)
})

test('a database on another host exits 2 and says why, whichever option names it', () => {
  const app = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-browser-app-'))
  const remote = run(['--app', app, '--database-url', 'postgresql://owner:secret@db.example.com:5432/app'], { PATH: fakePsqlDir() })
  assert.equal(remote.status, 2, remote.stdout + remote.stderr)
  assert.match(remote.stderr, /--database-url points at the host "db\.example\.com"/)
  assert.match(remote.stderr, /only runs on a database on localhost, 127\.0\.0\.1 or ::1/)
  assert.doesNotMatch(remote.stdout + remote.stderr, /secret/)

  const rls = run(['--app', app, '--database-url', 'postgresql://owner@127.0.0.1:5432/app', '--rls-database-url', 'postgresql://app:secret@neon.tech/app'], { PATH: fakePsqlDir() })
  assert.equal(rls.status, 2, rls.stdout + rls.stderr)
  assert.match(rls.stderr, /--rls-database-url points at the host "neon\.tech"/)
})

test('an app directory that is not built exits 2', () => {
  const app = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-browser-app-'))
  const r = run(['--app', app, '--database-url', 'postgresql://owner@127.0.0.1:5432/app'], { PATH: fakePsqlDir(), MCP_FULL_CHECK_PASSWORD: 'sample' })
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stderr, /must be an installed, built project/)
})

test('callbackOf reads what the redirect carries, and null for what it does not', () => {
  assert.deepEqual(callbackOf(`${REDIRECT}?code=abc&state=st&iss=http%3A%2F%2Flocalhost%3A3995%2Fapi%2Fauth`), { code: 'abc', state: 'st', iss: 'http://localhost:3995/api/auth', error: null })
  assert.deepEqual(callbackOf(`${REDIRECT}?error=access_denied&state=st`), { code: null, state: 'st', iss: null, error: 'access_denied' })
})

test('authorizeUrl asks for S256 PKCE, the resource and the redirect URI', () => {
  const url = new URL(authorizeUrl('http://localhost:3995', { clientId: 'c1', state: 's', challenge: 'ch' }))
  assert.equal(url.pathname, '/api/auth/oauth2/authorize')
  assert.equal(url.searchParams.get('resource'), 'http://localhost:3995/api/mcp')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT)
  assert.equal(url.searchParams.get('scope'), ASKED_SCOPE)
})

test('scopeOfBox turns the data-cy of a permission box into its scope', () => {
  assert.equal(scopeOfBox('oauth-consent-tasks-write'), 'tasks:write')
  assert.equal(scopeOfBox('oauth-consent-blog-posts-read'), 'blog-posts:read')
})

test('expectedScope keeps what is not an entity permission and what stayed ticked', () => {
  assert.equal(expectedScope('tasks:read tasks:write customers:read offline_access', ['tasks:read', 'tasks:write']), 'offline_access tasks:read tasks:write')
  assert.equal(expectedScope('tasks:read offline_access', []), 'offline_access')
})

test('sameWords compares scope strings as sets', () => {
  assert.ok(sameWords('a b', 'b  a a'))
  assert.ok(!sameWords('a b', 'a'))
})

test('the requests for the client and the refusals are counted from the recorded answers', () => {
  const seen = ['GET /api/auth/oauth2/public-client 200', 'GET /api/auth/oauth2/public-client 429', 'POST /api/auth/sign-in/email 200']
  assert.equal(countPublicClient(seen), 2)
  assert.equal(countTooMany(seen), 1)
})

test('only the pages after sign-in may be screenshotted, never the login page', () => {
  assert.ok(mayCapture('http://localhost:3995/oauth/consent?client_id=x'))
  assert.ok(mayCapture('http://localhost:3995/oauth/select-team'))
  assert.ok(!mayCapture('http://localhost:3995/login?sig=x'))
  assert.ok(!mayCapture('about:blank'))
})

test('the server environment: the full check\'s database roles and risks, the owner URL is the service URL only with a row-level-security role', () => {
  const base = { env: { DISABLE_RATE_LIMITING: '1', MCP_OAUTH_ENABLED: 'false', KEEP: 'yes' }, ownerUrl: 'postgresql://o@127.0.0.1/db', port: 3995, uploadsDir: '/tmp/up' }
  const owner = serverEnvironment(base)
  assert.equal(owner.DATABASE_URL, base.ownerUrl)
  assert.equal(owner.DATABASE_SERVICE_URL, undefined)
  assert.equal(owner.KEEP, 'yes')
  assert.equal(owner.DISABLE_RATE_LIMITING, undefined)
  assert.equal(owner.MCP_OAUTH_ENABLED, undefined)
  assert.equal(owner.MCP_OAUTH_ACCEPT_RISKS, 'no-shared-rate-limit,rls-not-enforced')
  const rls = serverEnvironment({ ...base, rlsUrl: 'postgresql://a@127.0.0.1/db' })
  assert.equal(rls.DATABASE_URL, 'postgresql://a@127.0.0.1/db')
  assert.equal(rls.DATABASE_SERVICE_URL, base.ownerUrl)
  assert.equal(rls.MCP_OAUTH_ACCEPT_RISKS, 'no-shared-rate-limit')
  assert.equal(rls.NEXT_PUBLIC_APP_URL, 'http://localhost:3995')
})

test('the server runs in demo mode, with no credentials of a real service and a local uploads directory', () => {
  const env = serverEnvironment({
    env: { RESEND_API_KEY: 'x', SMTP_HOST: 'h', S3_BUCKET: 'b', STRIPE_SECRET_KEY: 's', NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'p', BLOB_READ_WRITE_TOKEN: 't', PATH: '/bin' },
    ownerUrl: 'postgresql://o@127.0.0.1/db', port: 3995, uploadsDir: '/tmp/up',
  })
  assert.equal(env.NEXTSPARK_DEMO_MODE, 'true')
  assert.equal(env.EMAIL_PROVIDER, 'console')
  assert.equal(env.STORAGE_DRIVER, 'local')
  assert.equal(env.UPLOADS_DIR, '/tmp/up')
  assert.equal(env.PATH, '/bin')
  for (const name of ['RESEND_API_KEY', 'SMTP_HOST', 'S3_BUCKET', 'STRIPE_SECRET_KEY', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'BLOB_READ_WRITE_TOKEN']) {
    assert.equal(env[name], undefined, name)
  }
})
