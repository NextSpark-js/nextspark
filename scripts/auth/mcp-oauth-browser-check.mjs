#!/usr/bin/env node
/**
 * MCP browser sign-in (OAuth 2.1) of the NextSpark dev app, the browser half. MANUAL ONLY.
 *
 * `mcp-oauth-runtime-check.mjs` and `mcp-oauth-full-check.mjs` drive the feature over HTTP. This drives the pages
 * themselves in headless Chromium (Playwright): React hydration, effects, cookies and the errors a person sees. It
 * starts the built `apps/dev` (`next start`, in demo mode) and stops it at the end. Each
 * journey runs in a fresh browser context, with an OAuth client of its own, registered first through
 * `POST /api/auth/oauth2/create-client` by a separate signed-in API session, so nothing depends on an external
 * client-metadata URL. The redirect URI is a loopback URL nothing listens on: the browser's navigation to it is
 * caught and its query is read, never loaded.
 *
 *   happy path           authorize as a signed-out browser -> login page -> password -> team picker -> consent screen
 *                        -> Allow -> redirect with code, state and iss -> the code buys a token bound to the team
 *                        picked -> tools/list and a read through /api/mcp
 *   wrong password       the error is shown and the browser stays on the login page with the signed request; the
 *                        right password then continues the same authorization to the team picker and the code
 *   deny                 Deny sends the browser back with error=access_denied and no code
 *   unticked permission  one permission unticked on the consent screen: the token carries only what stayed ticked
 *   quiet consent screen the screen waits for a person without asking for the client's public data again and again
 *
 *   node scripts/auth/mcp-oauth-browser-check.mjs --app <built apps/dev dir> [--port 3995]
 *        [--rls-database-url <url of a role row-level security applies to>] [--database-url <owner url>]
 *        [--json <file>] [--shots <dir>] [--request-timeout 30000]
 *
 * The login page of a production build of apps/dev (a `domain-restricted` project) offers email sign-in only in demo mode,
 * which the script turns on for the server it starts (NEXTSPARK_DEMO_MODE=true, read by the server at run time): the
 * page then shows the password form and lists the sample accounts with their password. Demo mode also closes sign-up,
 * sends email to the log, turns billing off, drops the per-email sign-in budget (the per-address one stays) and refuses
 * to start next to credentials of a real service, so the script removes RESEND_*, SMTP_*, S3_* and the billing keys
 * from the server's environment and gives it a local UPLOADS_DIR. Nothing in the OAuth endpoints, the consent or
 * the MCP resource depends on it. A server that shows no password form fails the first check that needs it.
 *
 * It needs what the full check needs: the migrated sample data of apps/dev (`pnpm db:seed`), a production build made with
 * MCP_OAUTH_ENABLED=true, NEXTSPARK_AUTH_RUNTIME_ONLY=email,google and NEXT_PUBLIC_APP_URL=http://localhost:<port>, `psql`
 * on the PATH, and a database on this machine: it REFUSES (exit 2) any host but localhost, 127.0.0.1 or ::1, because
 * it registers clients and records consents and tokens. It also needs the Chromium of the pinned Playwright
 * (`pnpm exec playwright install chromium`). The database options, the server environment and the password of the sample
 * users (read from the app's config/dev.config.ts, or MCP_FULL_CHECK_PASSWORD) are the full check's, and so is the
 * handling of --rls-database-url (see its header).
 *
 * Screenshots (--shots <dir>, off by default) are taken of the team picker and the consent screen only: the login
 * page can list the demo accounts and their password, so it is never captured. No message, nor the --json file,
 * carries a token, an authorization code, a cookie or the password.
 *
 * Why it is not part of CI: it needs the sample users and teams of apps/dev, a browser binary, and it writes to the
 * database. Run it by hand before a release that touches the feature, or by manual workflow dispatch. Running it twice
 * on one database works: its clients are new on every run.
 *
 * Every check runs, whatever the earlier ones did: a journey that cannot go on fails once, with the step it stopped at,
 * and the next journey runs. At the end it prints `N of M checks passed` and lists the failed ones.
 * Exit 0 all checks passed, 1 at least one failed, 2 usage or environment error.
 */
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isHydrationError, waitFor } from '../accessibility/axe-scan.mjs'
import { cookieHeader, updateJar } from './auth-runtime-check.mjs'
import { EMAIL, OTHER_TEAM, TEAM, UsageError, databaseHost, environmentOf, scrub, summary } from './mcp-oauth-full-check.mjs'
import { claimsOf, pkcePair } from './mcp-oauth-runtime-check.mjs'

/** A loopback redirect URI nothing listens on: the browser's request to it is answered by the script, never sent. */
export const REDIRECT = 'http://127.0.0.1:53998/callback'
/** What each journey's client registers and asks for. */
export const CLIENT_SCOPE = 'openid offline_access tasks:read tasks:write customers:read'
export const ASKED_SCOPE = 'tasks:read tasks:write customers:read offline_access'
/** The requests for the client's public data a consent screen at rest may make (the original defect made 2305 in 20 s). */
export const MAX_QUIET_REQUESTS = 2
export const HOLD_MS = 8000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const cy = (name) => `[data-cy="${name}"]`

function usage() {
  return 'usage: mcp-oauth-browser-check.mjs --app <built apps/dev dir> [--port 3995] [--rls-database-url <url>] [--database-url <owner url>] [--json <file>] [--shots <dir>] [--request-timeout 30000]'
}

/** What demo mode refuses to start next to: credentials of a real email, storage or billing service. */
const REAL_SERVICE_VARIABLE = /^(RESEND_|SMTP_|S3_|BLOB_READ_WRITE_TOKEN$|(NEXT_PUBLIC_)?(STRIPE|POLAR|LEMONSQUEEZY|PADDLE)_\w*(KEY|TOKEN|SECRET)$)/

/**
 * The environment the built app is started with: the full check's gate decisions (accepted risks, the database roles),
 * in demo mode so that the login page offers the password form. Demo mode refuses real services, so those are dropped.
 */
export function serverEnvironment({ env, ownerUrl, rlsUrl, port, uploadsDir }) {
  // The rate limiter stays on, and the runtime switch of the feature is the project's default: both are dropped
  const { DISABLE_RATE_LIMITING: _off, MCP_OAUTH_ENABLED: _switch, ...rest } = env
  const base = `http://localhost:${port}`
  return {
    ...Object.fromEntries(Object.entries(rest).filter(([name]) => !REAL_SERVICE_VARIABLE.test(name))),
    DATABASE_URL: rlsUrl ?? ownerUrl,
    ...(rlsUrl ? { DATABASE_SERVICE_URL: ownerUrl } : {}),
    NODE_ENV: 'production',
    BETTER_AUTH_URL: base,
    NEXT_PUBLIC_APP_URL: base,
    NEXTSPARK_AUTH_RUNTIME_ONLY: 'email,google',
    NEXTSPARK_DEMO_MODE: 'true',
    EMAIL_PROVIDER: 'console',
    STORAGE_DRIVER: 'local',
    UPLOADS_DIR: uploadsDir,
    MCP_ENABLED: 'true',
    MCP_OAUTH_ACCEPT_RISKS: rlsUrl ? 'no-shared-rate-limit' : 'no-shared-rate-limit,rls-not-enforced',
  }
}

/** The authorization request of a client, as the URL a person's browser is sent to. */
export function authorizeUrl(base, { clientId, state, challenge, scope = ASKED_SCOPE, redirect = REDIRECT }) {
  const query = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirect, state, scope,
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${base}/api/mcp`,
  })
  return `${base}/api/auth/oauth2/authorize?${query}`
}

/** What the redirect back to the client carries; `code` is null when it carries none. */
export function callbackOf(url) {
  const params = new URL(url).searchParams
  return { code: params.get('code'), state: params.get('state'), iss: params.get('iss'), error: params.get('error') }
}

/** `data-cy` of a permission box (`tasks-write`) as its scope (`tasks:write`). */
export function scopeOfBox(dataCy) {
  const name = String(dataCy).replace(/^oauth-consent-/, '')
  const at = name.lastIndexOf('-')
  return at < 0 ? name : `${name.slice(0, at)}:${name.slice(at + 1)}`
}

/** The scope a token must carry: what was asked for and stayed ticked, with the scopes that are not entity permissions as asked. */
export function expectedScope(asked, ticked) {
  const entity = /^.+:(read|write|delete)$/
  return String(asked).split(/\s+/).filter(Boolean).filter((scope) => !entity.test(scope) || ticked.includes(scope)).sort().join(' ')
}

/** Two scope strings hold the same words. */
export function sameWords(a, b) {
  const words = (s) => [...new Set(String(s ?? '').split(/\s+/).filter(Boolean))].sort().join(' ')
  return words(a) === words(b)
}

/** Responses recorded as `METHOD /path status`: how many are for the client's public data, and how many were refused as too many. */
export function countPublicClient(responses) {
  return responses.filter((r) => r.includes('/oauth2/public-client')).length
}
export function countTooMany(responses) {
  return responses.filter((r) => r.endsWith(' 429')).length
}

/** Whether a page may be screenshotted: never the login page, which can list the demo accounts and their password. */
export function mayCapture(url) {
  try {
    const { pathname } = new URL(url)
    return pathname.startsWith('/oauth/')
  } catch {
    return false
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      app: { type: 'string' },
      port: { type: 'string', default: '3995' },
      'rls-database-url': { type: 'string' },
      'database-url': { type: 'string' },
      json: { type: 'string' },
      shots: { type: 'string' },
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
  if (values.shots) mkdirSync(values.shots, { recursive: true })
  console.log(`mcp-oauth-browser: database ${databaseHost(ownerUrl)}:${new URL(ownerUrl).port || '5432'} (owner)${rlsUrl ? `, the app connects as a row-level-security role on ${databaseHost(rlsUrl)}` : ': no --rls-database-url, the server connects as the owner and accepts rls-not-enforced, so row-level security is not exercised'}`)

  let serverProc, browser, uploadsDir
  let serverLog = ''
  try {
    let chromium
    try {
      ;({ chromium } = await import('playwright'))
      browser = await chromium.launch()
    } catch (error) {
      throw new UsageError(`Playwright's Chromium could not be launched: ${String(error.message).split('\n')[0]} (install it with: pnpm exec playwright install chromium)`)
    }
    uploadsDir = mkdtempSync(path.join(tmpdir(), 'mcp-oauth-browser-uploads-'))
    serverProc = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(port)], {
      cwd: app,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: serverEnvironment({ env: process.env, ownerUrl, rlsUrl, port, uploadsDir }),
    })
    serverProc.stdout.on('data', (c) => (serverLog += c))
    serverProc.stderr.on('data', (c) => (serverLog += c))
    if (!(await waitFor(`${api}/login`, 120_000))) throw new Error('the project did not start')

    const started = Date.now()
    const checks = await battery({ browser, base, api, passwordOf, requestTimeout, shots: values.shots })
    const result = summary(checks)
    console.log(`\nmcp-oauth-browser: ${result.line} in ${Math.round((Date.now() - started) / 1000)} s${rlsUrl ? ', with row-level security applied to the app connection' : ''}`)
    if (result.failed.length) console.log(`mcp-oauth-browser: FAILED:\n${result.failed.map((f) => `  - ${f.name}${f.detail ? `  (${f.detail})` : ''}`).join('\n')}`)
    if (values.json) writeFileSync(values.json, JSON.stringify(checks.map(({ name, pass, detail }) => ({ name, pass, detail })), null, 2))
    process.exitCode = result.failed.length ? 1 : 0
    if (result.failed.length) console.error(`mcp-oauth-browser: server log tail\n${scrub(serverLog.slice(-1500), password)}`)
  } catch (error) {
    if (error instanceof UsageError) throw error
    console.error(`mcp-oauth-browser: ${scrub(error.message, password)}${serverLog ? `\n--- server log ---\n${scrub(serverLog.slice(-3000), password)}` : ''}`)
    process.exitCode = 2
  } finally {
    await browser?.close().catch(() => {})
    serverProc?.kill()
    if (uploadsDir) rmSync(uploadsDir, { recursive: true, force: true })
  }
}

/** The journeys: runs every one against the app at `base` and returns the list of `{ name, pass, detail }`. */
async function battery({ browser, base, api, passwordOf, requestTimeout, shots }) {
  const PASSWORD = passwordOf(EMAIL)
  const RESOURCE = `${base}/api/mcp`
  const ISSUER = `${base}/api/auth`
  const checks = []
  const shown = (detail) => scrub(detail, PASSWORD).slice(0, 420)
  let prefix = ''
  const check = (name, pass, detail) => {
    const text = detail === undefined ? '' : shown(detail)
    checks.push({ name: `${prefix}${name}`, pass: !!pass, detail: text })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${prefix}${name}${text ? `  — ${text}` : ''}`)
  }

  const NO_FORM = 'the login page offers no password form: the app must run with NEXTSPARK_DEMO_MODE=true (the script sets it for the server it starts; a project that is not a demo needs a login method that shows one)'

  // ---- the client's side: plain HTTP, with no browser ----
  /** A signed-in API session: its own cookie jar, never the browser's. */
  async function apiSession(email, secret) {
    const jar = new Map()
    const call = async (method, url, { body, form, headers = {}, cookies = true } = {}) => {
      try {
        const res = await fetch(api + url, {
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
        const text = await res.text()
        updateJar(jar, res.headers.getSetCookie())
        let json
        try { json = JSON.parse(text) } catch { /* not JSON */ }
        return { status: res.status, json, text, headers: res.headers }
      } catch (e) {
        return { status: 0, json: undefined, text: '', headers: new Headers(), error: `${method} ${url} got no answer within ${requestTimeout} ms: ${e.cause?.code ?? e.message}` }
      }
    }
    const signedIn = await call('POST', '/api/auth/sign-in/email', { body: { email, password: secret } })
    if (signedIn.status !== 200) throw new Error(`sign-in of the sample user ${email} answered ${signedIn.status} ${(signedIn.error ?? signedIn.text).slice(0, 120)}: is the app's database the migrated one with the sample data?`)
    return call
  }
  const registrar = await apiSession(EMAIL, PASSWORD)
  async function newClient(name) {
    const r = await registrar('POST', '/api/auth/oauth2/create-client', { body: { client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', application_type: 'native', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: CLIENT_SCOPE } })
    if (!r.json?.client_id) throw new Error(`registering the client "${name}" answered ${r.status} ${r.error ?? r.text.slice(0, 120)}`)
    return r.json.client_id
  }
  const plain = async (method, url, options) => {
    const target = url.startsWith('http') ? url : api + url
    try {
      const res = await fetch(target, { method, headers: { ...(options?.form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...(options?.body ? { 'content-type': 'application/json' } : {}), ...(options?.headers ?? {}) }, body: options?.form ? new URLSearchParams(options.form).toString() : options?.body ? JSON.stringify(options.body) : undefined, signal: AbortSignal.timeout(requestTimeout) })
      const text = await res.text()
      let json
      try { json = JSON.parse(text) } catch { /* not JSON */ }
      return { status: res.status, json, text, headers: res.headers }
    } catch (e) {
      return { status: 0, json: undefined, text: '', headers: new Headers(), error: e.message }
    }
  }
  const exchange = (clientId, code, verifier) => plain('POST', '/api/auth/oauth2/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: RESOURCE } })
  async function mcp(token, body) {
    const r = await plain('POST', '/api/mcp', { body, headers: { accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) } })
    const data = r.text.trimStart().startsWith('{') ? r.text : (r.text.split('\n').find((l) => l.startsWith('data:')) ?? 'data:{}').slice(5)
    let parsed = {}
    try { parsed = JSON.parse(data) } catch { /* not JSON */ }
    return { status: r.status, body: parsed, headers: r.headers }
  }
  const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params })

  // ---- the browser's side ----
  /** A fresh visitor: its own cookies; the redirect URI answered by the script and recorded; console and /api/auth traffic recorded. */
  async function visitor() {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    context.setDefaultTimeout(requestTimeout)
    const v = { context, callback: null, authResponses: [], consoleErrors: [], hydrationErrors: [] }
    await context.route(`${new URL(REDIRECT).origin}/**`, (route) => {
      v.callback = route.request().url()
      return route.fulfill({ status: 200, contentType: 'text/plain', body: 'callback' })
    })
    v.page = await context.newPage()
    v.page.on('console', (m) => {
      if (m.type() !== 'error') return
      const text = m.text()
      if (isHydrationError(text)) v.hydrationErrors.push(text.slice(0, 160))
      else v.consoleErrors.push(text.slice(0, 160))
    })
    v.page.on('pageerror', (e) => (isHydrationError(e.message) ? v.hydrationErrors : v.consoleErrors).push(e.message.slice(0, 160)))
    v.page.on('response', (r) => {
      const url = new URL(r.url())
      if (url.pathname.startsWith('/api/auth/')) v.authResponses.push(`${r.request().method()} ${url.pathname} ${r.status()}`)
    })
    return v
  }
  async function capture(page, name) {
    if (shots && mayCapture(page.url())) await page.screenshot({ path: path.join(shots, name) }).catch(() => {})
  }
  /** Waits for the page's URL to satisfy `test`; polling, because a page that navigates under the wait aborts a navigation wait. */
  async function untilPath(page, test, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      try { if (test(new URL(page.url()))) return } catch { /* about:blank */ }
    }
    throw new Error(`the page did not reach the expected address within ${ms} ms (it is on ${new URL(page.url()).pathname})`)
  }
  async function untilCallback(v, ms = 45_000) {
    for (const end = Date.now() + ms; !v.callback && Date.now() < end; ) await sleep(200)
    return v.callback ? callbackOf(v.callback) : null
  }
  /** The login page can open on social buttons, a one-time code or a sign-in link: gets to the password form. False when the page offers none. */
  async function toPasswordForm(page) {
    await page.locator(cy('login-form-card')).waitFor({ timeout: 60_000 })
    // The page asks the server which methods it offers before it draws any form
    await page.locator(cy('login-readiness-loading')).waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
    await sleep(500)
    for (let i = 0; i < 4 && (await page.locator(cy('login-password-input')).count()) === 0; i++) {
      const next = (await page.locator(cy('login-show-email')).count()) ? 'login-show-email' : (await page.locator(cy('login-use-password')).count()) ? 'login-use-password' : null
      if (!next) break
      await page.locator(cy(next)).first().click()
      await sleep(600)
    }
    return (await page.locator(cy('login-password-input')).count()) > 0
  }
  /** Submits the form and returns the status the sign-in route answered. The route has a limit of its own: a 429 is waited out and the form submitted again. */
  async function submitLogin(v, secret) {
    const { page } = v
    for (let attempt = 0; ; attempt++) {
      const seen = v.authResponses.length
      await page.locator(cy('login-email-input')).fill(EMAIL)
      await page.locator(cy('login-password-input')).fill(secret)
      await page.locator(cy('login-submit')).click()
      let status = null
      for (const end = Date.now() + 30_000; status === null && Date.now() < end; await sleep(100)) {
        status = Number(v.authResponses.slice(seen).find((r) => r.startsWith('POST /api/auth/sign-in/email '))?.split(' ')[2]) || null
      }
      if (status !== 429 || attempt >= 5) return status
      console.log('… the login form was rate limited: waiting 11 s')
      await sleep(11_000)
    }
  }
  /** Gets to the password form; no form is the first failed check of the journey, and the journey stops there. */
  async function loginForm(page) {
    const form = await toPasswordForm(page)
    check('the password form is on screen', form && (await page.locator(cy('login-email-input')).count()) === 1 && (await page.locator(cy('login-submit')).count()) === 1, form ? undefined : NO_FORM)
    if (!form) throw new Error('no password form to sign in with')
  }
  /** Opens the authorization of a new client in the visitor's browser, signed out; resolves to what the journey needs to finish it. */
  async function begin(v, name) {
    const clientId = await newClient(name)
    const { verifier, challenge } = pkcePair()
    const state = `browser-${crypto.randomBytes(4).toString('hex')}`
    const url = authorizeUrl(base, { clientId, state, challenge })
    await v.page.goto(url, { waitUntil: 'load', timeout: 120_000 })
    return { clientId, verifier, state, name, url }
  }
  const onLoginWithRequest = (page, a) => {
    const url = new URL(page.url())
    return url.pathname === '/login' && url.searchParams.has('sig') && url.searchParams.get('client_id') === a.clientId && url.searchParams.get('resource') === RESOURCE
  }
  async function teamPicker(v) {
    const { page } = v
    await untilPath(page, (u) => u.pathname === '/oauth/select-team', 30_000)
    await page.locator(`${cy('oauth-team')} button`).first().waitFor({ timeout: 60_000 })
    const offered = await page.$$eval('[data-cy^="oauth-team-"]', (els) => els.map((e) => e.getAttribute('data-cy').slice('oauth-team-'.length)))
    await capture(page, `${v.shotPrefix}-team.png`)
    return offered
  }
  async function chooseTeam(page, team) {
    await page.locator(cy(`oauth-team-${team}`)).click()
    await untilPath(page, (u) => u.pathname === '/oauth/consent', 60_000)
  }
  /** On the consent screen with the permissions drawn and Allow enabled: what the screen says and which boxes it shows. */
  async function consentScreen(v) {
    const { page } = v
    await page.locator(cy('oauth-consent')).waitFor({ timeout: 60_000 })
    await page.locator(cy('oauth-consent-permissions')).waitFor({ timeout: 30_000 })
    await page.waitForFunction(() => !document.querySelector('[data-cy="oauth-consent-allow"]')?.disabled, undefined, { timeout: 30_000 })
    const text = (await page.locator(cy('oauth-consent')).innerText()).replace(/\s+/g, ' ')
    const boxes = await page.$$eval('[data-cy^="oauth-consent-"][role="checkbox"]', (els) => els.map((e) => ({ dataCy: e.getAttribute('data-cy'), on: e.getAttribute('aria-checked') === 'true' })))
    await capture(page, `${v.shotPrefix}-consent.png`)
    return { text, boxes: boxes.map((b) => ({ scope: scopeOfBox(b.dataCy), on: b.on })) }
  }
  /** The code of the redirect exchanged for a token, with the token's claims. */
  async function useToken(clientId, a, callback) {
    const bought = await exchange(clientId, callback.code, a.verifier)
    const claims = claimsOf(bought.json?.access_token)
    return { bought, claims }
  }
  const hydration = (v) => check('no React hydration error on any page of the journey', v.hydrationErrors.length === 0, v.hydrationErrors[0] ?? `${v.consoleErrors.length} other console error(s)`)

  /** A journey in a visitor of its own: if it cannot go on, that is one failed check and the next journey runs. */
  async function journey(name, shotPrefix, body) {
    console.log(`\n== ${name}`)
    prefix = `${name}: `
    const v = await visitor()
    v.shotPrefix = shotPrefix
    try {
      await body(v)
    } catch (e) {
      const alert = await v.page.locator(cy('login-error-alert')).innerText({ timeout: 1000 }).then((t) => t.replace(/\s+/g, ' ').slice(0, 100), () => 'none')
      check('ran to its end', false, `${e?.name}: ${String(e?.message).split('\n')[0]} (on ${v.page.url().startsWith('http') ? new URL(v.page.url()).pathname : v.page.url()}; alert on screen: ${alert}; last /api/auth answers: ${v.authResponses.slice(-4).join(' ; ')})`)
      await capture(v.page, `${shotPrefix}-error.png`)
    } finally {
      await v.context.close().catch(() => {})
      prefix = ''
    }
  }
  /** Sign in with the right password from the login page and get to the consent screen through the team picker. */
  async function signInToConsent(v, team = TEAM) {
    await submitLogin(v, PASSWORD)
    const offered = await teamPicker(v)
    await chooseTeam(v.page, team)
    return offered
  }
  const toolNames = (r) => (r.body.result?.tools ?? []).map((t) => t.name)

  await journey('happy path', 'happy', async (v) => {
    const { page } = v
    const a = await begin(v, 'Browser check: happy path')
    check('authorize sends a signed-out browser to the login page with the signed authorization request', onLoginWithRequest(page, a), new URL(page.url()).pathname)
    await loginForm(page)
    await submitLogin(v, PASSWORD)
    await untilPath(page, (u) => u.pathname.startsWith('/oauth/') || u.pathname.includes('/dashboard'), 90_000)
    check('sign-in goes on with the authorization, not to the dashboard', new URL(page.url()).pathname.startsWith('/oauth/'), new URL(page.url()).pathname)
    const offered = await teamPicker(v)
    check('the team picker lists the teams of the user (an owned one and a joined one)', offered.includes(TEAM) && offered.includes(OTHER_TEAM) && offered.length >= 2, offered.join(','))
    await chooseTeam(page, TEAM)
    check('choosing a team leads to the consent screen', true, TEAM)
    const consent = await consentScreen(v)
    check('the consent screen names the application', consent.text.includes(a.name), a.name)
    check('the consent screen lists the permissions asked for, with Allow and Deny', ['tasks:read', 'tasks:write', 'customers:read'].every((s) => consent.boxes.some((b) => b.scope === s)) && (await page.locator(cy('oauth-consent-allow')).isEnabled()) && (await page.locator(cy('oauth-consent-deny')).count()) === 1, consent.boxes.map((b) => `${b.scope}=${b.on}`).join(' '))
    check('nothing is ticked that was not asked for', consent.boxes.every((b) => ASKED_SCOPE.split(' ').includes(b.scope)))
    await page.locator(cy('oauth-consent-allow')).click()
    const back = await untilCallback(v)
    check('the browser comes back to the redirect URI with a code and the same state', !!back?.code && back.state === a.state, back ? Object.entries(back).filter(([, x]) => x).map(([k]) => k).join(',') : 'no redirect')
    check('the redirect names the issuer (RFC 9207)', back?.iss === ISSUER, back?.iss ?? 'none')
    if (!back?.code) throw new Error('no code to exchange')
    const { bought, claims } = await useToken(a.clientId, a, back)
    check('the code is exchanged for an access token', bought.status === 200 && !!bought.json?.access_token, bought.json?.error ?? bought.status)
    check('the token is for /api/mcp and for the team picked', [].concat(claims.aud ?? []).includes(RESOURCE) && claims.team_id === TEAM && claims.azp === a.clientId, `aud=${claims.aud} team=${claims.team_id}`)
    check('the token carries the scopes that were ticked', sameWords(claims.scope, expectedScope(ASKED_SCOPE, consent.boxes.filter((b) => b.on).map((b) => b.scope))), claims.scope)
    check('a refresh token comes with it (offline_access)', !!bought.json?.refresh_token)
    const list = await mcp(bought.json.access_token, rpc('tools/list'))
    check('tools/list answers 200 with tools', list.status === 200 && toolNames(list).length > 0, `${list.status} ${toolNames(list).length} tools`)
    const read = await mcp(bought.json.access_token, rpc('tools/call', { name: 'app_list_customers', arguments: {} }, 2))
    check('a read through /api/mcp answers 200 and is not an error (app_list_customers)', read.status === 200 && !!read.body.result && read.body.result.isError !== true, `${read.status} ${(read.body.result?.content?.[0]?.text ?? JSON.stringify(read.body)).slice(0, 100)}`)
    const bare = await mcp(null, rpc('tools/list', undefined, 3))
    check('the same request without the token is refused with a challenge', bare.status === 401 && /resource_metadata=/.test(bare.headers.get('www-authenticate') ?? ''), bare.status)
    hydration(v)
  })

  await journey('wrong password', 'wrong', async (v) => {
    const { page } = v
    const a = await begin(v, 'Browser check: wrong password')
    await loginForm(page)
    const refused = await submitLogin(v, `not-the-password-${crypto.randomBytes(3).toString('hex')}`)
    check('the server refuses the wrong password', refused === 401, `sign-in answered ${refused}`)
    const alert = await page.locator(cy('login-error-alert')).waitFor({ timeout: 30_000 }).then(() => true, () => false)
    check('a wrong password shows the error alert', alert, alert ? (await page.locator(cy('login-error-alert')).innerText()).replace(/\s+/g, ' ').slice(0, 120) : 'no alert')
    check('a wrong password leaves the browser on the login page with the signed request', onLoginWithRequest(page, a), new URL(page.url()).pathname)
    await submitLogin(v, PASSWORD)
    const offered = await teamPicker(v)
    check('the right password then continues the same authorization to the team picker', offered.includes(TEAM), offered.join(','))
    await chooseTeam(page, TEAM)
    await consentScreen(v)
    await page.locator(cy('oauth-consent-allow')).click()
    const back = await untilCallback(v)
    check('the authorization ends with a code and the same state', !!back?.code && back.state === a.state, back ? Object.entries(back).filter(([, x]) => x).map(([k]) => k).join(',') : 'no redirect')
    if (back?.code) {
      const { bought, claims } = await useToken(a.clientId, a, back)
      check('the code buys a token for the team picked', bought.status === 200 && claims.team_id === TEAM, bought.json?.error ?? `${bought.status} team=${claims.team_id}`)
    }
    hydration(v)
  })

  await journey('deny', 'deny', async (v) => {
    const { page } = v
    const a = await begin(v, 'Browser check: deny')
    await loginForm(page)
    await signInToConsent(v)
    await consentScreen(v)
    await page.locator(cy('oauth-consent-deny')).click()
    const back = await untilCallback(v)
    check('Deny returns to the redirect URI with error=access_denied and the same state', back?.error === 'access_denied' && back.state === a.state, back ? Object.entries(back).filter(([, x]) => x).map(([k]) => k).join(',') : 'no redirect')
    check('Deny returns no code', !!back && back.code === null)
    hydration(v)
  })

  await journey('unticked permission', 'unticked', async (v) => {
    const { page } = v
    const a = await begin(v, 'Browser check: unticked permission')
    await loginForm(page)
    await signInToConsent(v)
    const consent = await consentScreen(v)
    const unticked = 'customers:read'
    check(`the permission to untick is ticked to begin with (${unticked})`, consent.boxes.some((b) => b.scope === unticked && b.on))
    await page.locator(cy(`oauth-consent-${unticked.replace(':', '-')}`)).click()
    await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-checked') === 'false', cy(`oauth-consent-${unticked.replace(':', '-')}`))
    const ticked = (await consentScreen(v)).boxes.filter((b) => b.on).map((b) => b.scope)
    check('the box is unticked and the others stayed ticked', !ticked.includes(unticked) && ticked.includes('tasks:read'), ticked.join(' '))
    await page.locator(cy('oauth-consent-allow')).click()
    const back = await untilCallback(v)
    check('Allow comes back with a code', !!back?.code && back.state === a.state)
    if (!back?.code) throw new Error('no code to exchange')
    const { bought, claims } = await useToken(a.clientId, a, back)
    check('the token carries only what stayed ticked (and not the unticked permission)', bought.status === 200 && sameWords(claims.scope, expectedScope(ASKED_SCOPE, ticked)) && !String(claims.scope).split(' ').includes(unticked), claims.scope)
    const token = bought.json?.access_token
    const kept = await mcp(token, rpc('tools/call', { name: 'app_list_tasks', arguments: {} }))
    check('a read the token still allows works (app_list_tasks)', kept.status === 200 && kept.body.result?.isError !== true, `${kept.status}`)
    const dropped = await mcp(token, rpc('tools/call', { name: 'app_list_customers', arguments: {} }, 2))
    check('a read of what was unticked is refused before it runs (app_list_customers)', dropped.status === 403 && /insufficient_scope/.test(dropped.headers.get('www-authenticate') ?? ''), `${dropped.status}`)
    hydration(v)
  })

  await journey('quiet consent screen', 'quiet', async (v) => {
    const { page } = v
    const a = await begin(v, 'Browser check: quiet consent screen')
    await loginForm(page)
    await signInToConsent(v)
    await consentScreen(v)
    const before = countPublicClient(v.authResponses)
    const held = v.authResponses.length
    await sleep(HOLD_MS)
    const during = countPublicClient(v.authResponses) - before
    check('the consent screen stops asking for the client once it has it', during <= MAX_QUIET_REQUESTS, `${during} requests in ${HOLD_MS} ms (${before} before that)`)
    check('nothing was refused for too many requests while it waited', countTooMany(v.authResponses.slice(held)) === 0, `${countTooMany(v.authResponses.slice(held))} answers with 429`)
    check('the screen is still usable after the wait (Allow enabled)', await page.locator(cy('oauth-consent-allow')).isEnabled())
    hydration(v)
  })

  return checks
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(`mcp-oauth-browser: ${error.message}`)
    process.exitCode = 2
  })
}
