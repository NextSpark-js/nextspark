/**
 * Runs the registration steps of REGISTRATION_GATES_STEPS through core's real auth routes and Better Auth (no mocks),
 * and prints one `RESULT <json>` line per step. Only the providers' endpoints are stubbed: Google's and Apple's token
 * endpoints answer with an id token for the step's address, GitHub's and Discord's token and user API with the step's profile, and
 * a `send-code` step replaces the email provider with one that sends, answers { success: false } or throws.
 * Started by registration-gates.test.ts and social-providers.test.ts under tsx with this folder's tsconfig.
 */
import { generateKeyPairSync, sign } from 'node:crypto'
import { createServer } from 'node:net'
import { NextRequest } from 'next/server'

type Step =
  | { op: 'password'; email: string; inviteToken?: string; name?: string; firstName?: string }
  | { op: 'otp'; email: string }
  // Plants a code for <type>-otp-<email> as it would be stored (right: encrypted with the app's secret; plain: the digits, as
  // before codes were encrypted; other-secret: encrypted with a secret the app does not have), then posts `otp` to `path`
  | { op: 'otp-try'; email: string; path: string; type: 'sign-in' | 'email-verification' | 'forget-password'; stored: 'right' | 'plain' | 'other-secret'; otp: unknown }
  | { op: 'signin'; email: string; password: string }
  // POST /change-password with the session of a sign-in
  | { op: 'change-password'; email: string; password: string; newPassword: string }
  | { op: 'google'; email: string; emailVerified?: boolean; name?: string }
  // passwordless: the body has no password. The answer carries the emails sent (as for a password sign-up and a resend)
  | { op: 'invite'; email: string; token: string; passwordless?: boolean }
  // POST /send-verification-email
  | { op: 'resend'; email: string }
  // POST /change-email with the session of a sign-in; the emails are those the change sends
  | { op: 'change-email'; email: string; password: string; newEmail: string }
  // emails: the /user/emails answer (none: no address at all)
  | { op: 'github'; email: string; emailVerified?: boolean; name?: string | null; noEmail?: boolean; id?: number }
  // Apple posts its answer back (form_post) with the name on the first consent only
  | { op: 'apple'; email: string; emailVerified?: boolean; firstName?: string; lastName?: string }
  // A provider enabled only through the auth.providers map: no readiness check, no button, no mapping of its own
  | { op: 'discord'; email: string; emailVerified?: boolean; id?: string }
  // A native app's Sign in with Apple: /sign-in/social with an RS256 id token, the algorithm Apple signs with and the only one
  // Better Auth 1.7.27 accepts for it (Apple's keys are stubbed with the public half of a key made for this run)
  | { op: 'apple-id-token'; email: string; emailVerified: boolean }
  // POST /email-otp/send-verification-otp with an email provider that sends, fails or throws
  | { op: 'send-code'; email: string; type?: 'sign-in' | 'email-verification' | 'forget-password'; provider: 'ok' | 'fail' | 'throw' }
  // POST /sign-in/magic-link with a provider that sends, fails or throws, or (smtp) the real SMTP provider against a fake server; the link is kept per address
  | { op: 'magic-send'; email: string; provider: 'ok' | 'fail' | 'throw' | 'smtp'; callbackURL?: string }
  // Opens the address's kept link as a browser would; callbackURL rewrites it in the link
  | { op: 'magic-open'; email: string; callbackURL?: string; signupIntent?: string }
  | { op: 'wait'; email: string; ms: number }
  // MCP browser sign-in (#541): GET /oauth2/authorize for a client with no session; the login page URL it answers
  // carries the signed query. The next mcp-* step signs in as the login page does: with the authorization as the
  // place to come back to (lib/mcp/oauth/sign-in-continuation), then follows that with the session it got
  | { op: 'mcp-authorize'; email: string; clientId: string; redirectUri: string; scope: string }
  // Google sign-in started from that login page: the callback has to go on with the authorization
  | { op: 'mcp-google'; email: string }
  // A sign-in link asked for from that login page, then opened
  | { op: 'mcp-magic'; email: string }
  // A plain GET of a path under the auth route, for the discovery documents and the keys
  | { op: 'mcp-get'; path: string }

const CORE_SRC = new URL('../../../../src/', import.meta.url)
const authRoute = await import(new URL('routes/api/auth/[...all]/route.ts', CORE_SRC).href)
const inviteRoute = await import(new URL('routes/api/v1/auth/signup-with-invite/route.ts', CORE_SRC).href)
const { auth } = await import(new URL('lib/auth.ts', CORE_SRC).href)
const { EmailFactory } = await import(new URL('lib/email/factory.ts', CORE_SRC).href)
const { oauthAuthorizePath } = await import(new URL('lib/mcp/oauth/sign-in-continuation.ts', CORE_SRC).href)
const { encryptedOtpStorage } = await import(new URL('lib/auth/otp-storage.ts', CORE_SRC).href)

const ORIGIN = process.env.NEXT_PUBLIC_APP_URL!
const PASSWORD = 'correct-horse-battery-staple'

const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`${ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: JSON.stringify(body) })

async function outcome(res: Response) {
  const text = await res.text()
  let code: string | undefined
  try { code = JSON.parse(text)?.code ?? JSON.parse(text)?.error?.code } catch { /* not JSON */ }
  return { status: res.status, code, location: res.headers.get('location') ?? undefined }
}

// Google's token exchange: an unsigned id token for the address of the current step
let googleEmail = ''
let googleEmailVerified = true
let googleName = 'Google User'
let github: Extract<Step, { op: 'github' }> | null = null
let apple: Extract<Step, { op: 'apple' }> | null = null
// Apple signs its id tokens with RS256 and Better Auth accepts only that (the client secret of the web flow is the ES256 one)
const appleIdTokenKeys = generateKeyPairSync('rsa', { modulusLength: 2048 })
// What Apple's token endpoint received as client_secret
let appleClientSecret: string | undefined
const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
let discord: Extract<Step, { op: 'discord' }> | null = null
// The signed query of the MCP authorization in progress (mcp-authorize)
let mcpOAuthQuery = ''
/** Where a sign-in sent the browser (`signedInTo`), and where the authorization endpoint sends it next with the session. */
async function followAuthorization(signIn: Response) {
  const signedInTo = signIn.headers.get('location') ?? ''
  const cookie = signIn.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  const setsSession = signIn.headers.getSetCookie().some(c => c.includes('session_token'))
  if (!signedInTo.includes('/oauth2/authorize')) return { ...(await outcome(signIn)), signedInTo, setsSession }
  return { ...(await outcome(await callbackGet(new URL(signedInTo, ORIGIN).href, cookie))), signedInTo, setsSession }
}
const resendMessages: { to: string; subject: string }[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  // the verification email of a password sign-up
  if (url.startsWith('https://api.resend.com/')) {
    const { to, subject } = JSON.parse(String(init?.body)) as { to: string | string[]; subject: string }
    resendMessages.push({ to: [to].flat().join(), subject })
    return jsonResponse({ id: 'stub-email' })
  }
  if (url.startsWith('https://github.com/login/oauth/access_token')) {
    return jsonResponse({ access_token: 'stub-github-access', token_type: 'bearer', scope: 'read:user,user:email' })
  }
  if (url === 'https://api.github.com/user') {
    return jsonResponse({ id: github!.id ?? 4242, login: 'octo-user', name: github!.name === undefined ? 'Octo Cat User' : github!.name, email: null, avatar_url: 'https://avatars.example/octo' })
  }
  if (url === 'https://api.github.com/user/emails') {
    return jsonResponse(github!.noEmail ? [] : [{ email: github!.email, primary: true, verified: github!.emailVerified ?? true }])
  }
  if (url.startsWith('https://discord.com/api/oauth2/token')) {
    return jsonResponse({ access_token: 'stub-discord-access', token_type: 'Bearer', expires_in: 600, scope: 'identify email' })
  }
  if (url === 'https://discord.com/api/users/%40me') { // how Better Auth's fetch writes /users/@me
    return jsonResponse({ id: discord!.id ?? '80351110224678912', username: 'nelly', global_name: 'Nelly Bly', discriminator: '0', avatar: 'abc', email: discord!.email, verified: discord!.emailVerified ?? true })
  }
  if (url.startsWith('https://appleid.apple.com/auth/token')) {
    appleClientSecret = new URLSearchParams(String(init?.body ?? '')).get('client_secret') ?? undefined
    const now = Math.floor(Date.now() / 1000)
    const idToken = `${part({ alg: 'none', typ: 'JWT' })}.${part({ sub: `apple-${apple!.email}`, email: apple!.email, email_verified: apple!.emailVerified ?? true, is_private_email: apple!.email.endsWith('privaterelay.appleid.com'), iss: 'https://appleid.apple.com', aud: process.env.APPLE_CLIENT_ID, exp: now + 600, iat: now })}.`
    return jsonResponse({ access_token: 'stub-apple-access', id_token: idToken, token_type: 'Bearer', expires_in: 600 })
  }
  if (url === 'https://appleid.apple.com/auth/keys') {
    return jsonResponse({ keys: [{ ...appleIdTokenKeys.publicKey.export({ format: 'jwk' }), kid: 'stub-apple-kid', alg: 'RS256', use: 'sig' }] })
  }
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const idToken = `${part({ alg: 'none', typ: 'JWT' })}.${part({ sub: `google-${googleEmail}`, email: googleEmail, email_verified: googleEmailVerified, name: googleName, iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000) })}.`
    return new Response(JSON.stringify({ access_token: 'stub-access', id_token: idToken, token_type: 'Bearer', expires_in: 600, scope: 'openid email profile' }), { headers: { 'content-type': 'application/json' } })
  }
  return realFetch(input, init)
}) as typeof fetch

/** Starts the provider's sign-in and returns its state and the cookies the browser keeps. */
async function startSocial(provider: string) {
  // Next.js hands the routes URLs without the base path; the client's callbackURL carries it
  const start = await authRoute.POST(json('/api/auth/sign-in/social', { provider, callbackURL: `${process.env.__NEXT_ROUTER_BASEPATH ?? ''}/dashboard` }))
  const { url } = await start.json() as { url: string }
  return {
    authorizationUrl: url,
    state: new URL(url).searchParams.get('state')!,
    cookie: start.headers.getSetCookie().map(c => c.split(';')[0]).join('; '),
  }
}

const callbackGet = (url: string, cookie: string) =>
  authRoute.GET(new NextRequest(url, { headers: { cookie } }), { params: Promise.resolve({ all: ['callback', new URL(url).pathname.split('/').pop()!] }) })

// A minimal SMTP server, for the steps that go through the real provider: it keeps the text of each message
const smtpMessages: string[] = []
if (process.env.EMAIL_PROVIDER === 'smtp') {
  createServer((socket) => {
    let inData = false
    let data = ''
    let line = ''
    socket.write('220 fake\r\n')
    socket.on('error', () => {})
    socket.on('data', (chunk) => {
      if (inData) {
        data += chunk.toString()
        if (data.endsWith('\r\n.\r\n')) {
          inData = false
          smtpMessages.push(data)
          data = ''
          socket.write('250 ok\r\n')
        }
        return
      }
      line += chunk.toString()
      if (!line.endsWith('\r\n')) return
      const command = line.slice(0, 4).toUpperCase()
      line = ''
      if (command === 'DATA') {
        inData = true
        socket.write('354 go\r\n')
      } else if (command === 'QUIT') {
        socket.end('221 bye\r\n')
      } else {
        socket.write('250 ok\r\n')
      }
    })
  }).listen(Number(process.env.SMTP_PORT), '127.0.0.1')
}

/** The link in an HTML body. */
const hrefIn = (html: string) => /href="([^"]+)"/.exec(html)?.[1]

/**
 * The link of a message off the wire. Only a part sent as quoted-printable is decoded: in any other text `=XX` is
 * just text, and the link's own `token=` would turn into a character when the token starts with two of A-F.
 */
const smtpHrefIn = (message: string) => {
  for (const part of message.split(/\r\n--[^\r\n]+\r\n/)) {
    const [head, ...rest] = part.split('\r\n\r\n')
    let body = rest.join('\r\n\r\n')
    if (/content-transfer-encoding:\s*quoted-printable/i.test(head)) {
      body = body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    }
    const href = hrefIn(body)
    if (href) return href
  }
}

/** The outcome of a request and the emails it sent; the verification email goes out after the response. */
async function outcomeWithEmails(request: () => Promise<Response>) {
  const before = resendMessages.length
  const result = await outcome(await request())
  await new Promise(resolve => setTimeout(resolve, 300))
  return { ...result, emails: resendMessages.slice(before) }
}

const magicLinks = new Map<string, string>()

async function run(step: Step) {
  switch (step.op) {
    case 'password': {
      const query = step.inviteToken ? `?inviteToken=${step.inviteToken}` : ''
      const headers: Record<string, string> = step.inviteToken ? { 'x-invite-token': step.inviteToken } : {}
      return outcomeWithEmails(() => authRoute.POST(json(`/api/auth/sign-up/email${query}`, { email: step.email, password: PASSWORD, name: step.name ?? 'Password User', ...(step.firstName ? { firstName: step.firstName } : {}) }, headers)))
    }
    case 'signin':
      return outcome(await authRoute.POST(json('/api/auth/sign-in/email', { email: step.email, password: step.password })))
    case 'otp-try': {
      const { internalAdapter } = await auth.$context
      const secret = step.stored === 'other-secret' ? `${process.env.BETTER_AUTH_SECRET}-rotated` : process.env.BETTER_AUTH_SECRET!
      const value = step.stored === 'plain' ? '123456' : await encryptedOtpStorage(async () => secret).encrypt('123456')
      await internalAdapter.createVerificationValue({ identifier: `${step.type}-otp-${step.email}`, value: `${value}:0`, expiresAt: new Date(Date.now() + 300_000) })
      const body = { email: step.email, otp: step.otp, type: step.type, ...(step.path.endsWith('reset-password') ? { password: 'Another-Passw0rd!' } : {}) }
      return outcome(await authRoute.POST(json(step.path, body)))
    }
    case 'change-password': {
      const signedIn = await authRoute.POST(json('/api/auth/sign-in/email', { email: step.email, password: step.password }))
      const cookie = signedIn.headers.getSetCookie().map((c: string) => c.split(';')[0]).join('; ')
      return outcome(await authRoute.POST(json('/api/auth/change-password', { currentPassword: step.password, newPassword: step.newPassword }, { cookie })))
    }
    case 'otp': {
      // the stored sign-in code, as send-verification-otp writes it: encrypted with the server secret (lib/auth/otp-storage)
      const { internalAdapter } = await auth.$context
      const storedCode = await encryptedOtpStorage(async () => process.env.BETTER_AUTH_SECRET!).encrypt('123456')
      await internalAdapter.createVerificationValue({ identifier: `sign-in-otp-${step.email}`, value: `${storedCode}:0`, expiresAt: new Date(Date.now() + 300_000) })
      return outcome(await authRoute.POST(json('/api/auth/sign-in/email-otp', { email: step.email, otp: '123456' })))
    }
    case 'google': {
      googleEmail = step.email
      googleEmailVerified = step.emailVerified ?? true
      googleName = step.name ?? 'Google User'
      const start = await authRoute.POST(json('/api/auth/sign-in/social', { provider: 'google', callbackURL: '/dashboard' }))
      const { url } = await start.json() as { url: string }
      const state = new URL(url).searchParams.get('state')!
      const cookie = start.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
      const callback = new NextRequest(`${ORIGIN}/api/auth/callback/google?code=stub-code&state=${encodeURIComponent(state)}`, { headers: { cookie } })
      return outcome(await authRoute.GET(callback, { params: Promise.resolve({ all: ['callback', 'google'] }) }))
    }
    case 'github': {
      github = step
      const { state, cookie, authorizationUrl } = await startSocial('github')
      const result = await outcome(await callbackGet(`${ORIGIN}/api/auth/callback/github?code=stub-code&state=${encodeURIComponent(state)}`, cookie))
      return { ...result, redirectUri: new URL(authorizationUrl).searchParams.get('redirect_uri') }
    }
    case 'discord': {
      discord = step
      const { state, cookie } = await startSocial('discord')
      return outcome(await callbackGet(`${ORIGIN}/api/auth/callback/discord?code=stub-code&state=${encodeURIComponent(state)}`, cookie))
    }
    case 'apple': {
      apple = step
      appleClientSecret = undefined
      const { state, cookie, authorizationUrl } = await startSocial('apple')
      const responseMode = new URL(authorizationUrl).searchParams.get('response_mode')
      // Apple's form_post: a cross-site POST, so the browser sends none of the lax cookies
      const form = new URLSearchParams({ code: 'stub-code', state })
      if (step.firstName) form.set('user', JSON.stringify({ name: { firstName: step.firstName, lastName: step.lastName ?? '' }, email: step.email }))
      const posted = await authRoute.POST(new NextRequest(`${ORIGIN}/api/auth/callback/apple`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://appleid.apple.com' },
        body: form.toString(),
      }))
      const redirect = posted.headers.get('location') ?? ''
      // then the top-level GET it redirects to, which carries them
      const result = await outcome(await callbackGet(redirect, cookie))
      return { ...result, responseMode, postStatus: posted.status, postLocation: redirect, appleClientSecret }
    }
    case 'apple-id-token': {
      const now = Math.floor(Date.now() / 1000)
      const input = `${part({ alg: 'RS256', kid: 'stub-apple-kid', typ: 'JWT' })}.${part({ iss: 'https://appleid.apple.com', aud: process.env.APPLE_CLIENT_ID, sub: `apple-native-${step.email}`, email: step.email, email_verified: step.emailVerified, iat: now, exp: now + 600 })}`
      const signature = sign('sha256', Buffer.from(input), appleIdTokenKeys.privateKey).toString('base64url')
      const res = await authRoute.POST(json('/api/auth/sign-in/social', { provider: 'apple', idToken: { token: `${input}.${signature}` } }))
      const text = await res.clone().text()
      return { ...(await outcome(res)), body: text.slice(0, 300), setsSession: res.headers.getSetCookie().some(c => c.includes('session_token')) }
    }
    case 'send-code': {
      let sends = 0
      const provider = step.provider
      EmailFactory.create = () => ({
        send: async () => {
          sends++
          if (provider === 'throw') throw new Error('stub provider detail: connection reset')
          return provider === 'ok' ? { id: 'stub', success: true } : { id: '', success: false, error: 'stub provider detail: domain not verified' }
        },
        verify: async () => true,
      })
      const res = await authRoute.POST(json('/api/auth/email-otp/send-verification-otp', { email: step.email, type: step.type ?? 'sign-in' }))
      const body = await res.clone().text()
      // a send handed to the background (a verification or reset code) settles after the response
      await new Promise(resolve => setTimeout(resolve, 200))
      return { ...(await outcome(res)), body, sends }
    }
    case 'magic-send': {
      let sends = 0
      const { provider, email } = step
      if (provider !== 'smtp') {
        EmailFactory.create = () => ({
          send: async (message: { html: string }) => {
            sends++
            if (provider === 'throw') throw new Error('stub provider detail: connection reset')
            if (provider === 'fail') return { id: '', success: false, error: 'stub provider detail: domain not verified' }
            magicLinks.set(email, hrefIn(message.html)!)
            return { id: 'stub', success: true }
          },
          verify: async () => true,
        })
      }
      const before = smtpMessages.length
      const res = await authRoute.POST(json('/api/auth/sign-in/magic-link', { email, callbackURL: step.callbackURL ?? '/dashboard', errorCallbackURL: '/auth-error' }))
      const body = await res.clone().text()
      if (provider === 'smtp' && smtpMessages.length > before) {
        sends = smtpMessages.length - before
        magicLinks.set(email, smtpHrefIn(smtpMessages.at(-1)!)!)
      }
      return { ...(await outcome(res)), body, sends, link: magicLinks.get(email) }
    }
    case 'magic-open': {
      const link = new URL(magicLinks.get(step.email)!)
      if (step.callbackURL) link.searchParams.set('callbackURL', step.callbackURL)
      const res = await callbackGet(link.href, step.signupIntent ? `signup-intent=${step.signupIntent}` : '')
      return { ...(await outcome(res)), setsSession: res.headers.getSetCookie().some(c => c.includes('session_token')) }
    }
    case 'mcp-authorize': {
      const query = new URLSearchParams({ response_type: 'code', client_id: step.clientId, redirect_uri: step.redirectUri, scope: step.scope, state: 'mcp-state', code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256' })
      const res = await callbackGet(`${ORIGIN}/api/auth/oauth2/authorize?${query}`, '')
      const result = await outcome(res)
      mcpOAuthQuery = result.location ? new URL(result.location, ORIGIN).search.slice(1) : ''
      return result
    }
    case 'mcp-get': {
      const res: Response = await authRoute.GET(new NextRequest(`${ORIGIN}${step.path}`), { params: Promise.resolve({ all: step.path.split('/').slice(3) }) })
      const body = (await res.clone().text()).slice(0, 400)
      return { ...(await outcome(res)), body }
    }
    case 'mcp-google': {
      googleEmail = step.email
      googleEmailVerified = true
      googleName = 'Mcp Google'
      const start = await authRoute.POST(json('/api/auth/sign-in/social', { provider: 'google', callbackURL: oauthAuthorizePath(mcpOAuthQuery) }))
      const { url } = await start.json() as { url: string }
      const state = new URL(url).searchParams.get('state')!
      const cookie = start.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
      const res = await authRoute.GET(new NextRequest(`${ORIGIN}/api/auth/callback/google?code=stub-code&state=${encodeURIComponent(state)}`, { headers: { cookie } }), { params: Promise.resolve({ all: ['callback', 'google'] }) })
      return followAuthorization(res)
    }
    case 'mcp-magic': {
      const email = step.email
      EmailFactory.create = () => ({
        send: async (message: { html: string }) => {
          magicLinks.set(email, hrefIn(message.html)!)
          return { id: 'stub', success: true }
        },
        verify: async () => true,
      })
      const sent = await authRoute.POST(json('/api/auth/sign-in/magic-link', { email, callbackURL: oauthAuthorizePath(mcpOAuthQuery), errorCallbackURL: '/auth-error' }))
      await new Promise(resolve => setTimeout(resolve, 300))
      const link = magicLinks.get(email)
      if (!link) return { status: sent.status, body: (await sent.text()).slice(0, 200) }
      return followAuthorization(await callbackGet(link, ''))
    }
    case 'wait':
      await new Promise(resolve => setTimeout(resolve, step.ms))
      return { status: 0 }
    case 'invite':
      return outcomeWithEmails(() => inviteRoute.POST(json('/api/v1/auth/signup-with-invite', { email: step.email, ...(step.passwordless ? {} : { password: PASSWORD }), firstName: 'Invited', inviteToken: step.token })))
    case 'change-email': {
      const signedIn = await authRoute.POST(json('/api/auth/sign-in/email', { email: step.email, password: step.password }))
      const cookie = signedIn.headers.getSetCookie().map((c: string) => c.split(';')[0]).join('; ')
      return outcomeWithEmails(() => authRoute.POST(json('/api/auth/change-email', { newEmail: step.newEmail }, { cookie })))
    }
    case 'resend':
      return outcomeWithEmails(() => authRoute.POST(json('/api/auth/send-verification-email', { email: step.email })))
  }
}

for (const step of JSON.parse(process.env.REGISTRATION_GATES_STEPS!) as Step[]) {
  console.log(`RESULT ${JSON.stringify({ ...step, ...(await run(step)) })}`)
}
process.exit(0)
