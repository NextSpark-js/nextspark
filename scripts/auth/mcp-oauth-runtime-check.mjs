#!/usr/bin/env node
/**
 * MCP browser sign-in (OAuth 2.1) of a built NextSpark starter, one connection end to end over HTTP.
 *
 * Core's suites test the parts of the feature, each behind a stand-in for its neighbour: Jest maps `better-auth` to a
 * mock, the Node tests call the auth route without a server, and none of them hands a token Better Auth issued to
 * `/api/mcp`. This starts the built project (`next start`, production mode) with a local stand-in for the Resend API
 * and does what a client and its user do:
 *
 *   discovery      the resource and the issuer metadata documents answer 200 and name each other, S256 and the endpoints
 *   challenge      /api/mcp with no credential answers 401 and points at the resource metadata
 *   sign-in        a new user signs in by email OTP and has one team to connect
 *   client         the signed-in user registers a public client with a loopback redirect
 *   authorize      a signed-out request is sent to the login page; with the session it is sent to the consent screen
 *   consent        accepting with one permission unticked returns to the redirect URI with code, state and iss
 *   token          the code and its PKCE verifier buy a JWT for /api/mcp, the user's team and the permissions left ticked
 *   audience       the REST API refuses that token
 *   tools          initialize and tools/list answer with the token
 *   read           a list tool within the granted permissions runs
 *   write          a create tool within them writes a row the session then reads through the REST API
 *   scope-refused  the tool of the unticked permission answers 403 insufficient_scope, naming the scope
 *   refresh        the refresh token buys a new access token for the same team and is replaced
 *   connections    the settings API lists the connection with its team and permissions
 *   disconnect     ending the connection refuses its access token and its refresh token at once
 *
 *   node scripts/auth/mcp-oauth-runtime-check.mjs --app <built project dir> [--port 3990]
 *        [--rls-database-url <url of a role row-level security applies to>] [--request-timeout 30000]
 *
 * The project needs `features: { mcpOAuth: true }` in nextspark.config.ts, a migrated database (DATABASE_URL in its
 * .env or in the environment) and a production build made with NEXTSPARK_AUTH_RUNTIME_ONLY=email,google and with
 * NEXT_PUBLIC_APP_URL=http://localhost:<port>: the MCP resource is that URL, fixed when the project is built.
 *
 * The production gate of the feature has two halves. There is no Redis here, so `no-shared-rate-limit` is always
 * accepted by name. With --rls-database-url the server connects as that role (`nextspark_app` after the cutover) and
 * keeps the project's own DATABASE_URL for system work (DATABASE_SERVICE_URL), so every request of the run goes
 * through row-level security and the database half of the gate has nothing to accept. Without it the server connects
 * as the owner, `rls-not-enforced` is accepted too, and the run says so.
 *
 * A request that fails or gets no answer within --request-timeout (ms) fails the step it belongs to.
 * Exit 0 all steps passed, 1 a step failed (the message names it), 2 usage or environment error.
 */
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { startFakeResend, waitFor, waitForMail } from '../accessibility/axe-scan.mjs'
import { StepError, cookieHeader, otpFromMail, updateJar } from './auth-runtime-check.mjs'

/** A loopback redirect URI nothing listens on: the code is read from the Location the server answers with. */
const REDIRECT = 'http://127.0.0.1:53999/callback'

/** A PKCE pair (RFC 7636, S256). */
export function pkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url')
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }
}

/** The claims of a JWT, not verified (the server that issued it is the one under test); `{}` when it is not a JWT. */
export function claimsOf(jwt) {
  try {
    return JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString())
  } catch {
    return {}
  }
}

/** The parameters of a `WWW-Authenticate: Bearer` challenge, by name. */
export function challengeOf(header) {
  const params = {}
  for (const [, name, quoted, bare] of String(header ?? '').matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)) params[name] = quoted ?? bare
  return params
}

/** The value of `name` in the text of a .env file, without its quotes (the last assignment wins); undefined when unset. */
export function dotenvValue(text, name) {
  let value
  for (const line of String(text).split('\n')) {
    const match = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*?)\\s*$`).exec(line)
    if (match) value = match[1].replace(/^(["'])(.*)\1$/, '$2')
  }
  return value
}

/** `text` as a failure message may show it: no token, authorization code or secret. */
export function redact(text) {
  return String(text)
    .replace(/("(?:access_token|refresh_token|id_token|token|code|client_secret)"\s*:\s*")[^"]*"/g, '$1[redacted]"')
    .replace(/\b(code|token)=[^&"\s]+/g, '$1=[redacted]')
}

/** The two words of a scope string as sets are equal. */
export function sameScopes(a, b) {
  const list = (s) => [...new Set(String(s ?? '').split(/\s+/).filter(Boolean))].sort().join(' ')
  return list(a) === list(b)
}

async function main() {
  const { values } = parseArgs({
    options: {
      app: { type: 'string' },
      port: { type: 'string', default: '3990' },
      'rls-database-url': { type: 'string' },
      'request-timeout': { type: 'string', default: '30000' },
    },
  })
  if (!values.app) {
    console.error('usage: mcp-oauth-runtime-check.mjs --app <built project dir> [--port 3990] [--rls-database-url <url>] [--request-timeout 30000]')
    process.exit(2)
  }
  const port = Number(values.port)
  const resendPort = port + 1
  const requestTimeout = Number(values['request-timeout'])
  const origin = `http://localhost:${port}`
  const api = `http://127.0.0.1:${port}`
  const resource = `${origin}/api/mcp`
  const issuer = `${origin}/api/auth`
  const email = 'mcp-oauth-runtime@example.com'
  const rlsUrl = values['rls-database-url']

  let resend, serverProc
  let serverLog = ''
  try {
    resend = await startFakeResend(resendPort)
    const app = path.resolve(values.app)
    const nextBin = path.join(app, 'node_modules/next/dist/bin/next')
    if (!existsSync(nextBin)) throw new Error(`${nextBin} not found: --app must be an installed, built project`)
    // The rate limiter stays on, and the runtime switch of the feature is the project's default: both are dropped
    const { DISABLE_RATE_LIMITING: _off, MCP_OAUTH_ENABLED: _switch, ...env } = process.env
    const database = {}
    if (rlsUrl) {
      const envFile = path.join(app, '.env')
      const ownerUrl = env.DATABASE_URL ?? (existsSync(envFile) ? dotenvValue(readFileSync(envFile, 'utf8'), 'DATABASE_URL') : undefined)
      if (!ownerUrl) throw new Error('--rls-database-url needs the project\'s own DATABASE_URL (in its .env or in the environment) for system work')
      Object.assign(database, { DATABASE_URL: rlsUrl, DATABASE_SERVICE_URL: ownerUrl })
    } else {
      console.log('mcp-oauth-runtime: no --rls-database-url: the server connects as the owner and accepts rls-not-enforced, so row-level security is not exercised')
    }
    serverProc = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(port)], {
      cwd: app,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...env,
        ...database,
        NODE_ENV: 'production',
        BETTER_AUTH_URL: origin,
        NEXT_PUBLIC_APP_URL: origin,
        NEXTSPARK_AUTH_RUNTIME_ONLY: 'email,google',
        RESEND_API_KEY: 're_mcpoauthruntimemcpoauthruntimemcp',
        EMAIL_FROM: 'noreply@example.com',
        RESEND_BASE_URL: `http://127.0.0.1:${resendPort}`,
        MCP_ENABLED: 'true',
        MCP_OAUTH_ACCEPT_RISKS: rlsUrl ? 'no-shared-rate-limit' : 'no-shared-rate-limit,rls-not-enforced',
      },
    })
    serverProc.stdout.on('data', (c) => (serverLog += c))
    serverProc.stderr.on('data', (c) => (serverLog += c))
    if (!(await waitFor(`${api}/login`, 120_000))) throw new Error('the project did not start')

    // The step running now: a request that fails or hangs is that step's failure (exit 1), not an environment error
    let step = 'discovery'
    const call = async (method, route, { body, form, jar, bearer, headers = {} } = {}) => {
      // `route` may be a Location of the app, absolute on the public origin: the request still goes to the loopback address
      const target = new URL(route, origin)
      let res, text
      try {
        res = await fetch(api + target.pathname + target.search, {
          method,
          redirect: 'manual',
          headers: {
            ...(jar ? { origin } : {}),
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
            ...(jar?.size ? { cookie: cookieHeader(jar) } : {}),
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
            ...headers,
          },
          body: body ? JSON.stringify(body) : form ? new URLSearchParams(form).toString() : undefined,
          signal: AbortSignal.timeout(requestTimeout),
        })
        text = await res.text()
      } catch (e) {
        throw new StepError(step, `${method} ${target.pathname} got no answer within ${requestTimeout} ms: ${e.cause?.code ?? e.message} (did the server crash or hang?)`)
      }
      if (jar) updateJar(jar, res.headers.getSetCookie())
      let json = null
      try { json = JSON.parse(text) } catch { /* not JSON */ }
      return { status: res.status, json, text, location: res.headers.get('location') ?? json?.url ?? null, challenge: challengeOf(res.headers.get('www-authenticate')) }
    }
    // The user's browser: the session cookies and the Origin header. Everything else is the client, with neither.
    const jar = new Map()
    const browser = (method, route, options = {}) => call(method, route, { ...options, jar })
    const mcp = (token, message) => call('POST', '/api/mcp', { body: message, bearer: token, headers: { accept: 'application/json, text/event-stream' } })
    const rpc = (method, params = {}) => ({ jsonrpc: '2.0', id: 1, method, params })
    const tool = (token, name, args = {}) => mcp(token, rpc('tools/call', { name, arguments: args }))
    const token = (form) => call('POST', '/api/auth/oauth2/token', { form: { ...form, resource } })
    const seen = (r) => `${r.status} ${redact(r.text).slice(0, 240)}`
    const expect = (ok, what) => { if (!ok) throw new StepError(step, what) }
    const ran = []
    const done = (note = '') => { ran.push(step); console.log(`mcp-oauth-runtime: ok   ${step}${note ? ` (${note})` : ''}`) }

    const prm = await call('GET', '/.well-known/oauth-protected-resource/api/mcp')
    // A client refuses a resource that is not the URL it connected to, so the run does too
    expect(
      prm.status !== 200 || !prm.json?.resource || prm.json.resource === resource,
      `the resource metadata names ${prm.json?.resource}, not ${resource}: NEXT_PUBLIC_APP_URL is fixed when the project is built, so build it with NEXT_PUBLIC_APP_URL=${origin} or pass the --port of the URL it was built with`
    )
    expect(prm.status === 200 && prm.json?.resource === resource && prm.json?.authorization_servers?.[0] === issuer, `the resource metadata answered ${seen(prm)}, expected 200 naming ${resource} and ${issuer}`)
    const supported = prm.json.scopes_supported ?? []
    expect(['tasks:read', 'tasks:write'].every((s) => supported.includes(s)), `the resource publishes the scopes ${JSON.stringify(supported)}, expected tasks:read and tasks:write among them`)
    // The permission the user unticks: reading another entity than tasks
    const unticked = supported.find((s) => s.endsWith(':read') && s !== 'tasks:read')
    expect(unticked, `the resource publishes the scopes ${JSON.stringify(supported)}, expected the read scope of a second entity to untick`)
    const asm = await call('GET', '/.well-known/oauth-authorization-server/api/auth')
    expect(
      asm.status === 200 && asm.json?.issuer === issuer && asm.json?.authorization_endpoint === `${issuer}/oauth2/authorize` && asm.json?.token_endpoint === `${issuer}/oauth2/token` && JSON.stringify(asm.json?.code_challenge_methods_supported) === '["S256"]',
      `the issuer metadata answered ${seen(asm)}, expected 200 naming ${issuer}, its authorize and token endpoints and S256 alone`
    )
    done(`${supported.length} scopes`)

    step = 'challenge'
    const bare = await mcp(null, rpc('tools/list'))
    expect(bare.status === 401 && bare.challenge.resource_metadata === `${origin}/.well-known/oauth-protected-resource/api/mcp`, `/api/mcp with no credential answered ${seen(bare)} with the challenge ${JSON.stringify(bare.challenge)}, expected 401 pointing at the resource metadata`)
    done()

    step = 'sign-in'
    const before = resend.mails.length
    const send = await browser('POST', '/api/auth/email-otp/send-verification-otp', { body: { email, type: 'sign-in' } })
    expect(send.status === 200, `the code send answered ${seen(send)}, expected 200`)
    const otp = otpFromMail(await waitForMail(resend.mails, email, { from: before }))
    expect(otp, 'no mail with a six-digit code in its subject reached the stand-in Resend within 15 s')
    const signIn = await browser('POST', '/api/auth/sign-in/email-otp', { body: { email, otp } })
    expect(signIn.status === 200 && [...jar.keys()].some((n) => n.endsWith('better-auth.session_token')), `sign-in with the code answered ${seen(signIn)}, expected 200 and a session cookie`)
    const teams = await browser('GET', '/api/internal/oauth-team')
    expect(teams.status === 200 && teams.json?.data?.length === 1, `the teams the user can connect answered ${seen(teams)}, expected the one team of a new user`)
    const team = teams.json.data[0].id
    done()

    step = 'client'
    const asked = `offline_access tasks:read tasks:write ${unticked}`
    const granted = 'offline_access tasks:read tasks:write'
    const registered = await browser('POST', '/api/auth/oauth2/create-client', {
      body: { client_name: 'MCP OAuth runtime check', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', application_type: 'native', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: asked },
    })
    const clientId = registered.json?.client_id
    expect(clientId, `registering the client answered ${seen(registered)}, expected a client_id`)
    done()

    step = 'authorize'
    const { verifier, challenge } = pkcePair()
    const authorize = `/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 'runtime-check', resource, scope: asked, code_challenge: challenge, code_challenge_method: 'S256' })}`
    const signedOut = await call('GET', authorize)
    expect(signedOut.location?.startsWith('/login?') && signedOut.location.includes('sig='), `the authorization request with no session answered ${signedOut.status} to ${redact(signedOut.location)}, expected the login page with the signed request`)
    const start = await browser('GET', authorize)
    expect(start.location?.includes('/oauth/consent?'), `the authorization request with the session answered ${start.status} to ${redact(start.location)}, expected the consent screen (a user with one team is not asked for it)`)
    done()

    step = 'consent'
    const consent = await browser('POST', '/api/auth/oauth2/consent', { body: { accept: true, scope: granted, oauth_query: new URL(start.location, origin).search.slice(1) } })
    const back = consent.location?.startsWith(REDIRECT) ? new URL(consent.location) : null
    const code = back?.searchParams.get('code')
    expect(code && back.searchParams.get('state') === 'runtime-check' && back.searchParams.get('iss') === issuer, `accepting the consent answered ${consent.status} to ${redact(consent.location)}, expected the redirect URI with code, state and iss`)
    done()

    step = 'token'
    const issued = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier })
    const claims = claimsOf(issued.json?.access_token)
    expect(issued.status === 200 && issued.json?.refresh_token, `the token endpoint answered ${seen(issued)}, expected 200 with an access token and a refresh token`)
    expect(
      claims.iss === issuer && [].concat(claims.aud).includes(resource) && claims.team_id === team && claims.azp === clientId && claims.exp - claims.iat === 600 && sameScopes(claims.scope, granted),
      `the access token carries ${JSON.stringify({ iss: claims.iss, aud: claims.aud, team_id: claims.team_id, azp: claims.azp, scope: claims.scope, life: claims.exp - claims.iat })}, expected iss ${issuer}, aud ${resource}, team ${team}, the client, 600 s and the scopes "${granted}"`
    )
    let access = issued.json.access_token
    done(`scope "${claims.scope}"`)

    step = 'audience'
    const rest = await call('GET', '/api/v1/tasks', { bearer: access, headers: { 'x-team-id': team } })
    expect(rest.status === 401, `the REST API answered ${seen(rest)} to the MCP access token, expected 401`)
    done()

    step = 'tools'
    const init = await mcp(access, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-oauth-runtime-check', version: '0' } }))
    expect(init.status === 200 && init.json?.result?.serverInfo, `initialize answered ${seen(init)}, expected 200 with the server's info`)
    const listed = await mcp(access, rpc('tools/list'))
    const names = (listed.json?.result?.tools ?? []).map((t) => t.name)
    const named = (ending) => names.find((n) => n.endsWith(ending))
    const [listTasks, createTask, untickedTool] = [named('_list_tasks'), named('_create_task'), named(`_list_${unticked.split(':')[0].replaceAll('-', '_')}`)]
    expect(listed.status === 200 && listTasks && createTask && untickedTool, `tools/list answered ${listed.status} with ${JSON.stringify(names)}, expected the list and create tools of tasks and the list tool of ${unticked.split(':')[0]}`)
    done(`${names.length} tools`)

    step = 'read'
    const read = await tool(access, listTasks)
    expect(read.status === 200 && read.json?.result && read.json.result.isError !== true, `${listTasks} answered ${seen(read)}, expected a result`)
    done()

    step = 'write'
    const title = `MCP OAuth runtime check ${crypto.randomBytes(4).toString('hex')}`
    const written = await tool(access, createTask, { title })
    expect(written.status === 200 && written.json?.result && written.json.result.isError !== true, `${createTask} answered ${seen(written)}, expected a result`)
    const rows = await browser('GET', '/api/v1/tasks', { headers: { 'x-team-id': team } })
    expect(rows.status === 200 && rows.json?.data?.some((t) => t.title === title), `the REST API answered ${seen(rows)} to the session, expected the task the tool created`)
    done()

    step = 'scope-refused'
    const refused = await tool(access, untickedTool)
    expect(
      refused.status === 403 && refused.challenge.error === 'insufficient_scope' && refused.challenge.scope?.split(' ').includes(unticked),
      `${untickedTool} answered ${seen(refused)} with the challenge ${JSON.stringify(refused.challenge)}, expected 403 insufficient_scope naming ${unticked}`
    )
    done(unticked)

    step = 'refresh'
    const renewed = await token({ grant_type: 'refresh_token', refresh_token: issued.json.refresh_token, client_id: clientId })
    const renewedClaims = claimsOf(renewed.json?.access_token)
    expect(renewed.status === 200 && renewed.json?.refresh_token && renewed.json.refresh_token !== issued.json.refresh_token, `the refresh answered ${seen(renewed)}, expected 200 with another refresh token`)
    expect(renewedClaims.team_id === team && sameScopes(renewedClaims.scope, granted), `the renewed token carries team ${renewedClaims.team_id} and "${renewedClaims.scope}", expected ${team} and "${granted}"`)
    access = renewed.json.access_token
    const afterRefresh = await mcp(access, rpc('tools/list'))
    expect(afterRefresh.status === 200, `tools/list with the renewed token answered ${seen(afterRefresh)}, expected 200`)
    done()

    step = 'connections'
    const connections = await browser('GET', '/api/internal/oauth-connections')
    const connection = (connections.json?.data ?? []).find((c) => c.clientId === clientId && c.teamId === team)
    expect(connections.status === 200 && connection && sameScopes(connection.scopes?.join(' '), 'tasks:read tasks:write'), `the connections API answered ${seen(connections)}, expected this client's connection to ${team} with tasks:read and tasks:write`)
    done()

    step = 'disconnect'
    const ended = await browser('DELETE', '/api/internal/oauth-connections', { body: { clientId, teamId: team } })
    expect(ended.status === 200, `ending the connection answered ${seen(ended)}, expected 200`)
    const afterEnd = await mcp(access, rpc('tools/list'))
    expect(afterEnd.status === 401, `tools/list with the token of the ended connection answered ${seen(afterEnd)}, expected 401`)
    const deadRefresh = await token({ grant_type: 'refresh_token', refresh_token: renewed.json.refresh_token, client_id: clientId })
    expect(deadRefresh.status >= 400, `the refresh token of the ended connection answered ${seen(deadRefresh)}, expected a refusal`)
    done()

    console.log(`mcp-oauth-runtime: ${ran.length} step(s) passed${rlsUrl ? ', with row-level security applied to the app connection' : ''}`)
  } catch (error) {
    const isStep = error instanceof StepError
    console.error(`mcp-oauth-runtime: ${error.message}${serverLog ? `\n--- server log ---\n${serverLog.slice(-3000)}` : ''}`)
    process.exitCode = isStep ? 1 : 2
  } finally {
    serverProc?.kill()
    resend?.server.close()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(`mcp-oauth-runtime: ${error.message}`)
    process.exitCode = 2
  })
}
