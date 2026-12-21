#!/usr/bin/env node
/**
 * MCP browser sign-in (OAuth 2.1) of the NextSpark dev app, the whole battery over HTTP and SQL. MANUAL ONLY.
 *
 * `mcp-oauth-runtime-check.mjs` runs one connection end to end on every pull request. This runs the checks behind
 * it: every protocol rule, every refusal and every state change of the feature, against the built `apps/dev` served
 * in production mode, with the sample users and teams that app seeds. It starts the app itself (`next start`, with
 * a local stand-in for the Resend API) and stops it at the end. The sections, in the order they run:
 *
 *   discovery            the resource and issuer metadata documents, PKCE S256 only, no registration endpoint, the JWKS
 *   challenge            the 401 of /api/mcp and the scopes it asks for
 *   team picker          a user in several teams chooses one per authorization; foreign teams, reuse and races
 *   consent              unticked permissions, a consent that asks for more, the token claims bound to the team
 *   mcp                  initialize, tools/list, a tool call, the audit row, x-team-id, the audience, API key plus token
 *   missing scopes       403 insufficient_scope before anything runs, in single calls and in batches
 *   invalid tokens       tampered, unsigned, HMAC-forged, edited, garbage, session JWT, a token with no resource
 *   protocol negatives   no PKCE, plain, wrong verifier, redirect URIs, unknown client, wildcard scopes, denied consent
 *   authorization        role changes, removal from a team and the end of the connection that follows
 *   refresh              rotation, scope that cannot widen, the reuse window, reuse revoking the whole family
 *   revocation           revoking a refresh token, bystander clients and teams, single-use codes and their replay
 *   audit trail          what was refused or not found is in the audit trail
 *   connected apps       the settings API: who sees whose connection, ending one, the owner and admin rights
 *   findings K, L, M     renewal racing a disconnection, the role held at consent, batch size, narrowing a consent
 *   permissions          editing what a connection may do, the scopes published and offered, retired scopes
 *   consent authority    the resource server reads the consent on every request, whatever the token says
 *   delete-consent       removing a consent through the authorization server's own endpoint, update-consent
 *   key rotation         a token signed after the signing key expired, the replaced key still published
 *   password change      changing the password ends the user's connections
 *   suspension           a suspended account loses access, refresh and new authorizations; deleting a user
 *   sign-out             signing out of the browser does not disconnect an application, by design
 *   concurrent team      20 simultaneous choices of one team for one authorization are all accepted
 *
 *   node scripts/auth/mcp-oauth-full-check.mjs --app <built apps/dev dir> [--port 3995]
 *        [--rls-database-url <url of a role row-level security applies to>] [--database-url <owner url>]
 *        [--json <file>] [--request-timeout 30000]
 *
 * It needs a database of its own on this machine: --database-url (default: DATABASE_URL of the environment, else of
 * the app's .env) is the owner connection the script itself uses, through `psql`, for what it asserts and for the
 * state it changes. It REFUSES (exit 2) any host but localhost, 127.0.0.1 or ::1, because the battery deletes every
 * consent of the database, suspends and demotes a sample user, changes and restores its password, expires the signing
 * key and creates OAuth clients and tasks. Never point it at a database other people use. The owner must be allowed
 * to switch triggers off (a superuser); otherwise the three "consent authority" checks are skipped and the run says so.
 *
 * The app needs the migrations with the sample data (`pnpm db:seed` in the repository root), and a production build
 * made with MCP_OAUTH_ENABLED=true (its nextspark.config.ts reads it at build time), NEXTSPARK_AUTH_RUNTIME_ONLY=email,google
 * and NEXT_PUBLIC_APP_URL=http://localhost:<port>: the MCP resource is that URL, fixed when the app is built. Run it from
 * the root of a checkout that has `psql` on the PATH.
 *
 * The sample users share one password, which is stated in the app's own config/dev.config.ts (`devKeyring`). The
 * script reads it from there; MCP_FULL_CHECK_PASSWORD in the environment takes precedence. It is never printed or
 * written: every message and the --json file pass through `redact`, which also removes the password itself.
 *
 * The production gate of the feature is handled as in the runtime check: `no-shared-rate-limit` is always accepted (there
 * is no Redis here); with --rls-database-url the server connects as that role (the owner URL becomes
 * DATABASE_SERVICE_URL) and `rls-not-enforced` has nothing to accept, without it the server connects as the owner and
 * accepts both, and row-level security is not exercised. The rate limiter stays on.
 *
 * Why it is not part of CI: it needs the seeded multi-team sample data of apps/dev, it takes minutes (the reuse window
 * of a refresh token is waited out, and the limits of the routes are respected), and it changes shared state in the
 * database. Run it by hand before a release that touches the feature, or by manual workflow dispatch.
 * Running it twice on one database works: it restores what it changes and its clients are new on every run.
 *
 * Every check runs, whatever the earlier ones did: a request that gets no answer within --request-timeout (ms) fails
 * the checks that needed it. At the end it prints `N of M checks passed` and lists the failed ones.
 * Exit 0 all checks passed, 1 at least one failed, 2 usage or environment error.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { startFakeResend, waitFor } from '../accessibility/axe-scan.mjs'
import { cookieHeader, updateJar } from './auth-runtime-check.mjs'
import { challengeOf, claimsOf, dotenvValue, pkcePair, redact, sameScopes } from './mcp-oauth-runtime-check.mjs'

/** A loopback redirect URI nothing listens on: the code is read from the Location the server answers with. */
const REDIRECT = 'http://127.0.0.1:53999/callback'
/** Carlos owns two teams and is a member of a third. */
export const EMAIL = 'carlos.mendoza@nextspark.dev'
const USER = 'usr-carlos-001'
export const TEAM = 'team-everpoint-001' // owner
export const OTHER_TEAM = 'team-riverstone-003' // member
const PASSWORD_ENV = 'MCP_FULL_CHECK_PASSWORD'
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1']

/** The host of a database URL, without brackets; null when it is not a URL. */
export function databaseHost(url) {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return null
  }
}

/** Whether the database URL points at this machine: the only place the battery may run. */
export function isLocalDatabaseUrl(url) {
  return LOCAL_HOSTS.includes(databaseHost(url))
}

/** The password of the `devKeyring` user with this email in the text of config/dev.config.ts; undefined when not stated. */
export function devPassword(text, email) {
  const at = String(text).indexOf(`'${email}'`)
  if (at < 0) return undefined
  const rest = String(text).slice(at)
  const end = rest.indexOf('}')
  return /\bpassword\s*:\s*(['"`])(.*?)\1/.exec(end < 0 ? rest : rest.slice(0, end))?.[2]
}

/** `text` as a message may show it: `redact`, and the password itself (when there is one) gone as well. */
export function scrub(text, password) {
  const shown = redact(typeof text === 'string' ? text : JSON.stringify(text) ?? String(text))
    // a message cut short by its author can end inside a quoted token, which `redact` does not see, and a JWT is recognized by its header
    .replace(/("(?:access_token|refresh_token|id_token|token|code|client_secret)"\s*:\s*")[^"]*$/, '$1[redacted]')
    .replace(/\beyJ[\w-]*(?:\.[\w-]*)*/g, '[redacted]')
  return password ? shown.split(password).join('[redacted]') : shown
}

/** `N of M checks passed` and the failed checks, as the run reports them. */
export function summary(checks) {
  const failed = checks.filter((c) => !c.pass)
  return { passed: checks.length - failed.length, total: checks.length, failed, line: `${checks.length - failed.length} of ${checks.length} checks passed` }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && k in o).map((k) => [k, o[k]]))

export class UsageError extends Error {}

function usage() {
  return 'usage: mcp-oauth-full-check.mjs --app <built apps/dev dir> [--port 3995] [--rls-database-url <url>] [--database-url <owner url>] [--json <file>] [--request-timeout 30000]'
}

/** The owner database URL, the password and psql: what the run needs before it starts anything. Throws UsageError. */
export function environmentOf(values) {
  const app = path.resolve(values.app)
  const envFile = path.join(app, '.env')
  const ownerUrl = values['database-url'] ?? process.env.DATABASE_URL ?? (existsSync(envFile) ? dotenvValue(readFileSync(envFile, 'utf8'), 'DATABASE_URL') : undefined)
  if (!ownerUrl) throw new UsageError('no owner database: pass --database-url, or set DATABASE_URL in the environment or in the app\'s .env')
  for (const [name, url] of [['--database-url', ownerUrl], ['--rls-database-url', values['rls-database-url']]]) {
    if (url && !isLocalDatabaseUrl(url)) {
      throw new UsageError(`${name} points at the host "${databaseHost(url) ?? 'not a URL'}": this battery deletes consents, suspends accounts, changes a password and rotates keys, so it only runs on a database on localhost, 127.0.0.1 or ::1`)
    }
  }
  const probe = spawnSync('psql', ['--version'], { encoding: 'utf8' })
  if (probe.error || probe.status !== 0) throw new UsageError('psql is not on the PATH: the battery asserts and changes state with it (install the PostgreSQL client)')
  const configFile = path.join(app, 'config/dev.config.ts')
  const password = process.env[PASSWORD_ENV] ?? (existsSync(configFile) ? devPassword(readFileSync(configFile, 'utf8'), EMAIL) : undefined)
  if (!password) throw new UsageError(`the password of the sample users is not in ${configFile} (devKeyring); set ${PASSWORD_ENV}`)
  const configText = existsSync(configFile) ? readFileSync(configFile, 'utf8') : ''
  // Every sample user has its own entry in devKeyring; one the file does not state shares the password of the first
  const passwordOf = (email) => process.env[PASSWORD_ENV] ?? devPassword(configText, email) ?? password
  return { app, ownerUrl, password, passwordOf }
}

async function main() {
  const { values } = parseArgs({
    options: {
      app: { type: 'string' },
      port: { type: 'string', default: '3995' },
      'rls-database-url': { type: 'string' },
      'database-url': { type: 'string' },
      json: { type: 'string' },
      'request-timeout': { type: 'string', default: '30000' },
    },
  })
  if (!values.app) throw new UsageError(usage())
  const { app, ownerUrl, password, passwordOf } = environmentOf(values)
  const nextBin = path.join(app, 'node_modules/next/dist/bin/next')
  if (!existsSync(nextBin)) throw new UsageError(`${nextBin} not found: --app must be an installed, built project`)

  const port = Number(values.port)
  const requestTimeout = Number(values['request-timeout'])
  const rlsUrl = values['rls-database-url']
  const base = `http://localhost:${port}`
  const api = `http://127.0.0.1:${port}`
  console.log(`mcp-oauth-full: database ${databaseHost(ownerUrl)}:${new URL(ownerUrl).port || '5432'} (owner)${rlsUrl ? `, the app connects as a row-level-security role on ${databaseHost(rlsUrl)}` : ': no --rls-database-url, the server connects as the owner and accepts rls-not-enforced, so row-level security is not exercised'}`)

  let resend, serverProc
  let serverLog = ''
  try {
    resend = await startFakeResend(port + 1)
    // The rate limiter stays on, and the runtime switch of the feature is the project's default: both are dropped
    const { DISABLE_RATE_LIMITING: _off, MCP_OAUTH_ENABLED: _switch, ...env } = process.env
    serverProc = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(port)], {
      cwd: app,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...env,
        DATABASE_URL: rlsUrl ?? ownerUrl,
        ...(rlsUrl ? { DATABASE_SERVICE_URL: ownerUrl } : {}),
        NODE_ENV: 'production',
        BETTER_AUTH_URL: base,
        NEXT_PUBLIC_APP_URL: base,
        NEXTSPARK_AUTH_RUNTIME_ONLY: 'email,google',
        RESEND_API_KEY: 're_mcpoauthfullcheckmcpoauthfullcheck',
        EMAIL_FROM: 'noreply@example.com',
        RESEND_BASE_URL: `http://127.0.0.1:${port + 1}`,
        MCP_ENABLED: 'true',
        MCP_OAUTH_ACCEPT_RISKS: rlsUrl ? 'no-shared-rate-limit' : 'no-shared-rate-limit,rls-not-enforced',
      },
    })
    serverProc.stdout.on('data', (c) => (serverLog += c))
    serverProc.stderr.on('data', (c) => (serverLog += c))
    if (!(await waitFor(`${api}/login`, 120_000))) throw new Error('the project did not start')

    const started = Date.now()
    const checks = await battery({ base, api, ownerUrl, passwordOf, requestTimeout })
    const result = summary(checks)
    console.log(`\nmcp-oauth-full: ${result.line} in ${Math.round((Date.now() - started) / 1000)} s${rlsUrl ? ', with row-level security applied to the app connection' : ''}`)
    if (result.failed.length) console.log(`mcp-oauth-full: FAILED:\n${result.failed.map((f) => `  - ${f.name}${f.detail ? `  (${f.detail})` : ''}`).join('\n')}`)
    if (values.json) writeFileSync(values.json, JSON.stringify(checks.map(({ name, pass, detail }) => ({ name, pass, detail })), null, 2))
    process.exitCode = result.failed.length ? 1 : 0
    if (result.failed.length) console.error(`mcp-oauth-full: server log tail\n${scrub(serverLog.slice(-1500), password)}`)
  } catch (error) {
    if (!(error instanceof UsageError)) console.error(`mcp-oauth-full: ${scrub(error.message, password)}${serverLog ? `\n--- server log ---\n${scrub(serverLog.slice(-3000), password)}` : ''}`)
    else throw error
    process.exitCode = 2
  } finally {
    serverProc?.kill()
    resend?.server.close()
  }
}

/** The battery: runs every check against the app at `base` and returns the list of `{ name, pass, detail }`. */
async function battery({ base, api, ownerUrl, passwordOf, requestTimeout }) {
  const PASSWORD = passwordOf(EMAIL)
  const RESOURCE = `${base}/api/mcp`
  const ISSUER = `${base}/api/auth`
  const checks = []
  const shown = (detail) => scrub(detail, PASSWORD).slice(0, 260)
  const check = (name, pass, detail) => {
    const text = detail === undefined ? '' : shown(detail)
    checks.push({ name, pass: !!pass, detail: text })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${text ? `  — ${text}` : ''}`)
  }
  /** A step a section needs before its checks that did not work: it fails the run, and the checks that follow fail on their own. */
  const setupFailed = (what) => check(`setup: ${what}`, false)

  // SQL goes through psql with the owner URL. A statement that fails is a failed check, not a crash.
  const sqlRaw = (q) => execFileSync('psql', ['-X', ownerUrl, '-Atc', q], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const sqlError = (e) => String(e.stderr || e.message).trim().split('\n')[0]
  const sql = (q) => {
    try {
      return sqlRaw(q)
    } catch (e) {
      setupFailed(`SQL failed: ${sqlError(e)}`)
      return undefined
    }
  }
  /** The error message of a statement the database refuses, '' when it runs. */
  const sqlRefusal = (q) => {
    try {
      sqlRaw(q)
      return ''
    } catch (e) {
      return sqlError(e)
    }
  }

  // The limiter of the app stays on (Better Auth: 20 token requests and 30 authorizations a minute per address, among others;
  // the routes of the feature have their own). A 429 means the request never reached its handler, so the run waits
  // for the time the server names and sends it again: no check sees a limit instead of the answer it asked about.
  const RATE_LIMIT_RETRIES = 6
  const limited = new Map()
  const waited = { seconds: 0 }
  const sent = new Map()

  function session() {
    const jar = new Map()
    return async function call(method, url, { body, form, headers = {}, cookies = true } = {}) {
      const target = new URL(url, base)
      for (let attempt = 0; ; attempt++) {
        let res, text
        try {
          sent.set(target.pathname, [...(sent.get(target.pathname) ?? []), Date.now()].slice(-200))
          res = await fetch(api + target.pathname + target.search, {
            method,
            redirect: 'manual',
            headers: {
              ...(body ? { 'content-type': 'application/json' } : {}),
              ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
              ...(cookies && jar.size ? { cookie: cookieHeader(jar) } : {}),
              ...(method === 'GET' ? {} : { origin: base }),
              ...headers,
            },
            body: body ? JSON.stringify(body) : form ? new URLSearchParams(form).toString() : undefined,
            signal: AbortSignal.timeout(requestTimeout),
          })
          text = await res.text()
        } catch (e) {
          // No answer: status 0, which no check expects
          return { status: 0, location: undefined, json: undefined, text: '', headers: new Headers(), error: `${method} ${target.pathname} got no answer within ${requestTimeout} ms: ${e.cause?.code ?? e.message}` }
        }
        if (res.status === 429 && attempt < RATE_LIMIT_RETRIES) {
          const seconds = Math.min(70, Math.max(1, Number(res.headers.get('x-retry-after') ?? res.headers.get('retry-after')) || 10)) + 1
          limited.set(target.pathname, (limited.get(target.pathname) ?? 0) + 1)
          waited.seconds += seconds
          console.log(`… ${method} ${target.pathname} was rate limited: waiting ${seconds} s`)
          await sleep(seconds * 1000)
          continue
        }
        updateJar(jar, res.headers.getSetCookie())
        let json
        try { json = JSON.parse(text) } catch { /* not JSON */ }
        return { status: res.status, location: res.headers.get('location') ?? json?.url, json, text, headers: res.headers }
      }
    }
  }
  /** Waits until fewer than `max` requests to `route` were sent in the last `windowMs`: a burst that must not meet its limit. */
  const quiet = async (route, max, windowMs = 60_000) => {
    for (;;) {
      const recent = (sent.get(route) ?? []).filter((t) => Date.now() - t < windowMs)
      if (recent.length < max) return
      await sleep(windowMs - (Date.now() - recent[0]) + 250)
    }
  }
  const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params })
  const anon = session()
  const mcp = (token, body, headers = {}) => anon('POST', '/api/mcp', { body, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept: 'application/json, text/event-stream', ...headers } })
  const toolCall = (token, name, args = {}) => mcp(token, rpc('tools/call', { name, arguments: args }))
  const toolText = (r) => r.json?.result?.content?.[0]?.text ?? ''
  const querySearch = (location) => new URL(location, base).search.slice(1)
  const wwwAuthenticate = (r) => r.headers.get('www-authenticate') ?? ''
  const scopeOf = (jwt) => claimsOf(jwt).scope
  const codeOf = (r) => (r.location?.startsWith(REDIRECT) ? new URL(r.location).searchParams.get('code') : null)

  async function signIn(email) {
    const password = passwordOf(email)
    const call = session()
    const r = await call('POST', '/api/auth/sign-in/email', { body: { email, password } })
    if (r.status !== 200) throw new Error(`sign-in of the sample user ${email} answered ${r.status} ${scrub(r.error ?? r.text, PASSWORD).slice(0, 120)}: is the app's database the migrated one with the sample data?`)
    return call
  }

  async function newClient(call, name, scope = 'openid offline_access tasks:read tasks:write customers:read') {
    const r = await call('POST', '/api/auth/oauth2/create-client', { body: { client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', application_type: 'native', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope } })
    if (!r.json?.client_id) {
      setupFailed(`registering the client "${name}" answered ${r.status} ${r.error ?? r.text.slice(0, 120)}`)
      return { client_id: undefined }
    }
    return r.json
  }
  function authorizeUrl(clientId, params) {
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 'st', resource: RESOURCE, ...params })
    for (const [k, v] of Object.entries(params)) if (v === null) query.delete(k)
    return `/api/auth/oauth2/authorize?${query}`
  }
  /** authorize -> (team picker) -> (consent) -> code. Records which screens the server asked for. */
  async function grant(clientId, scope, { call = user, team = TEAM, accept = true, extra = {} } = {}) {
    const { verifier, challenge } = pkcePair()
    const start = await call('GET', authorizeUrl(clientId, { scope, code_challenge: challenge, code_challenge_method: 'S256', ...extra }))
    const g = { start, verifier, askedTeam: false, askedConsent: false }
    let location = start.location
    if (location?.includes('/oauth/select-team')) {
      g.askedTeam = true
      g.teamQuery = querySearch(location)
      if (team === null) return g
      // The route has the `write` limit (50 a minute per address): a warm app answers fast enough for this script to reach it
      for (let attempt = 0; attempt < 8; attempt++) {
        g.teamSaved = await call('POST', '/api/internal/oauth-team', { body: { teamId: team, authorization: new URLSearchParams(g.teamQuery).get('code_challenge') } })
        if (g.teamSaved.status !== 429) break
        await sleep(10_000)
      }
      location = (await call('POST', '/api/auth/oauth2/continue', { body: { postLogin: true, oauth_query: g.teamQuery } })).location
    }
    if (location?.includes('/oauth/consent')) {
      g.askedConsent = true
      g.consentQuery = querySearch(location)
      if (accept === null) return g
      g.consent = await call('POST', '/api/auth/oauth2/consent', { body: { accept, oauth_query: g.consentQuery } })
      location = g.consent.location
    }
    g.back = location?.startsWith(REDIRECT) ? new URL(location) : null
    g.code = g.back?.searchParams.get('code') ?? undefined
    g.final = location
    return g
  }
  const exchange = (clientId, g, extra = {}) => anon('POST', '/api/auth/oauth2/token', { form: { grant_type: 'authorization_code', code: g.code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: g.verifier, resource: RESOURCE, ...extra } })
  const refreshWith = (clientId, token, extra = {}) => anon('POST', '/api/auth/oauth2/token', { form: { grant_type: 'refresh_token', refresh_token: token, client_id: clientId, resource: RESOURCE, ...extra } })
  async function tokens(clientId, scope, options) {
    const g = await grant(clientId, scope, options)
    const r = await exchange(clientId, g)
    if (r.status !== 200) setupFailed(`the token endpoint answered ${r.status} ${r.error ?? r.text.slice(0, 160)} (final ${g.final})`)
    return { ...r.json, claims: claimsOf(r.json?.access_token), grant: g }
  }
  /** The code a consent answered with, exchanged for the claims of its access token. */
  const claimsFor = async (clientId, consentResponse, verifier) => claimsOf((await exchange(clientId, { code: codeOf(consentResponse), verifier })).json?.access_token)
  const refused = (r) => !/\/oauth\/(consent|select-team)/.test(r.location ?? '') && !/[?&]code=/.test(r.location ?? '')

  let user, single, afterSuspension
  let clientId, access, claims, asm, jwks
  /** A section of the battery: if it breaks in a way no check expected, that is one failed check and the next section runs. */
  const section = async (name, body) => {
    console.log(`\n== ${name}`)
    try {
      await body()
    } catch (e) {
      check(`section "${name}" ran to its end`, false, `${e?.name}: ${e?.message}`)
    }
  }

  user = await signIn(EMAIL)

  await section('discovery', async () => {
    const prm = await anon('GET', '/.well-known/oauth-protected-resource/api/mcp')
    check('RFC 9728 metadata at the path-suffixed URL', prm.status === 200 && prm.json?.resource === RESOURCE && prm.json?.authorization_servers?.[0] === ISSUER, pick(prm.json, ['resource', 'authorization_servers', 'bearer_methods_supported']))
    check('RFC 9728 metadata at the root URL', (await anon('GET', '/.well-known/oauth-protected-resource')).json?.resource === RESOURCE)
    check('resource metadata lists no identity scope and no wildcard', (prm.json?.scopes_supported ?? []).every((s) => !['openid', 'profile', 'email', 'offline_access'].includes(s) && !s.includes('*')), prm.json?.scopes_supported?.length)
    asm = await anon('GET', '/.well-known/oauth-authorization-server/api/auth')
    check('RFC 8414 metadata at the issuer-suffixed URL', asm.status === 200 && asm.json?.issuer === ISSUER && asm.json?.authorization_endpoint === `${ISSUER}/oauth2/authorize` && asm.json?.token_endpoint === `${ISSUER}/oauth2/token`)
    check('metadata: PKCE S256 only', JSON.stringify(asm.json?.code_challenge_methods_supported) === '["S256"]')
    check('metadata: CIMD supported and public clients (none) accepted', asm.json?.client_id_metadata_document_supported === true && asm.json?.token_endpoint_auth_methods_supported?.includes('none'))
    check('metadata: RFC 9207 iss parameter', asm.json?.authorization_response_iss_parameter_supported === true)
    check('metadata: no registration endpoint (DCR off)', asm.json?.registration_endpoint === undefined)
    check('metadata: only the grants the resource honours', JSON.stringify(asm.json?.grant_types_supported) === '["authorization_code","refresh_token"]', asm.json?.grant_types_supported)
    jwks = await anon('GET', '/api/auth/jwks')
    check('JWKS published, public half only', jwks.status === 200 && jwks.json?.keys?.length >= 1 && !('d' in jwks.json.keys[0]), jwks.json?.keys?.map((k) => `${k.alg}/${k.kid}`))
    check('private key stored encrypted', !/"d"\s*:/.test(sql('select "privateKey" from jwks limit 1') ?? '"d":'))
  })

  await section('challenge', async () => {
    const noToken = await mcp(null, rpc('tools/list', {}))
    const challenge = wwwAuthenticate(noToken)
    check('the 401 tells the client to ask for every scope a tool uses and a refresh token (the consent screen decides)', /scope="offline_access [^"]*customers:delete [^"]*tasks:read [^"]*tasks:write/.test(challenge), challenge.slice(0, 160))
    check('the 401 does not ask for scopes no tool uses (patterns, deleting tasks)', !/patterns:|tasks:delete/.test(challenge), challenge.slice(0, 260))
    check('no credential: 401 with resource_metadata challenge', noToken.status === 401 && challengeOf(challenge).resource_metadata === `${base}/.well-known/oauth-protected-resource/api/mcp`, challenge)
    check('challenge readable by a browser client (exposed header)', /www-authenticate/i.test(noToken.headers.get('access-control-expose-headers') ?? ''))
  })

  // ================================================================ sign-in, team, consent, code
  await section('sign-in, team picker', async () => {
    const client = await newClient(user, 'Full check main client')
    clientId = client.client_id
    check('public client registered and linked to the MCP resource', client.resources?.includes(RESOURCE), client.resources)

    const signedOut = await anon('GET', authorizeUrl(clientId, { scope: 'openid tasks:read', code_challenge: pkcePair().challenge, code_challenge_method: 'S256' }))
    check('authorize without a session goes to the login page with a signed query', signedOut.location?.startsWith('/login?') && signedOut.location.includes('sig='), signedOut.location?.slice(0, 50))
    check('login page renders with the signed query', (await anon('GET', new URL(signedOut.location ?? '/login', base).href)).status === 200)

    // ---- team picker
    const teamList = await user('GET', '/api/internal/oauth-team')
    check('team picker lists the user\'s teams with the role in each', teamList.status === 200 && teamList.json?.data?.length === 3 && teamList.json.data.some((t) => t.id === TEAM && t.role === 'owner') && teamList.json.data.some((t) => t.id === OTHER_TEAM && t.role === 'member'), teamList.json?.data?.map((t) => `${t.id}:${t.role}`))
    check('team picker needs the session', (await anon('GET', '/api/internal/oauth-team')).status === 401 && (await anon('POST', '/api/internal/oauth-team', { body: { teamId: TEAM, authorization: 'x'.repeat(43) } })).status === 401)
    const unpicked = await grant(clientId, 'openid offline_access tasks:read', { team: null })
    check('a user in several teams is sent to the team picker before consent', unpicked.askedTeam && unpicked.start.location?.startsWith('/oauth/select-team?'))
    const skipPicker = await user('POST', '/api/auth/oauth2/continue', { body: { postLogin: true, oauth_query: unpicked.teamQuery } })
    check('the authorization does not continue until a team is chosen', skipPicker.location?.includes('/oauth/select-team') && !skipPicker.location.includes('/oauth/consent'), skipPicker.location?.slice(0, 40))
    const unpickedKey = new URLSearchParams(unpicked.teamQuery).get('code_challenge')
    const foreign = await user('POST', '/api/internal/oauth-team', { body: { teamId: 'team-alpha-001', authorization: unpickedKey } })
    const notATeam = await user('POST', '/api/internal/oauth-team', { body: { teamId: 'no-such-team', authorization: unpickedKey } })
    check('a team the user is not a member of cannot be chosen', foreign.status === 403 && notATeam.status === 403 && (await user('POST', '/api/auth/oauth2/continue', { body: { postLogin: true, oauth_query: unpicked.teamQuery } })).location?.includes('/oauth/select-team'), `${foreign.status}/${notATeam.status}`)

    // two authorizations open at once in one browser: each keeps the team chosen for it, whatever the order
    const tabA = await grant(clientId, 'openid offline_access tasks:read', { team: TEAM, accept: null })
    const tabB = await grant(clientId, 'openid offline_access tasks:read', { team: OTHER_TEAM, accept: null })
    const finish = async (tab) => (await claimsFor(clientId, await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, oauth_query: tab.consentQuery } }), tab.verifier)).team_id
    const teamOfA = await finish(tabA), teamOfB = await finish(tabB)
    check('two authorizations open at once each get the team chosen for them', teamOfA === TEAM && teamOfB === OTHER_TEAM, `A ${teamOfA}, B ${teamOfB}`)
    // a client that reuses one PKCE challenge for two requests: the first choice stands for both
    {
      const { verifier, challenge } = pkcePair()
      const open = async () => querySearch((await user('GET', authorizeUrl(clientId, { scope: 'openid offline_access tasks:read', code_challenge: challenge, code_challenge_method: 'S256' }))).location ?? '')
      const q1 = await open(), q2 = await open()
      const pick1 = await user('POST', '/api/internal/oauth-team', { body: { teamId: TEAM, authorization: challenge } })
      const pick2 = await user('POST', '/api/internal/oauth-team', { body: { teamId: OTHER_TEAM, authorization: challenge } })
      const teamOf = async (q) => {
        let loc = (await user('POST', '/api/auth/oauth2/continue', { body: { postLogin: true, oauth_query: q } })).location ?? ''
        if (loc.includes('/oauth/consent')) loc = (await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, oauth_query: querySearch(loc) } })).location ?? ''
        return claimsOf((await exchange(clientId, { code: loc.startsWith(REDIRECT) ? new URL(loc).searchParams.get('code') : null, verifier })).json?.access_token).team_id
      }
      const t1 = await teamOf(q1), t2 = await teamOf(q2)
      check('with one challenge reused for two requests the first choice stands: the second is refused and both tokens are for the first team', pick1.status === 200 && pick2.status === 409 && t1 === TEAM && t2 === TEAM, `picks ${pick1.status}/${pick2.status}, tokens ${t1}/${t2}`)
    }
    const noKey = await user('POST', '/api/internal/oauth-team', { body: { teamId: TEAM } })
    check('a team cannot be chosen without naming the authorization', noKey.status === 400)
    await user('POST', '/api/auth/oauth2/consent', { body: { accept: false, oauth_query: tabA.consentQuery } })
  })

  sql('delete from "oauthConsent"')
  await section('consent: what stays ticked', async () => {
    // the user unticks a permission on the consent screen: the token carries only what stayed ticked
    const asked = await grant(clientId, 'openid offline_access tasks:read tasks:write customers:read', { accept: null })
    const c = await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, scope: 'openid offline_access tasks:read', oauth_query: asked.consentQuery } })
    const narrowed = await claimsFor(clientId, c, asked.verifier)
    check('permissions unticked at consent are not in the token', narrowed.scope === 'openid offline_access tasks:read', narrowed.scope)
    const more = await grant(clientId, 'openid offline_access tasks:read customers:read', { accept: null })
    const widened = await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, scope: 'openid offline_access tasks:read tasks:delete', oauth_query: more.consentQuery ?? '' } })
    const widenedScope = widened.location?.startsWith(REDIRECT) ? scopeOf((await exchange(clientId, { code: codeOf(widened), verifier: more.verifier })).json?.access_token) ?? '' : ''
    check('consent cannot grant more than the client asked for', !!more.consentQuery && !widenedScope.includes('tasks:delete'), `${widened.status} ${widenedScope}`)
  })
  sql('delete from "oauthConsent"')

  await section('token, team binding', async () => {
    const first = await grant(clientId, 'openid offline_access tasks:read')
    check('after choosing a team the user is asked for consent', first.askedTeam && first.askedConsent)
    check('consent returns to the exact redirect URI with code, state and iss', first.back?.origin + first.back?.pathname === REDIRECT && !!first.code && first.back.searchParams.get('state') === 'st' && first.back.searchParams.get('iss') === ISSUER)
    const token = await exchange(clientId, first)
    access = token.json?.access_token
    check('token endpoint issues a JWT access token and a refresh token', token.status === 200 && access?.split('.').length === 3 && !!token.json.refresh_token, pick(token.json, ['token_type', 'expires_in', 'scope']))
    claims = claimsOf(access)
    check('claims: iss, aud = MCP resource, sub, azp, jti, 10 minute lifetime', claims.iss === ISSUER && [].concat(claims.aud).includes(RESOURCE) && claims.sub === USER && claims.azp === clientId && !!claims.jti && claims.exp - claims.iat === 600, pick(claims, ['aud', 'scope', 'exp']))
    check('the token is bound to the team that was chosen', claims.team_id === TEAM, claims.team_id)

    const otherTeam = await tokens(clientId, 'openid offline_access tasks:read', { team: OTHER_TEAM })
    check('choosing another team gives a token for that team, with its own consent', otherTeam.claims.team_id === OTHER_TEAM && otherTeam.grant.askedConsent, otherTeam.claims.team_id)
    const inTeam = await toolCall(access, 'app_list_tasks')
    const inOther = await toolCall(otherTeam.access_token, 'app_list_tasks')
    // what the same user sees through the REST API with the session, team by team
    const restCount = async (t) => (await user('GET', '/api/v1/tasks', { headers: { 'x-team-id': t } })).json?.data?.length
    const [restTeam, restOther] = [await restCount(TEAM), await restCount(OTHER_TEAM)]
    check('each token reads its own team\'s records, the ones the user sees in that team', restTeam !== restOther && toolText(inTeam) !== toolText(inOther) && toolText(inOther).startsWith(`${restOther} `), `${TEAM}: "${toolText(inTeam).slice(0, 12)}" (REST ${restTeam}) | ${OTHER_TEAM}: "${toolText(inOther).slice(0, 12)}" (REST ${restOther})`)
    const again = await grant(clientId, 'openid offline_access tasks:read')
    check('a later authorization asks for the team again and skips a consent already given for it', again.askedTeam && !again.askedConsent && !!again.code)

    single = await signIn('developer@nextspark.dev', PASSWORD)
    const singleClient = await newClient(single, 'Full check single-team client', 'offline_access tasks:read')
    const singleGrant = await tokens(singleClient.client_id, 'offline_access tasks:read', { call: single })
    check('a user in one team is not shown the picker and gets that team', !singleGrant.grant.askedTeam && singleGrant.grant.askedConsent && singleGrant.claims.team_id === sql(`select "teamId" from team_members where "userId"='${singleGrant.claims.sub}'`), singleGrant.claims.team_id)

    // ================================================================ MCP with the access token
    const init = await mcp(access, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'full-check', version: '0' } }))
    check('MCP initialize with the access token', init.status === 200 && !!init.json?.result?.serverInfo, init.json?.result?.protocolVersion)
    const list = await mcp(access, rpc('tools/list', {}))
    check('MCP tools/list without a handshake (2026-07-28 style)', list.status === 200 && list.json?.result?.tools?.length > 0, list.json?.result?.tools?.length)
    check('tool call within the granted scope runs', inTeam.status === 200 && inTeam.json?.result?.isError !== true, toolText(inTeam).slice(0, 40))
    const auditRow = sql(`select "apiKeyId" is null, "requestBody"->>'credential', "requestBody"->>'oauthClientId', "userId", "requestBody"->>'teamId' from api_audit_log where endpoint='mcp:app_list_tasks' and "requestBody"->>'oauthTokenId'='${claims.jti}' order by "createdAt" desc limit 1`)
    check('tool call audited with the OAuth client, the token id, the team and no API key', auditRow === `t|oauth|${clientId}|${USER}|${TEAM}`, auditRow)
    const moved = await mcp(access, rpc('tools/call', { name: 'app_list_tasks', arguments: {} }), { 'x-team-id': OTHER_TEAM })
    check('x-team-id cannot move the token to another team', toolText(moved) === toolText(inTeam), 'same result as without the header')
    check('the access token is not accepted by the REST API (audience is /api/mcp only)', (await anon('GET', '/api/v1/tasks', { headers: { authorization: `Bearer ${access}`, 'x-team-id': TEAM } })).status === 401)
    const both = await mcp(access, rpc('tools/list', {}), { 'x-api-key': 'sk_test_' + 'a'.repeat(64) })
    check('a request with an API key and an OAuth token is refused', both.status === 400, both.json?.error?.message)
  })

  // ---- scope the token was never granted: 403 insufficient_scope before anything runs
  await section('missing scopes', async () => {
    const noScope = await toolCall(access, 'app_list_customers')
    const noScopeChallenge = wwwAuthenticate(noScope)
    check('a call needing a scope that was not granted: 403 insufficient_scope naming it', noScope.status === 403 && /error="insufficient_scope"/.test(noScopeChallenge) && /scope="offline_access customers:read tasks:read"/.test(noScopeChallenge) && noScopeChallenge.includes('resource_metadata='), noScopeChallenge)
    const noWrite = await toolCall(access, 'app_create_task', { title: 'full check should not exist' })
    check('a write without the write scope: 403, nothing written', noWrite.status === 403 && /scope="offline_access tasks:read tasks:write"/.test(wwwAuthenticate(noWrite)) && sql(`select count(*) from tasks where title='full check should not exist'`) === '0')
    const auditBefore = sql(`select count(*) from api_audit_log where "requestBody"->>'oauthTokenId'='${claims.jti}' and "requestBody"->>'refused' is null`)
    const refusedBefore = Number(sql(`select count(*) from api_audit_log where "requestBody"->>'oauthTokenId'='${claims.jti}' and "requestBody"->>'refused' = 'insufficient_scope'`))
    const notJsonRpc = await mcp(access, { method: 'tools/call', params: { name: 'app_list_customers', arguments: {} }, id: 9 })
    check('a message that is not JSON-RPC is an invalid request, not a scope question', notJsonRpc.status !== 403 && notJsonRpc.json?.error?.code === -32600, `${notJsonRpc.status} ${notJsonRpc.json?.error?.code}`)
    const mixed = await mcp(access, [rpc('tools/call', { name: 'app_list_tasks', arguments: {} }, 1), rpc('tools/call', { name: 'app_create_task', arguments: { title: 'full check batch' } }, 2), rpc('tools/call', { name: 'app_list_customers', arguments: {} }, 3)])
    check('a batch with calls that need missing scopes is refused whole, naming them all, and none of it runs', mixed.status === 403 && /scope="offline_access customers:read tasks:read tasks:write"/.test(wwwAuthenticate(mixed)) && sql(`select count(*) from api_audit_log where "requestBody"->>'oauthTokenId'='${claims.jti}' and "requestBody"->>'refused' is null`) === auditBefore && sql(`select count(*) from api_audit_log where "requestBody"->>'oauthTokenId'='${claims.jti}' and "statusCode" = 403 and "requestBody"->>'refused' = 'insufficient_scope'`) === String(refusedBefore + 3) && sql(`select count(*) from tasks where title='full check batch'`) === '0', wwwAuthenticate(mixed).slice(0, 90))
    const okBatch = await mcp(access, [rpc('tools/call', { name: 'app_list_tasks', arguments: {} }, 1), rpc('tools/list', {}, 2)])
    check('a batch within the granted scopes runs', okBatch.status === 200 && Array.isArray(okBatch.json) && okBatch.json.length === 2)
  })

  // ================================================================ invalid tokens
  await section('invalid tokens', async () => {
    const tampered = access.slice(0, -4) + (access.endsWith('AAAA') ? 'BBBB' : 'AAAA')
    const badSig = await mcp(tampered, rpc('tools/list', {}))
    check('tampered signature: 401 invalid_token, not 500', badSig.status === 401 && /invalid_token/.test(wwwAuthenticate(badSig)))
    const [h, p] = access.split('.')
    check('unsigned token (alg none) refused', (await mcp(`${Buffer.from(JSON.stringify({ alg: 'none', typ: 'at+jwt' })).toString('base64url')}.${p}.`, rpc('tools/list', {}))).status === 401)
    const hmacForged = (() => { const head = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'at+jwt', kid: JSON.parse(Buffer.from(h, 'base64url')).kid })).toString('base64url'); return `${head}.${p}.${crypto.createHmac('sha256', JSON.stringify(jwks.json.keys[0])).update(`${head}.${p}`).digest('base64url')}` })()
    check('token signed with the public key as an HMAC secret refused', (await mcp(hmacForged, rpc('tools/list', {}))).status === 401)
    const editedClaims = `${h}.${Buffer.from(JSON.stringify({ ...claims, team_id: OTHER_TEAM, scope: 'tasks:read tasks:write tasks:delete' })).toString('base64url')}.${access.split('.')[2]}`
    check('a token with its team or scopes edited is refused', (await mcp(editedClaims, rpc('tools/list', {}))).status === 401)
    check('garbage bearer refused', (await mcp('not-a-token', rpc('tools/list', {}))).status === 401)
    const sessionJwt = await user('GET', '/api/auth/token')
    check('a session JWT (Better Auth /token) is not an MCP access token', sessionJwt.status !== 200 || (await mcp(sessionJwt.json?.token, rpc('tools/list', {}))).status === 401, `GET /api/auth/token -> ${sessionJwt.status}`)
    const noResource = await grant(clientId, 'openid tasks:read', { extra: { resource: null } })
    const opaque = await anon('POST', '/api/auth/oauth2/token', { form: { grant_type: 'authorization_code', code: noResource.code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: noResource.verifier } })
    check('a token issued without the MCP resource is opaque and refused by /api/mcp', opaque.status === 200 && opaque.json?.access_token?.split('.').length !== 3 && (await mcp(opaque.json?.access_token, rpc('tools/list', {}))).status === 401)
  })

  // ================================================================ protocol negatives
  await section('protocol negatives', async () => {
    check('authorize without PKCE is refused', refused(await user('GET', authorizeUrl(clientId, { scope: 'openid tasks:read' }))))
    check('PKCE plain is refused', refused(await user('GET', authorizeUrl(clientId, { scope: 'openid tasks:read', code_challenge: 'x'.repeat(43), code_challenge_method: 'plain' }))))
    const wrongVerifier = await grant(clientId, 'openid tasks:read')
    check('wrong code_verifier is refused', (await exchange(clientId, { ...wrongVerifier, verifier: pkcePair().verifier })).status >= 400)
    const wrongRedirect = await grant(clientId, 'openid tasks:read')
    check('token exchange with another redirect_uri is refused', (await exchange(clientId, wrongRedirect, { redirect_uri: 'http://127.0.0.1:53999/callback2' })).status >= 400)
    for (const [label, uri] of [['a different path', 'http://127.0.0.1:53999/callback/x'], ['another host', 'https://evil.example/callback'], ['a suffix trick', 'http://127.0.0.1:53999/callback.evil.example']]) {
      const r = await user('GET', authorizeUrl(clientId, { scope: 'openid tasks:read', redirect_uri: uri, code_challenge: pkcePair().challenge, code_challenge_method: 'S256' }))
      check(`authorize with ${label} as redirect_uri never redirects there`, !(r.location ?? '').startsWith(uri) && refused(r), (r.location ?? `${r.status}`).slice(0, 70))
    }
    check('unknown client is refused', /invalid_client/.test((await user('GET', authorizeUrl('no-such-client', { scope: 'openid', code_challenge: pkcePair().challenge, code_challenge_method: 'S256' }))).location ?? ''))
    check('a wildcard scope cannot be requested', refused(await user('GET', authorizeUrl(clientId, { scope: 'openid *', code_challenge: pkcePair().challenge, code_challenge_method: 'S256' }))))
    check('a scope the client is not registered for cannot be requested', refused(await user('GET', authorizeUrl(clientId, { scope: 'openid posts:delete', code_challenge: pkcePair().challenge, code_challenge_method: 'S256' }))))
    const denied = await grant(clientId, 'openid tasks:write', { accept: false })
    check('denying consent returns access_denied and no code', denied.back?.searchParams.get('error') === 'access_denied' && !denied.code, denied.back?.search.slice(0, 60))
    {
      const pending = await grant(clientId, 'openid customers:read', { accept: null })
      const edited = await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, oauth_query: pending.consentQuery.replace('customers%3Aread', 'customers%3Aread+tasks%3Awrite') } })
      check('a consent query edited to add a scope is refused', edited.status >= 400 || !/[?&]code=/.test(edited.location ?? ''), `${edited.status} ${JSON.stringify(edited.json ?? '').slice(0, 60)}`)
      const stolen = await anon('POST', '/api/auth/oauth2/consent', { body: { accept: true, oauth_query: pending.consentQuery } })
      check('consent cannot be given without the user\'s session', stolen.status >= 400 || !/[?&]code=/.test(stolen.location ?? ''), `${stolen.status}`)
      const otherUser = await single('POST', '/api/auth/oauth2/consent', { body: { accept: true, oauth_query: pending.consentQuery } })
      const otherCode = codeOf(otherUser)
      const otherSub = otherCode ? claimsOf((await exchange(clientId, { code: otherCode, verifier: pending.verifier })).json?.access_token).sub : null
      check('a consent link opened in another user\'s session never yields a token for the first user', otherSub !== USER, `${otherUser.status} sub=${otherSub}`)
    }
    const dcr = await anon('POST', '/api/auth/oauth2/register', { body: { client_name: 'dcr', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' } })
    check('dynamic client registration is closed', dcr.status >= 400, `${dcr.status} ${dcr.json?.code ?? dcr.json?.error ?? ''}`)
    const m2m = await anon('POST', '/api/auth/oauth2/token', { form: { grant_type: 'client_credentials', client_id: clientId, resource: RESOURCE } })
    check('client_credentials is not a grant here', m2m.status >= 400, `${m2m.status} ${m2m.json?.error ?? ''}`)
  })

  // ================================================================ authorization follows the user
  await section('authorization follows the user', async () => {
    const writer = await tokens(clientId, 'openid offline_access tasks:read tasks:write')
    const created = await toolCall(writer.access_token, 'app_create_task', { title: 'full check oauth task' })
    check('write with the write scope creates the record in the token\'s team', created.json?.result?.isError !== true && sql(`select "teamId" from tasks where title='full check oauth task'`) === TEAM, toolText(created).slice(0, 50))
    sql(`update team_members set role='viewer' where "teamId"='${TEAM}' and "userId"='${USER}'`)
    const demoted = await toolCall(writer.access_token, 'app_create_task', { title: 'full check demoted task' })
    sql(`update team_members set role='owner' where "teamId"='${TEAM}' and "userId"='${USER}'`)
    check('a role change (owner -> viewer) takes effect on the next call of the same token', demoted.status === 200 && demoted.json?.result?.isError === true && sql(`select count(*) from tasks where title='full check demoted task'`) === '0', toolText(demoted).slice(0, 70))
    const memberRow = sql(`select row_to_json(m) from team_members m where "teamId"='${TEAM}' and "userId"='${USER}'`)
    sql(`delete from team_members where "teamId"='${TEAM}' and "userId"='${USER}'`)
    const removed = await mcp(writer.access_token, rpc('tools/list', {}))
    sql(`insert into team_members select * from json_populate_record(null::team_members, '${memberRow.replace(/'/g, "''")}')`)
    check('removal from the team refuses the same token on the next call', removed.status === 403, removed.json?.error?.message)
    // Leaving the team ends the connection for good (migration 049, oauth_end_on_member_removed): joining again does not bring it back
    const backIn = await mcp(writer.access_token, rpc('tools/list', {}))
    // Of this connection: the consent-authority section below writes tokens with no consent on purpose (triggers off), and a run that stops before its end leaves them
    const leftBehind = sql(`select (select count(*) from "oauthConsent" where "userId"='${USER}' and "referenceId"='${TEAM}') || '/' || (select count(*) from "oauthRefreshToken" where "userId"='${USER}' and "referenceId"='${TEAM}' and "clientId"='${clientId}')`)
    check('back in the team, the connection stays ended: the same token is refused and nothing of it is left', backIn.status === 401 && leftBehind === '0/0', `${backIn.status} ${backIn.json?.error?.message} consents/tokens ${leftBehind}`)
    check('and its refresh token renews nothing', (await refreshWith(clientId, writer.refresh_token)).status === 400)
    sql(`delete from tasks where title like 'full check %'`)
  })

  // ================================================================ refresh
  await section('refresh', async () => {
    const rc = (await newClient(user, 'Full check refresh client')).client_id
    const r0 = await tokens(rc, 'openid offline_access tasks:read')
    const r1 = await refreshWith(rc, r0.refresh_token)
    check('refresh issues a new access token for the same team and rotates the refresh token', r1.status === 200 && r1.json.refresh_token !== r0.refresh_token && claimsOf(r1.json.access_token).team_id === TEAM, r1.status === 200 ? pick(r1.json, ['expires_in', 'scope']) : r1.text.slice(0, 120))
    const widen = await refreshWith(rc, r1.json?.refresh_token, { scope: 'openid tasks:read tasks:write customers:read' })
    check('a refresh cannot widen the granted scope', widen.status >= 400 || !(scopeOf(widen.json.access_token) ?? '').includes('tasks:write'), widen.json?.error ?? '')
    const live = widen.status === 200 ? widen.json : r1.json
    console.log('… waiting 32 s for the refresh reuse window to close')
    await sleep(32000)
    const reuse = await refreshWith(rc, r0.refresh_token)
    check('a rotated refresh token reused after the 30 s window is refused (invalid_grant)', reuse.status >= 400 && reuse.json?.error === 'invalid_grant')
    check('reuse detection revokes the whole family: the newest refresh token is dead too', (await refreshWith(rc, live?.refresh_token)).status >= 400)
    check('and its access token is refused at once, not when it expires', (await mcp(live?.access_token, rpc('tools/list', {}))).status === 401)
  })

  // ================================================================ revocation ends access at once
  await section('revocation', async () => {
    const vc = (await newClient(user, 'Full check revoke client')).client_id
    const v = await tokens(vc, 'openid offline_access tasks:read')
    const bystanderClient = (await newClient(user, 'Full check bystander client')).client_id
    const bystander = await tokens(bystanderClient, 'openid offline_access tasks:read')
    const otherTeamBystander = await tokens(bystanderClient, 'openid offline_access tasks:read', { team: OTHER_TEAM })
    check('before revoking, the access token works', (await mcp(v.access_token, rpc('tools/list', {}))).status === 200)
    const revoke = await anon('POST', '/api/auth/oauth2/revoke', { form: { token: v.refresh_token, token_type_hint: 'refresh_token', client_id: vc } })
    check('a revoked refresh token cannot be used', revoke.status === 200 && (await refreshWith(vc, v.refresh_token)).status >= 400)
    const afterRevoke = await mcp(v.access_token, rpc('tools/list', {}))
    check('the access token of a revoked connection is refused at once', afterRevoke.status === 401, afterRevoke.json?.error?.message)
    const bystanderOld = await mcp(bystander.access_token, rpc('tools/list', {}))
    const bystanderRefreshed = await refreshWith(bystanderClient, bystander.refresh_token)
    check('another client of the user in that team is not touched: its access token and its refresh token keep working', bystanderOld.status === 200 && bystanderRefreshed.status === 200 && (await mcp(bystanderRefreshed.json.access_token, rpc('tools/list', {}))).status === 200, `access token ${bystanderOld.status}, refresh ${bystanderRefreshed.status}`)
    check('a connection of the user to another team is not touched', (await mcp(otherTeamBystander.access_token, rpc('tools/list', {}))).status === 200)
    const reconnect = await tokens(vc, 'openid offline_access tasks:read')
    check('connecting again works', (await mcp(reconnect.access_token, rpc('tools/list', {}))).status === 200)

    const cc = (await newClient(user, 'Full check replay client')).client_id
    const cg = await grant(cc, 'openid offline_access tasks:read')
    const ct = (await exchange(cc, cg)).json
    const replay = await exchange(cc, cg)
    check('an authorization code is single use', replay.status >= 400 && replay.json?.error === 'invalid_grant')
    check('replaying it revokes what it had issued: refresh token and access token', (await refreshWith(cc, ct?.refresh_token)).status >= 400 && (await mcp(ct?.access_token, rpc('tools/list', {}))).status === 401)
  })

  // ================================================================ the audit trail of what did not succeed
  await section('audit trail', async () => {
    const ac = (await newClient(user, 'Full check audit client', 'openid offline_access tasks:read tasks:write customers:read customers:delete')).client_id
    const a = await tokens(ac, 'openid offline_access tasks:read customers:read')
    const mark = sql('select coalesce(max("createdAt"), now() - interval \'1 hour\')::text from api_audit_log')
    const refusedCall = await toolCall(a.access_token, 'app_delete_customer', { id: 'audit-refused-1' })
    const refusedRows = sql(`select "statusCode" || '|' || ("requestBody"->>'refused') || '|' || ("requestBody"->>'missingScopes') || '|' || ("requestBody"->>'recordId') || '|' || ("requestBody"->>'oauthClientId') from api_audit_log where endpoint = 'mcp:app_delete_customer' and "createdAt" > '${mark}'`)
    check('a call refused for a missing scope is in the audit trail, with what it lacked', refusedCall.status === 403 && refusedRows === `403|insufficient_scope|["customers:delete"]|audit-refused-1|${ac}`, refusedRows)
    const absent = await toolCall(a.access_token, 'app_get_task', { id: '00000000-0000-4000-8000-000000000000' })
    const absentRow = sql(`select "statusCode" from api_audit_log where endpoint = 'mcp:app_get_task' and "createdAt" > '${mark}'`)
    check('a call the API answered 404 is in the audit trail as 404, not 400', absent.json?.result?.isError === true && absentRow === '404', `${absentRow} ${toolText(absent).slice(0, 80)}`)
  })

  // ================================================================ connected applications (settings screen)
  await section('connected applications', async () => {
    const CONNECTIONS = '/api/internal/oauth-connections'
    const emily = await signIn('emily.johnson@nextspark.dev') // member of TEAM, admin of OTHER_TEAM
    const mine = (await newClient(user, 'Full check connected app')).client_id
    const own = await tokens(mine, 'openid offline_access tasks:read tasks:write')
    const elsewhere = await tokens(mine, 'openid offline_access tasks:read', { team: OTHER_TEAM })
    const hers = (await newClient(emily, 'Full check member app')).client_id
    const member = await tokens(hers, 'openid offline_access tasks:read', { call: emily, team: TEAM })
    const find = (list, clientId, teamId, userId) => (list ?? []).find((c) => c.clientId === clientId && c.teamId === teamId && (!userId || c.userId === userId))

    check('the connections API needs a session', (await anon('GET', CONNECTIONS)).status === 401)
    const listed = (await user('GET', CONNECTIONS)).json
    const shownConnection = find(listed?.data, mine, TEAM)
    check('a user sees their connection: client, team and entity permissions', shownConnection?.clientName === 'Full check connected app' && shownConnection.teamName === 'Everpoint Labs' && JSON.stringify(shownConnection.scopes) === '["tasks:read","tasks:write"]' && shownConnection.userId === USER, JSON.stringify(shownConnection))
    check('the same client connected to another team is another connection', JSON.stringify(find(listed?.data, mine, OTHER_TEAM)?.scopes) === '["tasks:read"]')
    check('the owner of a team sees the connections of its other members', find(listed?.managed, hers, TEAM)?.userEmail === 'emily.johnson@nextspark.dev', JSON.stringify(listed?.managed?.map((c) => [c.clientName, c.teamId, c.userEmail])))
    const hersListed = (await emily('GET', CONNECTIONS)).json
    check('a plain member sees their own connection and not the other members\' to that team', !!find(hersListed?.data, hers, TEAM) && !find(hersListed?.managed, mine, TEAM))
    check('an admin of a team sees a member\'s connection to it', find(hersListed?.managed, mine, OTHER_TEAM)?.userId === USER)

    const foreign = await emily('DELETE', CONNECTIONS, { body: { clientId: mine, teamId: TEAM, userId: USER } })
    check('a plain member cannot end another member\'s connection', foreign.status === 404 && (await mcp(own.access_token, rpc('tools/list', {}))).status === 200, `${foreign.status}`)

    const ended = await user('DELETE', CONNECTIONS, { body: { clientId: mine, teamId: TEAM } })
    const afterEnd = await mcp(own.access_token, rpc('tools/list', {}))
    check('ending a connection refuses its access token at once', ended.status === 200 && afterEnd.status === 401, `${ended.status} ${afterEnd.status}`)
    check('and its refresh token', (await refreshWith(mine, own.refresh_token)).status >= 400)
    check('the same client\'s connection to another team keeps working', (await mcp(elsewhere.access_token, rpc('tools/list', {}))).status === 200)
    const afterList = (await user('GET', CONNECTIONS)).json
    check('an ended connection is no longer listed, the other one is', !find(afterList?.data, mine, TEAM) && !!find(afterList?.data, mine, OTHER_TEAM))
    check('ending it again answers 404', (await user('DELETE', CONNECTIONS, { body: { clientId: mine, teamId: TEAM } })).status === 404)
    const again = await grant(mine, 'openid offline_access tasks:read tasks:write', { accept: null })
    check('connecting again asks for consent again', again.askedConsent === true)

    const byOwner = await user('DELETE', CONNECTIONS, { body: { clientId: hers, teamId: TEAM, userId: 'usr-emily-006' } })
    const memberAfter = await mcp(member.access_token, rpc('tools/list', {}))
    check('the owner of a team ends a member\'s connection to it, at once', byOwner.status === 200 && memberAfter.status === 401, `${byOwner.status} ${memberAfter.status}`)
    const byAdmin = await emily('DELETE', CONNECTIONS, { body: { clientId: mine, teamId: OTHER_TEAM, userId: USER } })
    check('an admin of a team ends a member\'s connection to it', byAdmin.status === 200 && (await mcp(elsewhere.access_token, rpc('tools/list', {}))).status === 401, `${byAdmin.status}`)
    check('a body that names no team is a 400', (await user('DELETE', CONNECTIONS, { body: { clientId: mine } })).status === 400)
  })

  // ================================================================ findings of review K
  await section('findings of review K', async () => {
    const CONNECTIONS = '/api/internal/oauth-connections'
    // K-01: ending a connection while its refresh token is being renewed leaves nothing alive, whichever wins
    const rc = (await newClient(user, 'Full check race client')).client_id
    let survivors = 0, refreshWon = 0, accepted = 0
    for (let round = 0; round < 12; round++) {
      const t = await tokens(rc, 'openid offline_access tasks:read')
      const [renewed, ended] = await Promise.all([refreshWith(rc, t.refresh_token), user('DELETE', CONNECTIONS, { body: { clientId: rc, teamId: TEAM } })])
      if (renewed.status === 200) refreshWon++
      await sleep(150)
      survivors += Number(sql(`select count(*) from "oauthRefreshToken" where "clientId" = '${rc}' and "userId" = '${USER}' and "referenceId" = '${TEAM}' and revoked is null and "expiresAt" > now()`))
      for (const token of [t.access_token, renewed.json?.access_token].filter(Boolean)) if ((await mcp(token, rpc('tools/list', {}))).status === 200) accepted++
      if (renewed.json?.refresh_token && (await refreshWith(rc, renewed.json.refresh_token)).status === 200) survivors++
      if (ended.status !== 200 && ended.status !== 404) survivors++
    }
    check('a renewal racing with a disconnection leaves no live refresh token and no accepted access token (12 rounds)', survivors === 0 && accepted === 0, `survivors ${survivors}, accepted ${accepted}, renewals that got a response ${refreshWon}/12`)
    const refusedInsert = sqlRefusal(`insert into "oauthRefreshToken" (id, token, "clientId", "userId", "referenceId", "expiresAt", "createdAt", scopes) values ('k01-probe', 'k01-probe', '${rc}', '${USER}', '${TEAM}', now() + interval '1 day', now(), '[]')`)
    check('the database refuses a refresh token for a connection that has no consent', /oauth connection ended/.test(refusedInsert), refusedInsert.slice(0, 120))

    // K-03: the consent endpoint holds the grant to the role, whatever the browser sends. Carlos is a plain member
    // of OTHER_TEAM: he can write tasks there and cannot write customers.
    const kc = (await newClient(user, 'Full check role client', 'openid offline_access tasks:read tasks:write customers:read customers:write customers:delete')).client_id
    const asked = await grant(kc, 'openid offline_access tasks:read tasks:write customers:write customers:delete', { team: OTHER_TEAM, accept: null })
    const byHand = await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, scope: 'openid offline_access tasks:read customers:write customers:delete', oauth_query: asked.consentQuery } })
    const byHandScope = (await claimsFor(kc, byHand, asked.verifier)).scope
    check('a consent sent by hand with scopes the role cannot hold grants only the ones it can', byHandScope === 'openid offline_access tasks:read', byHandScope)
    const kc2 = (await newClient(user, 'Full check role client 2', 'openid offline_access tasks:read tasks:write customers:read customers:write customers:delete')).client_id
    const unnamed = await grant(kc2, 'openid offline_access tasks:read tasks:write customers:write customers:delete', { team: OTHER_TEAM, accept: null })
    const noScope = await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, oauth_query: unnamed.consentQuery } })
    const noScopeClaims = (await claimsFor(kc2, noScope, unnamed.verifier)).scope
    check('a consent that names no scope is held to the role too', noScopeClaims === 'openid offline_access tasks:read tasks:write', noScopeClaims)

    // K-06: a batch is bounded
    const bt = await tokens((await newClient(user, 'Full check batch client')).client_id, 'openid offline_access tasks:read')
    const big = await mcp(bt.access_token, Array.from({ length: 51 }, (_, i) => rpc('tools/call', { name: 'app_create_task', arguments: { title: 'x' } }, i + 1)))
    const rowsAfter = sql(`select count(*) from api_audit_log where "requestBody"->>'oauthTokenId' = '${bt.claims.jti}'`)
    check('a batch of more than 50 messages is refused and writes nothing to the audit trail', big.status === 400 && big.json?.error?.code === -32600 && rowsAfter === '0', `${big.status} ${big.json?.error?.code} rows ${rowsAfter}`)
    check('a batch of 50 is still handled', (await mcp(bt.access_token, Array.from({ length: 50 }, (_, i) => rpc('tools/list', {}, i + 1)))).status === 200)
  })

  // ================================================================ findings of review L
  await section('findings of review L', async () => {
    // L-02: consenting again to less ends the tokens that hold more
    const BROAD = 'openid offline_access tasks:read tasks:write customers:read'
    const nc = (await newClient(user, 'Full check narrow client')).client_id
    // first consent: everything asked for; a second token family asks for a part of it and is issued without a screen
    const broad = await tokens(nc, BROAD)
    const part = await tokens(nc, 'openid offline_access tasks:read')
    check('a connection can hold tokens of different scopes within its consent', broad.claims.scope === BROAD && part.claims.scope === 'openid offline_access tasks:read' && part.grant.askedConsent === false, `${broad.claims.scope} | ${part.claims.scope}`)
    // the user connects again and leaves only reading tasks ticked
    const again = await grant(nc, BROAD, { accept: null, extra: { prompt: 'consent' } })
    const narrowed = await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, scope: 'openid offline_access tasks:read', oauth_query: again.consentQuery } })
    const fresh = await exchange(nc, { code: codeOf(narrowed), verifier: again.verifier })
    check('consenting again to less issues a token with less', fresh.status === 200 && scopeOf(fresh.json.access_token) === 'openid offline_access tasks:read', fresh.json?.error)
    const broadRefresh = await refreshWith(nc, broad.refresh_token)
    check('the refresh token that held more goes on, and renews with no more than the consent', broadRefresh.status === 200 && scopeOf(broadRefresh.json.access_token) === 'openid offline_access tasks:read', `${broadRefresh.status} ${broadRefresh.json?.access_token ? scopeOf(broadRefresh.json.access_token) : ''}`)
    check('and the access token it had issued is refused at once', (await mcp(broad.access_token, rpc('tools/list', {}))).status === 401)
    check('no live refresh token of that connection holds more than the consent', sql(`select count(*) from "oauthRefreshToken" rt join "oauthConsent" c on c."userId" = rt."userId" and c."clientId" = rt."clientId" and c."referenceId" = rt."referenceId" where rt."clientId" = '${nc}' and rt.revoked is null and not (rt.scopes <@ c.scopes)`) === '0')
    const partRefresh = await refreshWith(nc, part.refresh_token)
    check('a token that already held no more than the new consent keeps renewing', partRefresh.status === 200 && (await mcp(partRefresh.json.access_token, rpc('tools/list', {}))).status === 200, `${partRefresh.status}`)
    check('the new token works', (await mcp(fresh.json?.access_token, rpc('tools/list', {}))).status === 200)

    // L-01: a client set to skip consent is refused before any code is issued
    const sc = (await newClient(user, 'Full check skip-consent client')).client_id
    sql(`update "oauthClient" set "skipConsent" = true where "clientId" = '${sc}'`)
    const skipped = await grant(sc, 'openid offline_access tasks:read', { accept: null })
    check('a client set to skip consent gets no authorization code', !skipped.code && !/[?&]code=/.test(skipped.final ?? skipped.start.location ?? ''), `${skipped.start.status} ${(skipped.final ?? skipped.start.location ?? skipped.start.text ?? '').slice(0, 160)}`)
    check('and no token row was written for it', sql(`select count(*) from "oauthRefreshToken" where "clientId" = '${sc}'`) === '0')
  })

  // ================================================================ finding of review M
  await section('finding of review M', async () => {
    // M-01: the token that held more was already replaced by one that holds less when the consent is narrowed
    const BROAD = 'openid offline_access tasks:read tasks:write'
    const NARROW = 'openid offline_access tasks:read'
    const mc = (await newClient(user, 'Full check narrow-after-rotation client')).client_id
    const first = await tokens(mc, BROAD)
    const rotated = await refreshWith(mc, first.refresh_token, { scope: NARROW })
    check('a refresh may ask for less: the new token holds less and the access token issued before still works', rotated.status === 200 && scopeOf(rotated.json.access_token) === NARROW && (await mcp(first.access_token, rpc('tools/list', {}))).status === 200, `${rotated.status}`)
    const again = await grant(mc, BROAD, { accept: null, extra: { prompt: 'consent' } })
    const narrowed = await user('POST', '/api/auth/oauth2/consent', { body: { accept: true, scope: NARROW, oauth_query: again.consentQuery } })
    const fresh = await exchange(mc, { code: codeOf(narrowed), verifier: again.verifier })
    check('narrowing the consent then refuses the earlier access token that held more, at once', fresh.status === 200 && (await mcp(first.access_token, rpc('tools/list', {}))).status === 401)
    const kept = await refreshWith(mc, rotated.json?.refresh_token)
    check('the refresh token that held no more than the new consent keeps renewing, and its new access token works', kept.status === 200 && (await mcp(kept.json.access_token, rpc('tools/list', {}))).status === 200, `${kept.status}`)
    check('the token issued by the new consent works', (await mcp(fresh.json?.access_token, rpc('tools/list', {}))).status === 200)
    // widening is not a revocation
    const wc = (await newClient(user, 'Full check widen client')).client_id
    const narrowFirst = await tokens(wc, NARROW)
    const wider = await tokens(wc, BROAD)
    check('consenting to more refuses nothing that was issued before', wider.grant.askedConsent === true && (await mcp(narrowFirst.access_token, rpc('tools/list', {}))).status === 200 && (await refreshWith(wc, narrowFirst.refresh_token)).status === 200)
  })

  // ================================================================ editing the permissions of a connection
  await section('permissions of a connection', async () => {
    const CONNECTIONS = '/api/internal/oauth-connections'
    const ec = (await newClient(user, 'Full check edit client', 'openid offline_access tasks:read tasks:write customers:read customers:delete')).client_id
    const full = await tokens(ec, 'openid offline_access tasks:read tasks:write customers:read')
    const mine = async () => ((await user('GET', CONNECTIONS)).json?.data ?? []).find((c) => c.clientId === ec && c.teamId === TEAM)
    check('the connection holds what was consented to', JSON.stringify((await mine())?.scopes) === '["customers:read","tasks:read","tasks:write"]', JSON.stringify((await mine())?.scopes))

    const edited = await user('PATCH', CONNECTIONS, { body: { clientId: ec, teamId: TEAM, scopes: ['tasks:read', 'customers:read', 'posts:delete'] } })
    check('taking a permission away answers that it changed', edited.status === 200 && edited.json?.changed === true, `${edited.status} ${edited.text.slice(0, 100)}`)
    check('the connection now holds less, and nothing it was not given', JSON.stringify((await mine())?.scopes) === '["customers:read","tasks:read"]', JSON.stringify((await mine())?.scopes))
    check('the access token issued before is refused at once', (await mcp(full.access_token, rpc('tools/list', {}))).status === 401)
    const renewed = await refreshWith(ec, full.refresh_token)
    check('the application stays connected: its refresh token renews, with less', renewed.status === 200 && scopeOf(renewed.json.access_token) === 'openid offline_access tasks:read customers:read', `${renewed.status} ${renewed.json?.access_token ? scopeOf(renewed.json.access_token) : renewed.text.slice(0, 120)}`)
    check('what it kept works', (await toolCall(renewed.json?.access_token, 'app_list_tasks')).json?.result?.isError !== true && (await mcp(renewed.json?.access_token, rpc('tools/list', {}))).status === 200)
    const denied = await toolCall(renewed.json?.access_token, 'app_create_task', { title: 'full check edit' })
    check('what was taken away is refused as a missing permission', denied.status === 403 && /insufficient_scope/.test(wwwAuthenticate(denied)), `${denied.status}`)

    check('saving the same permissions changes nothing', (await user('PATCH', CONNECTIONS, { body: { clientId: ec, teamId: TEAM, scopes: ['tasks:read', 'customers:read'] } })).json?.changed === false)
    const none = await user('PATCH', CONNECTIONS, { body: { clientId: ec, teamId: TEAM, scopes: [] } })
    check('keeping nothing is refused: that is disconnecting', none.status === 400 && none.json?.code === 'NO_PERMISSION_LEFT', `${none.status} ${none.json?.code}`)
    check('a connection that is not there is a 404, and no session a 401', (await user('PATCH', CONNECTIONS, { body: { clientId: 'nope', teamId: TEAM, scopes: ['tasks:read'] } })).status === 404 && (await anon('PATCH', CONNECTIONS, { body: { clientId: ec, teamId: TEAM, scopes: ['tasks:read'] } })).status === 401)

    // connecting again: the consent screen is told what the connection holds, and accepting that takes nothing away
    const again = await grant(ec, 'openid offline_access tasks:read tasks:write customers:read customers:delete', { accept: null })
    const challenge = new URLSearchParams(again.consentQuery ?? '').get('code_challenge')
    const screen = (await user('GET', `/api/internal/oauth-team?${new URLSearchParams({ authorization: challenge ?? '', client_id: ec })}`)).json
    check('the consent screen of an application already connected is told what it holds', again.askedConsent === true && JSON.stringify([...(screen?.granted ?? [])].sort()) === '["customers:read","tasks:read"]', JSON.stringify(screen?.granted))
    const first = await grant((await newClient(user, 'Full check never-connected client')).client_id, 'openid offline_access tasks:read', { accept: null })
    const firstScreen = (await user('GET', `/api/internal/oauth-team?${new URLSearchParams({ authorization: new URLSearchParams(first.consentQuery ?? '').get('code_challenge') ?? '', client_id: 'never-connected' })}`)).json
    check('and of one that is not connected, that it holds nothing yet', firstScreen?.granted === null && Array.isArray(firstScreen?.allowed), JSON.stringify(firstScreen?.granted))

    // ---- P-58: the scopes of sign-in are the ones some tool of the server needs, whatever a client asks for
    const unused = (s) => /^patterns:|^tasks:delete$/.test(s)
    const prm = (await anon('GET', '/.well-known/oauth-protected-resource/api/mcp')).json
    check('the resource publishes only scopes some tool uses (no patterns, no deleting tasks)', prm?.scopes_supported?.includes('tasks:write') && prm.scopes_supported.includes('customers:delete') && !prm.scopes_supported.some(unused), JSON.stringify(prm?.scopes_supported))
    check('the authorization server publishes only scopes some tool uses', asm.json?.scopes_supported?.includes('tasks:write') && !asm.json.scopes_supported.some(unused), JSON.stringify(asm.json?.scopes_supported))
    check('the consent screen is offered only scopes some tool uses', firstScreen?.allowed?.includes('tasks:write') && !firstScreen.allowed.some(unused), JSON.stringify(firstScreen?.allowed))
    // ---- P-69 (A+): a retired scope is still accepted, and it is not published, offered, granted or issued
    const RETIRED = /patterns:|tasks:delete/
    const OLD_LIST = 'openid offline_access tasks:read tasks:write tasks:delete patterns:read patterns:write customers:read'
    {
      // the policy of the resource is what cuts a token down to the active scopes: it has to be in the row, also in a
      // database whose row was created before there was a policy (run with the row emptied before the app starts)
      const policy = sql(`select "allowedScopes" from "oauthResource" where identifier = '${RESOURCE}'`) ?? ''
      check('the resource row carries the active list as its policy', /tasks:write/.test(policy) && /offline_access/.test(policy) && !/patterns:|tasks:delete/.test(policy), policy.slice(0, 200))
    }
    check('the consent screen is told what is offered, and it is the active list', Array.isArray(firstScreen?.offered) && firstScreen.offered.includes('tasks:write') && !firstScreen.offered.some(unused), JSON.stringify(firstScreen?.offered))
    {
      // a client that kept the list of an older deployment (ChatGPT stores it with the connector) asks for all of it
      const old = await newClient(user, 'Full check older-list client', OLD_LIST)
      check('a client can still be registered with a scope whose tool was retired', !!old.client_id)
      const g = await grant(old.client_id, OLD_LIST)
      const t = g.code ? (await exchange(old.client_id, g)).json : null
      const scope = t?.access_token ? scopeOf(t.access_token) : ''
      check('asking for retired scopes is not refused: the authorization goes through', !!g.code, `${(g.final ?? g.start.location ?? '').slice(0, 160)}`)
      check('and they are not granted: the token has the active ones that were ticked by default', /tasks:read/.test(scope) && /tasks:write/.test(scope) && !RETIRED.test(scope), scope)
      check('the token response says what was granted', t?.scope === scope, `${t?.scope}`)
      const consentScopes = sql(`select scopes from "oauthConsent" where "clientId" = '${old.client_id}'`) ?? ''
      check('the consent does not hold them either', /tasks:read/.test(consentScopes) && !RETIRED.test(consentScopes), consentScopes)
      // writing them back through the endpoint that rewrites a consent
      const consentId = sql(`select id from "oauthConsent" where "clientId" = '${old.client_id}'`)
      const rewritten = await user('POST', '/api/auth/oauth2/update-consent', { body: { id: consentId, update: { scopes: ['openid', 'offline_access', 'tasks:read', 'tasks:delete', 'patterns:write'] } } })
      const after = sql(`select scopes from "oauthConsent" where "clientId" = '${old.client_id}'`) ?? 'unread'
      check('nor can they be written back into a consent', after !== 'unread' && !RETIRED.test(after), `${rewritten.status} ${after}`)
    }
    {
      // a connection made before the scopes were retired: its consent and its refresh token hold them, as the real
      // ChatGPT connection of the test deployment did
      const held = `'["patterns:write","tasks:delete"]'::jsonb`
      const lc = (await newClient(user, 'Full check earlier connection', OLD_LIST)).client_id
      const lt = await tokens(lc, 'openid offline_access tasks:read tasks:write')
      sql(`update "oauthConsent" set scopes = scopes || ${held} where "clientId" = '${lc}'`)
      sql(`update "oauthRefreshToken" set scopes = scopes || ${held} where "clientId" = '${lc}' and revoked is null`)
      const listedConnection = (await user('GET', '/api/internal/oauth-connections')).json?.data?.find((c) => c.clientId === lc)
      check('connected applications shows it with the permissions that do something', !!listedConnection && listedConnection.scopes.includes('tasks:write') && !listedConnection.scopes.some(unused), JSON.stringify(listedConnection?.scopes))
      const lr = await refreshWith(lc, lt.refresh_token)
      const renewedScope = lr.status === 200 ? scopeOf(lr.json.access_token) ?? '' : ''
      check('a connection that holds a retired scope renews, instead of being refused', lr.status === 200, lr.status === 200 ? '200' : `${lr.status} ${lr.text.slice(0, 160)}`)
      check('and the renewed token carries only active scopes', /tasks:write/.test(renewedScope) && !RETIRED.test(renewedScope), renewedScope)
      const liveRefresh = sql(`select scopes from "oauthRefreshToken" where "clientId" = '${lc}' and revoked is null`) ?? ''
      check('as does the refresh token that replaces the old one', /tasks:write/.test(liveRefresh) && !RETIRED.test(liveRefresh), liveRefresh)
      const listed = lr.status === 200 ? await toolCall(lr.json.access_token, 'app_list_tasks', { limit: 1 }) : null
      check('its tools keep working', listed?.status === 200 && !listed.json?.result?.isError, `${listed?.status} ${toolText(listed ?? {}).slice(0, 120)}`)
      const names = lr.status === 200 ? (await mcp(lr.json.access_token, rpc('tools/list', {}))).json?.result?.tools?.map((t) => t.name) ?? [] : []
      check('there is still no tool for what was kept out (patterns, deleting tasks)', names.length > 0 && !names.some((n) => /pattern|delete_task/.test(n)), names.filter((n) => /pattern|delete_task/.test(n)).join(','))
      // a call it has no permission for: the challenge names what to ask for, and nothing retired
      const refusedCall = lr.status === 200 ? await toolCall(lr.json.access_token, 'app_create_customer', { name: 'x', account: 1, office: 'x' }) : null
      const stepUp = refusedCall ? wwwAuthenticate(refusedCall) : ''
      check('a step-up challenge names the missing scope and no retired one', refusedCall?.status === 403 && /customers:write/.test(stepUp) && !RETIRED.test(stepUp), `${refusedCall?.status} ${stepUp.slice(0, 200)}`)
      const renewedAgain = lr.status === 200 ? await refreshWith(lc, lr.json.refresh_token) : null
      check('and it renews again', renewedAgain?.status === 200, `${renewedAgain?.status} ${renewedAgain?.text?.slice(0, 120)}`)
    }
    {
      // a scope that never was one of the server's is still refused
      const unknown = await user('POST', '/api/auth/oauth2/create-client', { body: { client_name: 'Full check unknown-scope client', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', application_type: 'native', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: 'openid offline_access tasks:read nosuch:read' } })
      const outcome = unknown.json?.client_id ? 'registered' : `registration: ${unknown.status} ${unknown.text.slice(0, 160)}`
      check('a scope the server never had is still refused', /invalid_scope/.test(outcome), outcome)
    }
  })

  // ================================================================ the consent is what a connection may do, on every request
  await section('consent authority', async () => {
    // An access token that says more than the consent has: what the authorization server can hand out when the user
    // takes a permission away between the steps of a renewal. Made here by writing the consent with the triggers off,
    // so that no revocation is recorded and only the resource server's own reading of the consent is left to refuse.
    const oc = (await newClient(user, 'Full check consent-authority client')).client_id
    const t = await tokens(oc, 'openid offline_access tasks:read tasks:write')
    const triggersOff = sqlRefusal(`set session_replication_role = replica; update "oauthConsent" set scopes = '["openid","offline_access","tasks:read"]' where "clientId" = '${oc}'`) === ''
    if (triggersOff) {
      const listed = await toolCall(t.access_token, 'app_list_tasks')
      const written = await toolCall(t.access_token, 'app_create_task', { title: 'full check consent authority' })
      check('a token that says more than the consent has is held to the consent: what the consent has works', listed.status === 200 && listed.json?.result?.isError !== true, `${listed.status}`)
      check('and what the consent no longer has is refused as a missing permission', written.status === 403 && /insufficient_scope/.test(wwwAuthenticate(written)) && sql(`select count(*) from tasks where title = 'full check consent authority'`) === '0', `${written.status}`)
      sql(`set session_replication_role = replica; delete from "oauthConsent" where "clientId" = '${oc}'`)
      const ended = await mcp(t.access_token, rpc('tools/list', {}))
      check('a token whose connection has no consent left is refused, whatever it says', ended.status === 401, `${ended.status} ${ended.json?.error?.message ?? ''}`)
    } else {
      console.log('skip: the consent-authority checks need a role that can switch triggers off (the owner of a local database)')
    }
  })

  // ================================================================ a consent removed through the authorization server's own endpoint
  await section('delete-consent, update-consent', async () => {
    const pc = (await newClient(user, 'Full check delete-consent client')).client_id
    const t = await tokens(pc, 'openid offline_access tasks:read tasks:write')
    const consents = (await user('GET', '/api/auth/oauth2/get-consents')).json ?? []
    const mine = [].concat(consents).find((c) => c.clientId === pc && c.referenceId === TEAM)
    const removed = await user('POST', '/api/auth/oauth2/delete-consent', { body: { id: mine?.id ?? 'none' } })
    check('the authorization server removes a consent on its own endpoint', !!mine && removed.status === 200, `${removed.status} ${removed.text.slice(0, 100)}`)
    check('the connection is ended with it: its access token is refused', (await mcp(t.access_token, rpc('tools/list', {}))).status === 401)
    check('and its refresh token is gone', (await refreshWith(pc, t.refresh_token)).status >= 400 && sql(`select count(*) from "oauthRefreshToken" where "clientId" = '${pc}'`) === '0')
    // the application is authorized again
    const again = await tokens(pc, 'openid offline_access tasks:read')
    check('authorizing the application again asks for consent and gives it a new connection', again.grant.askedConsent === true && (await mcp(again.access_token, rpc('tools/list', {}))).status === 200)
    check('what the ended connection had been issued does not come back: its access token stays refused', (await mcp(t.access_token, rpc('tools/list', {}))).status === 401)
    check('nor its refresh token', (await refreshWith(pc, t.refresh_token)).status >= 400)
    // rewriting a consent directly is held to the role too: Carlos, a plain member of OTHER_TEAM, cannot write customers there
    const rc = (await newClient(user, 'Full check update-consent client', 'openid offline_access tasks:read tasks:write customers:read customers:write')).client_id
    await tokens(rc, 'openid offline_access tasks:read', { team: OTHER_TEAM })
    const theirs = [].concat((await user('GET', '/api/auth/oauth2/get-consents')).json ?? []).find((c) => c.clientId === rc && c.referenceId === OTHER_TEAM)
    const rewritten = await user('POST', '/api/auth/oauth2/update-consent', { body: { id: theirs?.id ?? 'none', update: { scopes: ['openid', 'offline_access', 'tasks:read', 'tasks:write', 'customers:write'] } } })
    const stored = sql(`select scopes::text from "oauthConsent" where id = '${theirs?.id}'`)
    check('a consent rewritten directly holds only what the role can hold in that team', rewritten.status === 200 && stored === '["openid", "offline_access", "tasks:read", "tasks:write"]', `${rewritten.status} ${stored}`)
  })

  // ================================================================ signing key rotation
  await section('signing key rotation', async () => {
    const kidOf = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[0], 'base64url').toString()).kid
    const kc = (await newClient(user, 'Full check rotation client')).client_id
    const before = await tokens(kc, 'openid offline_access tasks:read')
    const oldKid = kidOf(before.access_token)
    // the key reaches the end of its signing life
    sql(`update jwks set "expiresAt" = now() - interval '1 minute' where id = '${oldKid}'`)
    const after = await refreshWith(kc, before.refresh_token)
    const newKid = after.json?.access_token ? kidOf(after.json.access_token) : null
    check('a token issued after the signing key expired is signed with a new key', after.status === 200 && !!newKid && newKid !== oldKid, `${oldKid} -> ${newKid}`)
    check('the new key signs for 30 days', sql(`select (extract(epoch from "expiresAt" - now()) / 86400)::int from jwks where id = '${newKid}'`) === '30', sql(`select "expiresAt" from jwks where id = '${newKid}'`))
    const published = (await anon('GET', '/api/auth/jwks')).json?.keys?.map((k) => k.kid) ?? []
    check('the replaced key stays published beside the new one', published.includes(oldKid) && published.includes(newKid), published.join(','))
    check('a token signed with the replaced key is still accepted', (await mcp(before.access_token, rpc('tools/list', {}))).status === 200)
    check('a token signed with the new key is accepted', (await mcp(after.json?.access_token, rpc('tools/list', {}))).status === 200)
  })

  // ================================================================ password change
  await section('password change', async () => {
    const pc = (await newClient(user, 'Full check password client')).client_id
    const pw = await tokens(pc, 'openid offline_access tasks:read')
    const NEW_PASSWORD = `${PASSWORD}-changed-9`
    const change = await user('POST', '/api/auth/change-password', { body: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, revokeOtherSessions: false } })
    const afterChangeRefresh = await refreshWith(pc, pw.refresh_token)
    const afterChangeCall = await mcp(pw.access_token, rpc('tools/list', {}))
    const restore = await user('POST', '/api/auth/change-password', { body: { currentPassword: NEW_PASSWORD, newPassword: PASSWORD, revokeOtherSessions: false } })
    check('changing the password ends the user\'s MCP connections: refresh refused, access token refused at once', change.status === 200 && afterChangeRefresh.status >= 400 && afterChangeCall.status === 401, `change ${change.status}, refresh ${afterChangeRefresh.status} ${afterChangeRefresh.json?.error ?? ''}, call ${afterChangeCall.status}; restored ${restore.status}`)
    if (change.status === 200 && restore.status !== 200) setupFailed('the password of the sample user could not be restored: the sample data needs a reset')
  })

  // ================================================================ suspension
  await section('suspension', async () => {
    const sc = (await newClient(user, 'Full check suspension client')).client_id
    const s = await tokens(sc, 'openid offline_access tasks:read')
    sql(`update users set role='suspended' where id='${USER}'`)
    const suspendedCall = await mcp(s.access_token, rpc('tools/list', {}))
    const suspendedRefresh = await refreshWith(sc, s.refresh_token)
    const suspendedAuthorize = await user('GET', authorizeUrl(sc, { scope: 'openid tasks:read', code_challenge: pkcePair().challenge, code_challenge_method: 'S256' }))
    sql(`update users set role='member' where id='${USER}'`)
    check('a suspended account: access token refused on the next call', suspendedCall.status === 401, suspendedCall.json?.error?.message)
    check('a suspended account: no refresh', suspendedRefresh.status >= 400, `${suspendedRefresh.status} ${suspendedRefresh.json?.error ?? ''}`)
    check('a suspended account: no new authorization', refused(suspendedAuthorize), (suspendedAuthorize.location ?? '').slice(0, 60))
    check('lifting the suspension does not bring the old connection back', (await refreshWith(sc, s.refresh_token)).status >= 400 && (await mcp(s.access_token, rpc('tools/list', {}))).status === 401)
    sql(`begin; insert into users (id,email,name,"emailVerified",role,"createdAt","updatedAt") values ('zz-del','zz-del@example.test','Z',true,'member',now(),now()); insert into "oauthRefreshToken" (id,token,"clientId","userId","expiresAt","createdAt",scopes) values ('zz-rt','zz-rt','${sc}','zz-del',now()+interval '1 day',now(),'[]'::jsonb); delete from users where id='zz-del'; commit`)
    check('a user with a live connection can be deleted', sql(`select count(*) from users where id='zz-del'`) === '0' && sql(`select count(*) from "oauthRefreshToken" where id='zz-rt'`) === '0')
    afterSuspension = await signIn(EMAIL)
    const back = await tokens(sc, 'openid offline_access tasks:read', { call: afterSuspension })
    check('the restored account can connect again', (await mcp(back.access_token, rpc('tools/list', {}))).status === 200)
  })

  // ================================================================ sign-out (by design it does not disconnect apps)
  await section('sign-out', async () => {
    const oc = (await newClient(afterSuspension, 'Full check sign-out client')).client_id
    const o = await tokens(oc, 'openid offline_access tasks:read', { call: afterSuspension })
    await afterSuspension('POST', '/api/auth/sign-out', { body: {} })
    const afterSignOut = await refreshWith(oc, o.refresh_token)
    check('signing out of the browser does not disconnect a connected app (by design)', afterSignOut.status === 200 && (await mcp(afterSignOut.json.access_token, rpc('tools/list', {}))).status === 200)
  })

  // ================================================================ 20 simultaneous choices of the same team for one authorization
  await section('concurrent team', async () => {
    // The route has the `write` limit, 50 a minute per address: the burst starts when the minute holds room for it
    await quiet('/api/internal/oauth-team', 25)
    const key = crypto.randomBytes(32).toString('base64url')
    const post = (teamId) => user('POST', '/api/internal/oauth-team', { body: { teamId, authorization: key } }).then((x) => x.status)
    const same = await Promise.all(Array.from({ length: 20 }, () => post(TEAM)))
    const other = await post(OTHER_TEAM)
    check('20 simultaneous choices of one team for one authorization are all accepted, and another team afterwards is refused', same.every((s) => s === 200) && other === 409, `${JSON.stringify([...new Set(same)])} | another team afterwards: ${other}`)
  })

  console.log(`\nmcp-oauth-full: waited ${waited.seconds} s in total for rate limits${limited.size ? ` (${[...limited].map(([route, n]) => `${route} x${n}`).join(', ')})` : ''}`)
  return checks
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(`mcp-oauth-full: ${error.message}`)
    process.exitCode = 2
  })
}
