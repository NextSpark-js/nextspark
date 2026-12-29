/**
 * NextSpark request proxy (Next.js 16+), the public `@nextsparkjs/core/proxy` entry
 *
 * A project's `src/proxy.ts` re-exports `proxy` from here (or builds its own with
 * `createProxy`) and keeps the `config` matcher literal, which Next.js reads from
 * that file's own source. The behaviour lives here, so it is updated with core.
 *
 * Key responsibilities:
 * 1. Project request hook support (`config/hooks/proxy.ts`) without bypassing core access checks
 * 2. Redirecting historical 3-level docs URLs to their current route
 * 3. Documentation access control
 * 4. Protected route authentication, and the roles /admin, /superadmin and /devtools need
 * 5. User header injection for downstream use (x-user-id, x-pathname, x-active-team-id)
 *
 * Core's server checks (EntityPermissionLayout, the dashboard layout, the
 * /superadmin and /devtools access checks) read the verified session
 * themselves and use only x-pathname from here, as a routing hint; the
 * identity headers are still stripped and re-set for project code.
 *
 * It is src/proxy/index.ts, not src/proxy.ts: Next.js takes a src/proxy.ts or
 * src/instrumentation.ts beside an app it builds as that app's own, and the
 * conformance fixtures under tests/ are such apps.
 *
 * @module core/proxy
 */
import { NextRequest, NextResponse } from 'next/server'
import { APP_CONFIG_MERGED } from '../lib/config'
import { isClosedAccount } from '../lib/auth/closed-account'
import { accessDeniedPath } from '../lib/auth/home-route'
import {
  hasProjectMiddleware,
  executeProjectMiddleware,
  getProjectAppConfig
} from '../lib/middleware'
import { ACTIVE_TEAM_COOKIE, activeTeamIdForSession } from '../lib/teams/active-team-cookie'
import { SESSION_HINT_COOKIE, SESSION_HINT_MAX_AGE, hasSessionCookie } from '../lib/auth/session-hint'
import { isDocsPublic, legacyDocsAccessMessage } from '../lib/docs/access'
import { isMcpOAuthEnabled } from '../lib/mcp/oauth/config'
import { DOCS_REGISTRY } from '@nextsparkjs/registries/docs-registry'
import { FEATURES } from '@nextsparkjs/registries/features'
import { NOT_FOUND_REWRITE, ROOT_FILES } from '@nextsparkjs/registries/root-files'
import { STATIC_FILE_EXTENSION } from '../lib/entities/public-item-slug'

/**
 * Session type for proxy (inline definition)
 */
interface Session {
  user: {
    id: string
    email?: string
    role?: string
    [key: string]: unknown
  } | null
  session?: {
    id: string
    [key: string]: unknown
  }
}

/**
 * Public paths that don't require authentication
 */
const publicPaths = [
  '/',
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/terms',
  '/privacy',
  '/api/auth',
  '/api/test-auth',
  '/auth-test',
  '/auth/callback',
] as const

/**
 * Check if a path is public (doesn't require auth)
 */
function isPublicPath(pathname: string): boolean {
  return publicPaths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  )
}

/**
 * Whether `pathname` is `prefix` or a path under it: `/devtools/config` is,
 * `/devtools-guide` and `/profile-photo.jpg` are not.
 */
function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

type ProtectedArea = 'authenticated' | 'admin' | 'superadmin' | 'devtools'

/** The paths core always protects with a session alone; `authenticatedPaths` adds to them. */
const AUTHENTICATED_PATHS = ['/dashboard', '/settings', '/profile', '/update-password'] as const

/** The single route policy shared by original and rewritten destinations. */
function protectedArea(pathname: string, authenticatedPaths: readonly string[]): ProtectedArea | null {
  if (isUnder(pathname, '/admin')) return 'admin'
  if (isUnder(pathname, '/superadmin')) return 'superadmin'
  if (isUnder(pathname, '/devtools')) return 'devtools'
  if (authenticatedPaths.some(prefix => isUnder(pathname, prefix))) return 'authenticated'
  return null
}

/**
 * A URL on this app at `pathname`, keeping the base path and locale the request
 * came in with; one built from `request.url` would lose both.
 */
function appUrl(request: NextRequest, pathname: string): NextRequest['nextUrl'] {
  const url = request.nextUrl.clone()
  url.pathname = pathname
  url.search = ''
  return url
}

/**
 * Whether `pathname` is a docs page route — `/docs/<section>/<page>` or
 * `/superadmin/docs/<section>/<page>` — whose section and page the docs
 * registry does not have together. Segments are compared decoded, the way the
 * page reads its params.
 */
function isMissingDocsPage(pathname: string): boolean {
  const match = pathname.match(/^(\/superadmin)?\/docs\/([^/]+)\/([^/]+)$/)
  if (!match) return false

  let sectionSlug: string
  let pageSlug: string
  try {
    sectionSlug = decodeURIComponent(match[2])
    pageSlug = decodeURIComponent(match[3])
  } catch {
    return true
  }

  const sections = match[1] ? DOCS_REGISTRY.superadmin : DOCS_REGISTRY.public
  return !sections.some(section => section.slug === sectionSlug && section.pages.some(page => page.slug === pageSlug))
}

/*
 * NOT_FOUND_REWRITE.path (root-files.ts, written by `nextspark prepare`) is where a request is rewritten to get the
 * app's not-found page with a 404 (#480). It is `/_ns/not-found`, a path no route matches, which `next start` and
 * Vercel answer 404 with the not-found page, the way they answer any unknown URL: the first segment starts with `_`, a
 * private folder in the App Router, so no static route matches it, and the path has two segments, so the root item
 * route (`[slug]`) does not match it either. A host with a dynamic route of two or more segments at the root has no
 * unmatched path: the root item route of a builder entity with basePath `/` and `allowNestedSlugs: true`
 * (`(public)/[...slug]`, which core generates), or a project's `[...x]`, `[[...x]]` or `[a]/[b]` would answer
 * `/_ns/not-found`. With legacy ISR that answer is already a 404 (the route's notFound()), so the destination stays.
 * Under Cache Components it is 200 with `noindex`, so prepare writes `/_not-found`, Next's own not-found route:
 * `next start` answers it 404, but Vercel serves it as a static page with 200, so there a page that does not exist
 * answers 200 with `noindex`. A real 404 on Vercel needs a basePath with a prefix for that entity, or
 * `allowNestedSlugs: false` at the root. A next.config rewrite that catches the path (`afterFiles` or `fallback` with
 * `source: '/:path*'`) also takes `/_ns/not-found`, and prepare does not see it, as with ROOT_FILES.
 */

/**
 * Serve the app's not-found page with a 404 status for a docs page the
 * registry does not have. The docs pages answer 404 on their own only where
 * their `dynamicParams = false` has a list to check: in `next dev`, and for
 * public docs prerendered by an app whose locale is fixed. Rendered on demand
 * (superadmin docs always, public docs when the locale comes from the
 * request), their notFound() runs inside the layouts' Suspense boundaries,
 * after the response head has gone out with a 200. Deciding it here, before
 * anything renders, gives those requests the 404.
 */
function rewriteToNotFound(
  request: NextRequest,
  requestHeaders: Headers,
  themeResponse: NextResponse | null = null
): NextResponse {
  return syncSessionHint(request, NextResponse.rewrite(appUrl(request, NOT_FOUND_REWRITE.path), {
    headers: themeResponseHeaders(themeResponse),
    request: { headers: requestHeaders },
  }))
}

const ROOT_FILE_NAMES = new Set(ROOT_FILES)

/**
 * Whether a request is for a file at the site root that the build did not list (#480): one segment, with an extension
 * of a static file (the ones the item route already treats as no item) or `.php`, and not a file of public/'s root or a
 * root route with a dot (`.nextspark/registries/root-files.ts`). A page slug may have a dot (`release-1.0`), so other
 * extensions are left to the routes.
 */
function isUnknownRootFile(request: NextRequest, pathname: string): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false
  const match = /^\/([^/]+)$/.exec(pathname)
  if (!match) return false
  let name: string
  try {
    name = decodeURIComponent(match[1])
  } catch {
    return false
  }
  return (STATIC_FILE_EXTENSION.test(name) || /\.php$/i.test(name)) && !ROOT_FILE_NAMES.has(name)
}

/**
 * Send a visitor without a session to login. LoginForm reads `callbackUrl` and
 * returns them to the page they asked for, query included, once signed in.
 */
interface RequestTarget {
  pathname: string
  search: string
}

function requestTarget(request: NextRequest): RequestTarget {
  return { pathname: request.nextUrl.pathname, search: request.nextUrl.search }
}

function redirectToLogin(request: NextRequest, target: RequestTarget = requestTarget(request)): NextResponse {
  const loginUrl = appUrl(request, '/login')
  loginUrl.searchParams.set('callbackUrl', `${target.pathname}${target.search}`)
  return NextResponse.redirect(loginUrl)
}

/** Send a signed-in user without the role an area needs back to their landing route (the dashboard by default). */
function redirectAccessDenied(request: NextRequest, role?: string): NextResponse {
  const [pathname, search = ''] = accessDeniedPath(APP_CONFIG_MERGED.dashboard, role).split('?')
  const url = appUrl(request, pathname)
  url.search = search
  return NextResponse.redirect(url)
}

/**
 * The session the request's cookies carry, read in this process the way core's
 * server code reads it. Asking the app's own /api/auth/get-session over HTTP
 * built the URL from the request's origin, which behind a proxy that
 * terminates TLS (X-Forwarded-Proto: https) is https on a port that speaks
 * plain HTTP: the fetch failed and every signed-in user was sent to /login.
 * Nothing here leaves the process, so no forwarded scheme or host can point
 * the check anywhere. `disableRefresh`: this response cannot carry the renewed
 * session cookie, so the rolling renewal is left to the auth route
 * (lib/auth/session-refresh). `disableCookieCache`: the session comes from the
 * database, not the signed session_data cookie, so a sign-out, a revoked
 * session or a role change counts at once (lib/auth/authorization-session).
 * The session of a suspended or deleted account is no session (lib/auth/closed-account).
 */
async function getSession(request: NextRequest): Promise<Session | null> {
  // Loaded on the first session read, not with the proxy: building the Better Auth instance starts its schema check,
  // a database query no request waits for, and most requests the proxy sees (public pages, static files) read no
  // session (#480). A failure to load is a failed session read: the caller fails closed as for any other.
  const { auth } = await import('../lib/auth')
  const session = await auth.api.getSession({
    headers: new Headers({ cookie: request.headers.get('cookie') || '' }),
    query: { disableRefresh: true, disableCookieCache: true },
  })
  return session && !isClosedAccount(session.user) ? (session as Session) : null
}

/**
 * Identity headers this proxy injects for downstream server code.
 *
 * SECURITY (#87): these headers are trusted by RSC layouts and permission
 * checks, so an inbound value must NEVER reach the app. They are stripped from
 * every request before any path branching and re-added only from the verified
 * session. Gating the strip on protected prefixes is not enough: Next.js
 * dispatches Server Actions by the `Next-Action` header, not by the URL, so an
 * action can be POSTed to a public path with a forged `x-user-id`.
 *
 * The `x-api-*` names are never set here: core takes an API key's identity from
 * validating the key, and nothing downstream may receive them from the client.
 */
const TRUSTED_IDENTITY_HEADERS = [
  'x-user-id',
  'x-user-email',
  'x-pathname',
  'x-active-team-id',
  'x-api-user-id',
  'x-api-key-id',
  'x-api-scopes',
] as const

/**
 * Build the request headers forwarded to the app: inbound copy minus every
 * trusted identity header, plus the real pathname.
 */
function sanitizeRequestHeaders(request: NextRequest): Headers {
  const headers = new Headers(request.headers)
  for (const name of TRUSTED_IDENTITY_HEADERS) {
    headers.delete(name)
  }
  headers.set('x-pathname', request.nextUrl.pathname)
  return headers
}

/**
 * Keep the readable session hint (lib/auth/session-hint) in line with the
 * session cookie, so client code knows whether to ask for the session. A browser
 * that got its session without client code seeing it (before the hint existed,
 * or through OAuth) gets the hint on its next request, and one whose session
 * cookie is gone loses it. The session itself is not checked here.
 */
function syncSessionHint(request: NextRequest, response: NextResponse): NextResponse {
  const hasSession = hasSessionCookie(request.headers.get('cookie'))
  const hinted = request.cookies.get(SESSION_HINT_COOKIE)?.value === '1'
  if (hasSession && !hinted) {
    response.cookies.set(SESSION_HINT_COOKIE, '1', {
      path: '/',
      maxAge: SESSION_HINT_MAX_AGE,
      sameSite: 'lax',
      secure: request.nextUrl.protocol === 'https:',
    })
  } else if (!hasSession && hinted) {
    response.cookies.set(SESSION_HINT_COOKIE, '', { path: '/', maxAge: 0 })
  }
  return response
}

/**
 * Give theme code a real NextRequest whose forgeable identity headers have
 * already been removed. Reusing the request as constructor input keeps its
 * method/body/signal; the explicit nextUrl clone keeps Next's basePath and
 * locale parsing, which the public Request constructor does not carry over.
 */
function requestForTheme(request: NextRequest, requestHeaders: Headers): NextRequest {
  const themeRequest = new NextRequest(request, { headers: requestHeaders })
  Object.defineProperty(themeRequest, 'nextUrl', { value: request.nextUrl.clone() })
  return themeRequest
}

const THEME_CONTROL_HEADERS = new Set([
  'location',
  'x-middleware-next',
  'x-middleware-refresh',
  'x-middleware-rewrite',
  'x-middleware-override-headers',
])

/** Response headers/cookies a theme may add, without its routing controls. */
function themeResponseHeaders(themeResponse: NextResponse | null): Headers {
  const headers = new Headers(themeResponse?.headers)
  for (const name of [...headers.keys()]) {
    if (
      THEME_CONTROL_HEADERS.has(name) ||
      name.startsWith('x-middleware-request-') ||
      TRUSTED_IDENTITY_HEADERS.includes(name as typeof TRUSTED_IDENTITY_HEADERS[number])
    ) {
      headers.delete(name)
    }
  }
  // A continuation/rewrite has no response body, so a theme response's body
  // framing metadata must not be copied onto it.
  headers.delete('content-length')
  headers.delete('transfer-encoding')
  return headers
}

/**
 * Decode the NextResponse.next/rewrite request override protocol. When the
 * list is present it is the complete set Next forwards, not a patch over the
 * incoming request, so omitted headers stay omitted.
 */
function themeRequestHeaders(themeResponse: NextResponse | null, fallback: Headers): Headers {
  if (!themeResponse) {
    return new Headers(fallback)
  }

  const overridden = themeResponse.headers.get('x-middleware-override-headers')
  if (overridden === null) {
    return new Headers(fallback)
  }

  const headers = new Headers()
  for (const rawName of overridden.split(',')) {
    const name = rawName.trim().toLowerCase()
    if (!name || TRUSTED_IDENTITY_HEADERS.includes(name as typeof TRUSTED_IDENTITY_HEADERS[number])) continue
    const value = themeResponse.headers.get(`x-middleware-request-${name}`)
    if (value !== null) headers.set(name, value)
  }
  return headers
}

function terminalThemeResponse(request: NextRequest, themeResponse: NextResponse): NextResponse {
  const response = new NextResponse(themeResponse.body, {
    status: themeResponse.status,
    statusText: themeResponse.statusText,
    headers: themeResponseHeaders(themeResponse),
  })
  const location = themeResponse.headers.get('location')
  if (location) response.headers.set('location', location)
  return syncSessionHint(request, response)
}

function mergeThemeHeaders(response: NextResponse, themeResponse: NextResponse | null): NextResponse {
  themeResponseHeaders(themeResponse).forEach((value, name) => {
    if (name === 'set-cookie' && response.headers.has(name)) {
      response.headers.append(name, value)
    } else if (!response.headers.has(name)) {
      response.headers.set(name, value)
    }
  })
  return response
}

/** How long the project's request hook may take; `createProxy({ hookTimeoutMs })` changes it */
const DEFAULT_HOOK_TIMEOUT_MS = 5_000
/** Node clamps a longer timer delay to 1 ms, which would fail every hooked request. */
const MAX_HOOK_TIMEOUT_MS = 2_147_483_647

/** The hook's result, or a rejection once it has had `ms`. The hook is not cancelled: its own outbound calls need their own AbortSignal.timeout. */
function withHookTimeout<T>(hook: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the project request hook did not answer within ${ms} ms`)), ms)
  })
  return Promise.race([hook, timeout]).finally(() => clearTimeout(timer))
}

/** The answer when the project's request hook throws: fixed, with nothing of the error (it is only in the server log). */
function hookFailed(request: NextRequest): NextResponse {
  return syncSessionHint(request, new NextResponse('Internal Server Error', { status: 500, headers: { 'cache-control': 'no-store' } }))
}

function unsupportedThemeRewrite(request: NextRequest): NextResponse {
  return syncSessionHint(request, new NextResponse('Unsupported or ambiguous theme rewrite destination', { status: 502 }))
}

/**
 * The canonical app-relative pathname used for rewrite access checks.
 *
 * Next normalizes literal repeated slashes and backslashes while routing. We
 * mirror that behavior before applying policy, then decode each segment once
 * so an encoded protected segment cannot evade the same check. Encoded path
 * separators, malformed escapes and still-encoded output are ambiguous across
 * routing layers, so they fail closed instead of being decoded repeatedly.
 */
function rewritePathname(request: NextRequest, destination: URL): string | null {
  let pathname = destination.pathname.replace(/\\/g, '/').replace(/\/\/+/g, '/')

  const segments: string[] = []
  for (const segment of pathname.split('/')) {
    let decoded: string
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      return null
    }
    if (/[\\/?#%\u0000-\u001F\u007F]/.test(decoded)) {
      return null
    }
    segments.push(decoded)
  }
  pathname = segments.join('/')

  const basePath = request.nextUrl.basePath
  if (basePath && isUnder(pathname, basePath)) {
    pathname = pathname.slice(basePath.length) || '/'
  }

  const locale = request.nextUrl.locale
  if (locale && locale !== 'default') {
    const localePrefix = `/${locale}`
    if (isUnder(pathname, localePrefix)) {
      pathname = pathname.slice(localePrefix.length) || '/'
    }
  }
  return pathname
}

/** Add only identity established by the core session lookup. */
function addVerifiedIdentity(
  request: NextRequest,
  headers: Headers,
  session: Session,
  pathname: string
): Headers {
  for (const name of TRUSTED_IDENTITY_HEADERS) headers.delete(name)
  headers.set('x-pathname', pathname)
  if (session.user?.id) headers.set('x-user-id', session.user.id)
  if (session.user?.email) headers.set('x-user-email', session.user.email)

  const activeTeamId = activeTeamIdForSession(
    request.cookies.get(ACTIVE_TEAM_COOKIE)?.value,
    session.session?.id
  )
  if (activeTeamId) headers.set('x-active-team-id', activeTeamId)
  return headers
}

/**
 * Continue to the app with the (sanitized) request headers.
 * Every pass-through in this proxy MUST go through here so the strip applies
 * to public paths, /api/v1 and unmatched routes alike.
 */
function passThrough(
  request: NextRequest,
  requestHeaders: Headers,
  themeResponse: NextResponse | null = null,
  rewriteDestination: URL | null = null
): NextResponse {
  const init = {
    headers: themeResponseHeaders(themeResponse),
    request: { headers: requestHeaders },
  }
  const response = rewriteDestination
    ? NextResponse.rewrite(rewriteDestination, init)
    : NextResponse.next(init)
  return syncSessionHint(request, response)
}

let legacyDocsAccessWarned = false

/** Says once per server process what to change in an app config that still
 * gates /docs with the older `docs.public` boolean. */
function warnLegacyDocsAccess(docsConfig: Parameters<typeof legacyDocsAccessMessage>[0]): void {
  if (legacyDocsAccessWarned) return
  const message = legacyDocsAccessMessage(docsConfig)
  if (!message) return
  legacyDocsAccessWarned = true
  console.warn(`[NextSpark] ${message}`)
}

interface HandleOptions {
  authenticatedPaths: readonly string[]
  hookTimeoutMs: number
  rejectUnknownRootFiles: boolean
}

async function handle(request: NextRequest, { authenticatedPaths, hookTimeoutMs, rejectUnknownRootFiles }: HandleOptions): Promise<NextResponse> {
  const originalTarget = requestTarget(request)
  const sanitizedHeaders = sanitizeRequestHeaders(request)
  // The project hook is an extension hook, not a replacement security
  // boundary. It sees a sanitized request and its continuations/rewrites are
  // fed back through the core route checks below.
  let themeResponse: NextResponse | null = null
  if (hasProjectMiddleware()) {
    try {
      themeResponse = await withHookTimeout(
        Promise.resolve(executeProjectMiddleware(requestForTheme(request, sanitizedHeaders), null)),
        hookTimeoutMs
      )
    } catch (error) {
      // Fail closed: a hook that denies (maintenance mode, an allow-list) and then throws or stalls must not let the request through
      console.error('Error executing the project request hook:', error)
      return hookFailed(request)
    }
  }

  const themeLocation = themeResponse?.headers.get('location')
  const isThemeRedirect = !!themeLocation && [301, 302, 303, 307, 308].includes(themeResponse!.status)
  if (themeResponse && isThemeRedirect) {
    return terminalThemeResponse(request, themeResponse)
  }

  const themeRewrite = themeResponse?.headers.get('x-middleware-rewrite')
  let rewriteDestination: URL | null = null
  let target = originalTarget
  if (themeRewrite !== null && themeRewrite !== undefined) {
    if (!themeRewrite.trim()) return unsupportedThemeRewrite(request)
    try {
      rewriteDestination = new URL(themeRewrite, request.url)
    } catch {
      return unsupportedThemeRewrite(request)
    }
    if (rewriteDestination.origin !== request.nextUrl.origin) {
      return unsupportedThemeRewrite(request)
    }
    const pathname = rewritePathname(request, rewriteDestination)
    if (pathname === null) return unsupportedThemeRewrite(request)
    target = {
      pathname,
      search: rewriteDestination.search,
    }
  }

  const isThemeContinuation = themeResponse?.headers.get('x-middleware-next') === '1'
  let requestHeaders = themeRequestHeaders(themeResponse, sanitizedHeaders)
  for (const name of TRUSTED_IDENTITY_HEADERS) requestHeaders.delete(name)
  requestHeaders.set('x-pathname', target.pathname)

  let sessionPromise: Promise<Session | null> | undefined
  let sessionError: unknown
  const verifiedSession = async (): Promise<Session | null> => {
    if (!sessionPromise) {
      sessionPromise = getSession(request)
        .catch(error => {
          sessionError = error
          return null
        })
    }
    return sessionPromise
  }

  const docsConfig = () => {
    const config = getProjectAppConfig()?.docs
    warnLegacyDocsAccess(config)
    return config
  }

  interface AccessResult {
    response: NextResponse | null
    session: Session | null
    injectIdentity: boolean
  }

  const authorize = async (accessTarget: RequestTarget): Promise<AccessResult> => {
    const { pathname } = accessTarget
    const area = protectedArea(pathname, authenticatedPaths)
    const isProtectedRoute = area !== null
    const privateDocs = isUnder(pathname, '/docs') && !isDocsPublic(docsConfig())

    if (!privateDocs && !isProtectedRoute) {
      return { response: null, session: null, injectIdentity: false }
    }

    const session = await verifiedSession()
    if (!session) {
      if (sessionError && isProtectedRoute) console.error('Proxy error:', sessionError)
      return { response: redirectToLogin(request, accessTarget), session: null, injectIdentity: false }
    }

    const role = session.user?.role
    if (
      ((area === 'admin' || area === 'superadmin') && role !== 'superadmin' && role !== 'developer') ||
      (area === 'devtools' && role !== 'developer')
    ) {
      return { response: redirectAccessDenied(request, role), session, injectIdentity: false }
    }

    return { response: null, session, injectIdentity: isProtectedRoute }
  }

  // The hint is written first: `response.cookies.set` rewrites every
  // Set-Cookie from its own map, which would drop the ones the hook adds to the
  // headers afterwards (#409).
  const finishCoreResponse = (response: NextResponse): NextResponse =>
    mergeThemeHeaders(syncSessionHint(request, response), themeResponse)

  // Rewriting a protected original route to a public destination must not
  // discard the original route's boundary. Direct theme responses are also
  // gated here because they otherwise replace the protected route outright.
  let originalAccess: AccessResult = { response: null, session: null, injectIdentity: false }
  if (rewriteDestination || (themeResponse && !isThemeContinuation)) {
    originalAccess = await authorize(originalTarget)
    if (originalAccess.response) return finishCoreResponse(originalAccess.response)
  }

  // A non-routing response is terminal only after the original route's access
  // checks above. Redirects were handled earlier because they disclose no app
  // content and are a supported way for themes to customize navigation.
  if (themeResponse && !isThemeContinuation && !rewriteDestination) {
    return terminalThemeResponse(request, themeResponse)
  }

  const { pathname } = target

  // A file the build did not list, when the hook left the request as it came: an empty 404 before any route renders.
  // Next serves public/ as of the build only in production, so `next dev` is left to serve what is there now.
  if (rejectUnknownRootFiles && !rewriteDestination && process.env.NODE_ENV !== 'development' && isUnknownRootFile(request, pathname)) {
    return finishCoreResponse(new NextResponse(null, { status: 404 }))
  }

  // Redirect historical 3-level docs URLs (/docs/<core|theme>/<section>/<page>)
  // to the current route. That split predates this app's history: `core` and
  // `theme` were the only two categories ever generated (a third, `plugins`,
  // was scaffolded but never activated), and both were collapsed into a single
  // docs tree per source - `public` (served at /docs) and `superadmin` (served
  // at /superadmin/docs) - without renaming any section that survived the
  // collapse. A section from that era can therefore only be in one of the two
  // registries today, or in neither if its docs were dropped rather than
  // moved; the redirect follows the section, not the old category. The page
  // has to survive too - a section can live on with a different set of pages -
  // so both are checked against the registry rather than only the section,
  // which is the one thing this route can actually confirm still resolves.
  const oldDocsMatch = pathname.match(/^\/docs\/(?:core|theme)\/([^/]+)\/([^/]+)$/)
  if (oldDocsMatch) {
    const [, sectionSlug, pageSlug] = oldDocsMatch
    const newUrl = appUrl(request, '/docs')
    newUrl.search = target.search
    // With `features.superadmin: false` there are no /superadmin/docs to send an old URL to (#425)
    const superadminSection = FEATURES.superadmin ? DOCS_REGISTRY.superadmin.find((section) => section.slug === sectionSlug) : undefined
    const publicSection = DOCS_REGISTRY.public.find((section) => section.slug === sectionSlug)

    if (superadminSection?.pages.some((page) => page.slug === pageSlug)) {
      newUrl.pathname = `/superadmin/docs/${sectionSlug}/${pageSlug}`
    } else if (publicSection?.pages.some((page) => page.slug === pageSlug)) {
      newUrl.pathname = `/docs/${sectionSlug}/${pageSlug}`
    } else {
      // The section is gone, or survived without this exact page - either way
      // there is no page left to send this to, so it goes to the docs home
      // instead of a dead link.
      newUrl.pathname = '/docs'
    }
    return finishCoreResponse(NextResponse.redirect(newUrl, 301))
  }

  // The two pages of MCP browser sign-in (#541), consent and team picker, exist only in a host built with
  // features.mcpOAuth. When it is then switched off at runtime (MCP_OAUTH_ENABLED=false, or MCP itself off) they
  // answer a real 404 (a notFound() in the page arrives after the layout has begun streaming a 200). A host built
  // without the feature has no such routes, and a project's own pages at those paths are served as any other.
  if (FEATURES.mcpOAuth && (pathname === '/oauth/consent' || pathname === '/oauth/select-team') && !isMcpOAuthEnabled()) {
    return rewriteToNotFound(request, requestHeaders, themeResponse)
  }

  // Documentation access control: docs.publicAccess, or the older
  // docs.public boolean it replaced (see lib/docs/access)
  if (isUnder(pathname, '/docs')) {
    const access = await authorize(target)
    if (access.response) return finishCoreResponse(access.response)
    if (originalAccess.injectIdentity && originalAccess.session) {
      requestHeaders = addVerifiedIdentity(request, requestHeaders, originalAccess.session, pathname)
    }
    if (isMissingDocsPage(pathname)) {
      return rewriteToNotFound(request, requestHeaders, themeResponse)
    }
    return passThrough(request, requestHeaders, themeResponse, rewriteDestination)
  }

  // Allow public paths
  if (isPublicPath(pathname)) {
    if (originalAccess.injectIdentity && originalAccess.session) {
      requestHeaders = addVerifiedIdentity(request, requestHeaders, originalAccess.session, pathname)
    }
    return passThrough(request, requestHeaders, themeResponse, rewriteDestination)
  }

  // API v1 routes handle their own dual authentication
  if (pathname.startsWith('/api/v1')) {
    if (originalAccess.injectIdentity && originalAccess.session) {
      requestHeaders = addVerifiedIdentity(request, requestHeaders, originalAccess.session, pathname)
    }
    return passThrough(request, requestHeaders, themeResponse, rewriteDestination)
  }

  // Protected routes require authentication and inject user headers.
  // Areas are matched by path segment, so /dashboard-guide is not /dashboard.
  // /superadmin and /devtools also need a role, the same ones SuperAdminGuard
  // and DeveloperGuard let in. The guards decide it again in the browser, but
  // only after the page has been served, so it is decided here first.
  const area = protectedArea(pathname, authenticatedPaths)

  if (area) {
    const access = await authorize(target)
    if (access.response) return finishCoreResponse(access.response)
    const session = access.session ?? originalAccess.session
    if (session) requestHeaders = addVerifiedIdentity(request, requestHeaders, session, pathname)

    if (area === 'superadmin' && isMissingDocsPage(pathname)) {
      return rewriteToNotFound(request, requestHeaders, themeResponse)
    }

    return passThrough(request, requestHeaders, themeResponse, rewriteDestination)
  }

  if (originalAccess.injectIdentity && originalAccess.session) {
    requestHeaders = addVerifiedIdentity(request, requestHeaders, originalAccess.session, pathname)
  }
  return passThrough(request, requestHeaders, themeResponse, rewriteDestination)
}

export interface ProxyOptions {
  /**
   * More path prefixes that need a signed-in user, added to the ones core
   * protects (/dashboard, /settings, /profile, /update-password). Each is a
   * path segment boundary: '/account' covers /account and /account/billing,
   * not /accounts. A visitor without a session goes to /login with a
   * callbackUrl; the verified identity headers are set for the page.
   * Entries are literal prefixes (letters, digits and . _ ~ - per segment); patterns such as
   * '/account/:path*' or '/account/*' are refused, they would protect nothing.
   * An entry on, under or above a path core handles first (its public pages
   * and auth routes, /docs, /api/v1) is refused: it would not be gated.
   */
  authenticatedPaths?: readonly string[]
  /**
   * Milliseconds the project's request hook (`config/hooks/proxy.ts`) may take before the request fails
   * with the same fixed 500 as a hook that throws. Default 5000. The hook is not cancelled: give its
   * outbound calls their own `AbortSignal.timeout`.
   */
  hookTimeoutMs?: number
  /**
   * Answer a request for a file at the site root that the build did not list with an empty 404, before any route
   * renders (#480). It covers one-segment paths with the extension of a static file (`.json`, `.txt`, `.xml`, `.png`,
   * `.ico`, `.js`, `.css`, ... and `.php`), such as `/meta.json` or `/wp-login.php`, which otherwise reach the root item
   * route and render its not-found page. A file directly in `public/`, and a root route with a dot (`robots.txt`,
   * `sitemap.xml`, `manifest.webmanifest`, a `templates/llms.txt/route.ts`), are listed by `nextspark prepare` and pass;
   * so do paths of several segments, `/api/...` included, and a request the project's hook redirects, rewrites or
   * answers. The list is taken by `nextspark prepare`, before `next build`: a file written into `public/` during or after
   * the build (a serwist or next-pwa service worker, next-sitemap's postbuild sitemaps) is not listed, nor is the source
   * of a next.config `rewrites` entry (it runs after the proxy), and both get the 404. A page slug ending in `.php` is
   * not reachable. Not applied by `next dev`. Default false. Leave it off when any of those, or a dynamic root route of
   * your own that serves file names, serves a root file.
   */
  rejectUnknownRootFiles?: boolean
}

/**
 * Build the request proxy with project options. `proxy` is `createProxy()`.
 *
 * ```ts
 * // src/proxy.ts
 * import { createProxy } from '@nextsparkjs/core/proxy'
 * export const proxy = createProxy({ authenticatedPaths: ['/account'] })
 * export const config = { matcher: ['/((?!_next/static/|_next/image$|favicon\\.ico$).*)'] }
 * ```
 *
 * Anything else a project needs before core's checks (redirects, rewrites,
 * response headers) goes in its request hook, `config/hooks/proxy.ts`.
 */
export function createProxy(options: ProxyOptions = {}): (request: NextRequest) => Promise<NextResponse> {
  const extra = options.authenticatedPaths ?? []
  for (const prefix of extra) {
    if (typeof prefix !== 'string' || !/^(\/[A-Za-z0-9._~-]+)+$/.test(prefix) || prefix.split('/').some(segment => segment === '.' || segment === '..')) {
      throw new Error(`createProxy: authenticatedPaths entries are literal path prefixes such as '/account' or '/app/reports': a leading slash, segments of letters, digits and . _ ~ - only, no trailing slash, no query. Patterns (*, :param, (.*), [param]) are not supported: '/account' already covers /account and everything under it. Got ${JSON.stringify(prefix)}`)
    }
    // Core lets these through before the authenticated paths are looked at, so an entry on or around one would not be gated
    const before = [...publicPaths, '/docs', '/api/v1'].find(path => isUnder(prefix, path) || isUnder(path, prefix))
    if (before) {
      throw new Error(`createProxy: authenticatedPaths entry ${JSON.stringify(prefix)} overlaps ${before}, which core's proxy handles before the authenticated paths (public pages, auth, docs.publicAccess, /api/v1 with its own authentication), so it would not need a session there`)
    }
  }
  const hookTimeoutMs = options.hookTimeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS
  if (!Number.isFinite(hookTimeoutMs) || hookTimeoutMs <= 0 || hookTimeoutMs > MAX_HOOK_TIMEOUT_MS) {
    throw new Error(`createProxy: hookTimeoutMs is a number of milliseconds above 0 and at most ${MAX_HOOK_TIMEOUT_MS}. Got ${JSON.stringify(options.hookTimeoutMs)}`)
  }
  const handleOptions: HandleOptions = {
    authenticatedPaths: [...AUTHENTICATED_PATHS, ...extra],
    hookTimeoutMs,
    rejectUnknownRootFiles: options.rejectUnknownRootFiles === true,
  }
  return function proxy(request: NextRequest) {
    return handle(request, handleOptions)
  }
}

/** The request proxy every generated project's src/proxy.ts re-exports. */
export const proxy = createProxy()
