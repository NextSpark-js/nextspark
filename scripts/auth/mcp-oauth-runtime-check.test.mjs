import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import net from 'node:net'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { challengeOf, claimsOf, dotenvValue, pkcePair, redact, sameScopes } from './mcp-oauth-runtime-check.mjs'

test('a PKCE pair is a verifier and its S256 challenge', () => {
  const { verifier, challenge } = pkcePair()
  assert.match(verifier, /^[\w-]{43}$/)
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'))
  assert.notEqual(pkcePair().verifier, verifier)
})

test('the claims of a JWT are read from its payload, and nothing from what is not one', () => {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  assert.deepEqual(claimsOf(`${part({ alg: 'none' })}.${part({ aud: 'x', scope: 'a b' })}.sig`), { aud: 'x', scope: 'a b' })
  assert.deepEqual(claimsOf('opaque-token'), {})
  assert.deepEqual(claimsOf(undefined), {})
})

test('a Bearer challenge is read by parameter, quoted or bare', () => {
  assert.deepEqual(challengeOf('Bearer error="insufficient_scope", scope="offline_access tasks:read", resource_metadata="http://localhost:1/.well-known/x", max_age=5'), {
    error: 'insufficient_scope',
    scope: 'offline_access tasks:read',
    resource_metadata: 'http://localhost:1/.well-known/x',
    max_age: '5',
  })
  assert.deepEqual(challengeOf(null), {})
})

test('a value is read from the text of a .env file: quotes off, the last assignment wins, another name is not it', () => {
  const text = 'OTHER_DATABASE_URL=no\nDATABASE_URL="postgresql://a"\n# DATABASE_URL=commented\nexport DATABASE_URL=postgresql://b?sslmode=disable \nDATABASE_URL_EXTRA=no\n'
  assert.equal(dotenvValue(text, 'DATABASE_URL'), 'postgresql://b?sslmode=disable')
  assert.equal(dotenvValue("A='one'\n", 'A'), 'one')
  assert.equal(dotenvValue(text, 'MISSING'), undefined)
})

test('a message shows no token, code or secret', () => {
  assert.equal(redact('{"access_token":"aaa.bbb.ccc","refresh_token":"rrr","scope":"tasks:read","code":"ccc"}'), '{"access_token":"[redacted]","refresh_token":"[redacted]","scope":"tasks:read","code":"[redacted]"}')
  assert.equal(redact('http://127.0.0.1:53999/callback?code=abc123&state=s&iss=x'), 'http://127.0.0.1:53999/callback?code=[redacted]&state=s&iss=x')
  assert.equal(redact('/login?code_challenge=keep&client_id=c'), '/login?code_challenge=keep&client_id=c')
})

test('scopes compare as sets', () => {
  assert.equal(sameScopes('tasks:write offline_access  tasks:read', 'offline_access tasks:read tasks:write'), true)
  assert.equal(sameScopes('offline_access tasks:read', 'offline_access tasks:read tasks:write'), false)
  assert.equal(sameScopes(undefined, ''), true)
})

// A stand-in for `next start`: the routes of MCP browser sign-in behaving as the real ones do, with one thing broken
// on request. Its tokens are unsigned and its "secrets" are marked, so a test can look for them in the output.
const FAKE_NEXT = `
const http = require('node:http')
const crypto = require('node:crypto')
const port = Number(process.argv[process.argv.indexOf('-p') + 1])
const broken = process.env.FAKE_BREAK
const origin = process.env.NEXT_PUBLIC_APP_URL
const issuer = origin + '/api/auth'
const resource = origin + '/api/mcp'
const metadata = origin + '/.well-known/oauth-protected-resource/api/mcp'
const TOOLS = { app_list_tasks: 'tasks:read', app_create_task: 'tasks:write', app_list_pages: 'pages:read' }
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const state = { codes: new Map(), tasks: [], serial: 0, scope: '', refresh: null, accessAlive: false, refreshAlive: false }
const expected = Object.entries(JSON.parse(process.env.FAKE_EXPECT_ENV || '{}')).filter(([name, value]) => process.env[name] !== value)
function tokens() {
  const now = Math.floor(Date.now() / 1000)
  state.accessAlive = state.refreshAlive = true
  state.refresh = 'SECRET-REFRESH-' + (broken === 'refresh-same' ? 0 : ++state.serial)
  const claims = { iss: issuer, aud: broken === 'token-aud' ? origin : resource, team_id: broken === 'token-team' ? 'team-other' : 'team-1', azp: 'client-1', scope: state.scope, iat: now, exp: now + 600 }
  return { access_token: part({ alg: 'none' }) + '.' + part(claims) + '.SECRETSIG', refresh_token: state.refresh, token_type: 'Bearer', expires_in: 600, scope: state.scope }
}
http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', async () => {
    const send = (status, json, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(json)) }
    const url = new URL(req.url, origin)
    const route = req.method + ' ' + url.pathname
    const session = (req.headers.cookie || '').includes('better-auth.session_token=')
    const bearer = (req.headers.authorization || '').replace('Bearer ', '')
    const form = Object.fromEntries(new URLSearchParams(body))
    let data = {}
    try { data = JSON.parse(body) } catch {}

    if (route === 'GET /login') return send(200, {})
    if (route === 'GET /.well-known/oauth-protected-resource/api/mcp') {
      if (expected.length) { console.error('unexpected environment: ' + expected.map(([name]) => name + '=' + process.env[name]).join(', ')); return send(500, {}) }
      return send(200, { resource: broken === 'discovery-resource' ? 'http://localhost:1/api/mcp' : resource, authorization_servers: [issuer], scopes_supported: ['pages:read', 'pages:write', 'tasks:read', 'tasks:write'] })
    }
    if (route === 'GET /.well-known/oauth-authorization-server/api/auth') {
      return send(200, { issuer, authorization_endpoint: issuer + '/oauth2/authorize', token_endpoint: issuer + '/oauth2/token', code_challenge_methods_supported: broken === 'discovery-methods' ? ['plain', 'S256'] : ['S256'] })
    }
    if (route === 'POST /api/auth/email-otp/send-verification-otp') {
      send(200, { success: true })
      if (broken !== 'sign-in-mail') await fetch(process.env.RESEND_BASE_URL + '/emails', { method: 'POST', body: JSON.stringify({ to: [data.email], subject: '123456 is your code' }) })
      return
    }
    if (route === 'POST /api/auth/sign-in/email-otp') {
      return data.otp === '123456' && broken !== 'sign-in' ? send(200, { ok: true }, { 'set-cookie': 'better-auth.session_token=tok; Path=/; HttpOnly' }) : send(401, { code: 'INVALID_OTP' })
    }
    if (route === 'GET /api/internal/oauth-team') {
      if (!session) return send(401, {})
      return send(200, { data: broken === 'two-teams' ? [{ id: 'team-1', role: 'owner' }, { id: 'team-2', role: 'member' }] : [{ id: 'team-1', role: 'owner' }] })
    }
    if (route === 'POST /api/auth/oauth2/create-client') return session && broken !== 'client' ? send(200, { client_id: 'client-1' }) : send(403, {})
    if (route === 'GET /api/auth/oauth2/authorize') {
      const page = !session && broken !== 'authorize-open' ? '/login' : broken === 'authorize-team' ? '/oauth/select-team' : '/oauth/consent'
      res.writeHead(302, { location: page + url.search + '&sig=signed' })
      return res.end()
    }
    if (route === 'POST /api/auth/oauth2/consent') {
      if (broken === 'hang') return
      const asked = new URLSearchParams(data.oauth_query)
      const code = 'SECRET-CODE-' + ++state.serial
      state.codes.set(code, { challenge: asked.get('code_challenge'), scope: broken === 'consent-widen' ? asked.get('scope') : data.scope })
      const back = new URLSearchParams({ code, state: asked.get('state') })
      if (broken !== 'consent-iss') back.set('iss', issuer)
      return send(200, { url: asked.get('redirect_uri') + '?' + back })
    }
    if (route === 'POST /api/auth/oauth2/token') {
      if (broken === 'crash') process.exit(1)
      if (form.grant_type === 'authorization_code') {
        const grant = state.codes.get(form.code)
        state.codes.delete(form.code)
        if (!grant || form.resource !== resource || crypto.createHash('sha256').update(form.code_verifier || '').digest('base64url') !== grant.challenge) return send(400, { error: 'invalid_grant' })
        state.scope = grant.scope
        return send(200, tokens())
      }
      if (broken === 'refresh' || !state.refreshAlive || form.refresh_token !== state.refresh) return send(400, { error: 'invalid_grant' })
      return send(200, tokens())
    }
    if (route === 'GET /api/v1/tasks') {
      if (bearer) return broken === 'audience' ? send(200, { data: [] }) : send(401, {})
      return session ? send(200, { data: state.tasks }) : send(401, {})
    }
    if (url.pathname === '/api/internal/oauth-connections') {
      if (!session) return send(401, {})
      if (req.method === 'GET') return send(200, { data: state.refreshAlive && broken !== 'connections' ? [{ clientId: 'client-1', teamId: 'team-1', scopes: ['tasks:read', 'tasks:write'] }] : [] })
      state.accessAlive = broken === 'disconnect-access'
      state.refreshAlive = broken === 'disconnect-refresh'
      return send(200, { success: true })
    }
    if (route === 'POST /api/mcp') {
      if (!bearer) return send(401, {}, broken === 'challenge' ? {} : { 'www-authenticate': 'Bearer resource_metadata="' + metadata + '"' })
      if (!state.accessAlive) return send(401, {})
      const scopes = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url')).scope.split(' ')
      const result = (value) => send(200, { jsonrpc: '2.0', id: data.id, result: value })
      if (data.method === 'initialize') return result({ serverInfo: { name: 'fake', version: '0' } })
      if (data.method === 'tools/list') return result({ tools: Object.keys(TOOLS).filter((name) => broken !== 'tools' || name !== 'app_create_task').map((name) => ({ name })) })
      const name = data.params.name
      if (!scopes.includes(TOOLS[name]) && broken !== 'scope-refused') {
        return send(403, {}, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="offline_access ' + TOOLS[name] + ' tasks:read", resource_metadata="' + metadata + '"' })
      }
      if (name === 'app_create_task' && broken !== 'write') state.tasks.push({ title: data.params.arguments.title })
      return result({ content: [{ type: 'text', text: 'done' }], isError: broken === 'read' && name === 'app_list_tasks' })
    }
    send(404, {})
  })
}).listen(port, '127.0.0.1')
`

// The check starts the app on a port and a stand-in mail server on the next one, so a test takes a free pair at the
// moment it runs: a fixed port is one another process, or a run still shutting down, may already hold.
async function freePortPair() {
  const listen = (server, port) => new Promise((resolve) => { server.once('error', () => resolve(false)); server.listen(port, '127.0.0.1', () => resolve(true)) })
  const close = (server) => new Promise((resolve) => server.close(resolve))
  for (;;) {
    const first = net.createServer()
    await listen(first, 0)
    const port = first.address().port
    const second = net.createServer()
    const free = port < 65000 && (await listen(second, port + 1))
    await close(first)
    if (free) await close(second)
    if (free) return port
  }
}

const script = fileURLToPath(new URL('./mcp-oauth-runtime-check.mjs', import.meta.url))
// The database URLs of whoever runs the tests are not part of them
const { DATABASE_URL: _url, DATABASE_SERVICE_URL: _service, ...cleanEnv } = process.env
const run = (args, env = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...cleanEnv, ...env } })
const STEPS = ['discovery', 'challenge', 'sign-in', 'client', 'authorize', 'consent', 'token', 'audience', 'tools', 'read', 'write', 'scope-refused', 'refresh', 'connections', 'disconnect']

function fakeProject(dotenv) {
  const dir = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-runtime-'))
  const bin = path.join(dir, 'node_modules/next/dist/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(path.join(bin, 'next'), FAKE_NEXT)
  chmodSync(path.join(bin, 'next'), 0o755)
  if (dotenv) writeFileSync(path.join(dir, '.env'), dotenv)
  return dir
}

test('a missing --app exits 2', () => {
  assert.equal(run([]).status, 2)
})

test('an --app that is not a built project exits 2', async () => {
  assert.equal(run(['--app', mkdtempSync(path.join(tmpdir(), 'mcp-oauth-runtime-')), '--port', String(await freePortPair())]).status, 2)
})

test('a working server passes every step, as the owner and saying that row-level security is not exercised', async () => {
  const r = run(['--app', fakeProject(), '--port', String(await freePortPair())], { FAKE_EXPECT_ENV: JSON.stringify({ MCP_ENABLED: 'true', MCP_OAUTH_ACCEPT_RISKS: 'no-shared-rate-limit,rls-not-enforced' }) })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  for (const step of STEPS) assert.match(r.stdout, new RegExp(`ok   ${step}\\b`))
  assert.match(r.stdout, /accepts rls-not-enforced/)
  assert.match(r.stdout, new RegExp(`${STEPS.length} step\\(s\\) passed$`, 'm'))
})

test('with --rls-database-url the server connects as that role, keeps the project URL for system work and accepts one risk', async () => {
  const expected = { DATABASE_URL: 'postgresql://app-role@db/app', DATABASE_SERVICE_URL: 'postgresql://owner@db/app', MCP_OAUTH_ACCEPT_RISKS: 'no-shared-rate-limit' }
  const args = async (dotenv) => ['--app', fakeProject(dotenv), '--port', String(await freePortPair()), '--rls-database-url', expected.DATABASE_URL]
  const fromEnvFile = run(await args('NODE_ENV="production"\nDATABASE_URL="postgresql://owner@db/app"\n'), { FAKE_EXPECT_ENV: JSON.stringify(expected) })
  assert.equal(fromEnvFile.status, 0, fromEnvFile.stdout + fromEnvFile.stderr)
  assert.match(fromEnvFile.stdout, /with row-level security applied to the app connection/)
  const fromEnvironment = run(await args('DATABASE_URL="postgresql://not-this-one@db/app"\n'), { DATABASE_URL: expected.DATABASE_SERVICE_URL, FAKE_EXPECT_ENV: JSON.stringify(expected) })
  assert.equal(fromEnvironment.status, 0, fromEnvironment.stdout + fromEnvironment.stderr)
})

test('--rls-database-url without a DATABASE_URL of the project exits 2', async () => {
  const r = run(['--app', fakeProject(), '--port', String(await freePortPair()), '--rls-database-url', 'postgresql://app-role@db/app'])
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stderr, /needs the project's own DATABASE_URL/)
})

// Each break is one behaviour of the feature gone wrong; the run must exit 1 and say which step saw it
const BREAKS = [
  ['discovery-resource', 'discovery'],
  ['discovery-methods', 'discovery'],
  ['challenge', 'challenge'],
  ['sign-in', 'sign-in'],
  ['two-teams', 'sign-in'],
  ['client', 'client'],
  ['authorize-open', 'authorize'],
  ['authorize-team', 'authorize'],
  ['consent-iss', 'consent'],
  ['hang', 'consent'],
  ['consent-widen', 'token'],
  ['token-aud', 'token'],
  ['token-team', 'token'],
  ['crash', 'token'],
  ['audience', 'audience'],
  ['tools', 'tools'],
  ['read', 'read'],
  ['write', 'write'],
  ['scope-refused', 'scope-refused'],
  ['refresh', 'refresh'],
  ['refresh-same', 'refresh'],
  ['connections', 'connections'],
  ['disconnect-access', 'disconnect'],
  ['disconnect-refresh', 'disconnect'],
]
BREAKS.forEach(([broken, step]) => {
  test(`a break in ${broken} exits 1 and names the step ${step}`, async () => {
    const r = run(['--app', fakeProject(), '--port', String(await freePortPair()), '--request-timeout', '1500'], { FAKE_BREAK: broken })
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stderr, new RegExp(`step "${step}" failed`))
    // what the fake server marks as secret (refresh tokens, codes, the signature of an access token) is in no message
    assert.doesNotMatch(r.stdout + r.stderr, /SECRET/)
  })
})

test('a mail that never arrives fails the sign-in step', async () => {
  const r = run(['--app', fakeProject(), '--port', String(await freePortPair())], { FAKE_BREAK: 'sign-in-mail' })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /step "sign-in" failed: no mail/)
})

test('a failed message shows that a token was there, redacted', async () => {
  const r = run(['--app', fakeProject(), '--port', String(await freePortPair())], { FAKE_BREAK: 'refresh-same' })
  assert.match(r.stderr, /"refresh_token":"\[redacted\]"/)
})
