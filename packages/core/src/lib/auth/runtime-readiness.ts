import 'server-only'

import { AUTH_CONFIG, DEV_CONFIG } from '../config'
import { isDemoMode } from '../demo/mode'
import type { AuthConfig, AuthLoginMethod, SocialLoginMethod } from '../config/types'
import { SOCIAL_PROVIDER_LABELS, isPasswordLoginEnabled, isSocialLoginMethod } from './auth-methods'
import { warnClientIpSourceAtStartup } from '../api/client-ip'
import { warnRateLimitStoreAtStartup } from '../rate-limit-redis'
import { warnSampleAccountsAtStartup } from './sample-accounts'
import { isAppleSigningKey } from './apple-key'
import {
  DEMO_AUTH_READINESS,
  authReadinessConfigurationFromEnv,
  evaluateAuthReadiness,
  type AuthReadinessDiagnostic,
  type AuthReadinessResult,
} from './readiness'

type RuntimeEnvironment = Record<string, string | undefined>

export interface RuntimeAuthReadinessOptions {
  authConfig?: Pick<AuthConfig, 'methods' | 'providers' | 'emailAndPassword'> | null
  env?: RuntimeEnvironment
}

/**
 * Server-derived flows that do not follow the login UI intent (`auth.methods`).
 * The password backend (`isPasswordLoginEnabled`) can be on without
 * `'email-password'` in `methods` (outside production, or declared), so
 * invitation registration and password recovery are not inferred from
 * `availableMethods`.
 */
export interface PublicAuthCapabilities {
  /** `/api/v1/auth/signup-with-invite` creates the invited account: always, with or without a password. */
  invitationSignup: boolean
  /** `/api/v1/auth/signup-with-invite` takes a password (backend switch only); otherwise the account signs in by code. */
  invitationPasswordSignup: boolean
  /** `/request-password-reset` can run: password backend + usable email delivery. */
  passwordRecovery: boolean
}

/** A sample account the login page of a demo shows, password included: it is public by design. */
export interface DemoAccount {
  name: string
  email: string
  password: string
}

export interface PublicAuthReadiness {
  status: 'ready' | 'unavailable'
  availableMethods: AuthLoginMethod[]
  capabilities: PublicAuthCapabilities
  /** Only in demo mode. */
  demoAccounts?: DemoAccount[]
}

function runtimeInput(options: RuntimeAuthReadinessOptions = {}) {
  const env = options.env ?? process.env
  return {
    profile: 'web-local-auth' as const,
    stage: 'runtime' as const,
    environment: env.NODE_ENV === 'production' ? 'production' as const : 'development' as const,
    authConfig: isDemoMode(env) ? DEMO_AUTH_READINESS.authConfig : options.authConfig === undefined ? AUTH_CONFIG : options.authConfig,
    configuration: withAppleKeyCheck(authReadinessConfigurationFromEnv(env), env),
  }
}

/** Apple is ready only with a key the client-secret signer accepts, not just a PEM-shaped one. */
function withAppleKeyCheck(configuration: ReturnType<typeof authReadinessConfigurationFromEnv>, env: RuntimeEnvironment) {
  if (env.APPLE_PRIVATE_KEY?.trim() && configuration.apple) configuration.apple.privateKeyUsable = isAppleSigningKey(env.APPLE_PRIVATE_KEY)
  return configuration
}

/** Server-owned runtime adapter for the pure readiness evaluator. */
export function getRuntimeAuthReadiness(options: RuntimeAuthReadinessOptions = {}): AuthReadinessResult {
  const input = runtimeInput(options)
  // Passwords need a real email provider in production, for recovery. A demo has none on purpose, and no recovery:
  // the operations that send email still go through evaluateProvider, as production
  return evaluateAuthReadiness(isDemoMode(options.env ?? process.env) ? { ...input, environment: DEMO_AUTH_READINESS.environment } : input)
}

/**
 * How long server start waits for the sample-password check. Next.js serves nothing until register() resolves, so the
 * check ends inside the first invocation instead of after its response, when a serverless instance can be frozen and
 * the query cut (#480). With a healthy database it takes one connection and one query; the connection stays in the
 * pool for the request.
 * ponytail: past this the check goes on unawaited, as before, so a database slower than this to answer can still
 * see it cut; a per-deploy record of the result would be the next step.
 */
export const SAMPLE_ACCOUNTS_CHECK_WAIT_MS = 3_000

/**
 * Startup re-validation for production servers. The build check may have
 * deferred runtime-only providers, and the runtime environment can differ from
 * the build's, so this logs one error with safe diagnostics (codes and
 * messages, never values) when no login method can work. It never throws or
 * stops the server: the per-request gates already fail closed. It resolves
 * once the sample-password check has ended, or after SAMPLE_ACCOUNTS_CHECK_WAIT_MS:
 * register() awaits it.
 */
export async function logAuthReadinessAtStartup(options: RuntimeAuthReadinessOptions = {}): Promise<void> {
  // The startup hook every project's instrumentation already calls, so the client address warning rides on it
  warnClientIpSourceAtStartup(options.env ?? process.env)
  warnRateLimitStoreAtStartup(options.env ?? process.env)
  const sampleAccountsCheck = warnSampleAccountsAtStartup(options.env ?? process.env)
  logLoginReadiness(options)
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    sampleAccountsCheck,
    // unref: the wait never keeps a process alive on its own
    new Promise<void>(resolve => { timer = setTimeout(resolve, SAMPLE_ACCOUNTS_CHECK_WAIT_MS); timer.unref?.() }),
  ])
  clearTimeout(timer)
}

function logLoginReadiness(options: RuntimeAuthReadinessOptions): void {
  try {
    const env = options.env ?? process.env
    const result = getRuntimeAuthReadiness(options)
    if (env.NODE_ENV !== 'production') {
      // Outside production a weak session secret only warns; the code and message, never the value
      for (const { code, message } of result.diagnostics) {
        if (code.startsWith('BETTER_AUTH_SECRET_')) console.warn(`[auth-readiness] ${code}: ${message}`)
      }
      return
    }
    if (result.outcome !== 'invalid') return
    console.error('[auth-readiness] no login method can authenticate; login requests will be refused until this is fixed', {
      declaredMethods: result.declaredMethods,
      diagnostics: result.diagnostics.map(({ method, code, message }) => ({ method, code, message })),
    })
  } catch {
    console.error('[auth-readiness] startup readiness check could not run; per-request gates still apply')
  }
}

/** The only readiness representation safe to return to an unauthenticated browser. */
export function getPublicAuthReadiness(options: RuntimeAuthReadinessOptions = {}): PublicAuthReadiness {
  const result = getRuntimeAuthReadiness(options)
  const authConfig = options.authConfig === undefined ? AUTH_CONFIG : options.authConfig
  const passwordBackend = isPasswordLoginEnabled(authConfig, (options.env ?? process.env).NODE_ENV)
  return {
    status: result.outcome === 'ready' ? 'ready' : 'unavailable',
    availableMethods: result.availableMethods,
    capabilities: {
      invitationSignup: true,
      invitationPasswordSignup: passwordBackend,
      passwordRecovery: passwordBackend && isRuntimeEmailAvailable(options),
    },
    ...(isDemoMode(options.env ?? process.env)
      ? { demoAccounts: (DEV_CONFIG?.devKeyring?.users ?? []).map(({ name, email, password }) => ({ name, email, password })) }
      : {}),
  }
}

function evaluateProvider(
  method: Extract<AuthLoginMethod, 'email-otp' | 'magic-link'> | SocialLoginMethod,
  options: RuntimeAuthReadinessOptions,
): AuthReadinessResult {
  const authConfig = options.authConfig === undefined ? AUTH_CONFIG : options.authConfig
  return evaluateAuthReadiness({
    ...runtimeInput(options),
    authConfig: {
      methods: [method],
      providers: authConfig?.providers,
      emailAndPassword: authConfig?.emailAndPassword,
    },
  })
}

export function isRuntimeEmailAvailable(options: RuntimeAuthReadinessOptions = {}): boolean {
  return evaluateProvider('email-otp', options).availableMethods.includes('email-otp')
}

/**
 * A built-in social provider's credentials are well formed and it is not
 * switched off in `auth.providers`. Whether it is listed (and gets a button)
 * is not part of it, as for Google before the provider map.
 */
export function isRuntimeSocialProviderAvailable(
  provider: SocialLoginMethod,
  options: RuntimeAuthReadinessOptions = {},
): boolean {
  return evaluateProvider(provider, options).availableMethods.includes(provider)
}

export function isRuntimeGoogleAvailable(options: RuntimeAuthReadinessOptions = {}): boolean {
  return isRuntimeSocialProviderAvailable('google', options)
}

function authRoutePath(pathname: string): string | null {
  const marker = '/api/auth'
  const index = pathname.lastIndexOf(marker)
  if (index === -1) return null
  // Better Auth's router also matches a path with a trailing slash, so the gate compares it without one
  const suffix = pathname.slice(index + marker.length).replace(/\/+$/, '')
  return suffix || '/'
}

function jsonResponse(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  })
}

interface SafeRuntimeDiagnostic { code: string; message: string }

function unavailableResponse(
  method: AuthLoginMethod,
  diagnostics: readonly SafeRuntimeDiagnostic[],
  pathname: string,
): Response {
  console.error('[auth-readiness] blocked unavailable authentication operation', {
    pathname,
    method,
    diagnostics: diagnostics.map(({ code, message }) => ({ code, message })),
  })
  return jsonResponse({
    error: 'Authentication method unavailable',
    code: 'AUTH_METHOD_UNAVAILABLE',
    method,
  }, 503)
}

async function requestedSocialProvider(request: Request): Promise<string | null> {
  try {
    const contentType = request.headers.get('content-type') ?? ''
    if (!contentType.includes('application/json')) return null
    const body = await request.clone().json() as { provider?: unknown }
    return typeof body?.provider === 'string' ? body.provider : null
  } catch {
    return null
  }
}

/**
 * Runtime gate around a Better Auth route handler. It deliberately leaves
 * session inspection and sign-out untouched, while blocking provider-backed
 * operations before Better Auth can invoke an unusable provider.
 */
export async function getAuthReadinessResponse(
  request: Request,
  options: RuntimeAuthReadinessOptions = {},
): Promise<Response | null> {
  const pathname = new URL(request.url).pathname
  const route = authRoutePath(pathname)
  if (!route) return null

  if (request.method === 'GET' && route === '/readiness') {
    return jsonResponse(getPublicAuthReadiness(options))
  }

  const authConfig = options.authConfig === undefined ? AUTH_CONFIG : options.authConfig
  let method: AuthLoginMethod | null = null
  let diagnostics: AuthReadinessDiagnostic[] = []

  const isOtpOperation = route === '/email-otp/send-verification-otp' || route === '/sign-in/email-otp'
  const isPasswordOperation = [
    '/sign-in/email',
    '/sign-up/email',
    '/sign-up/credentials',
    '/request-password-reset',
    '/forget-password',
    '/reset-password',
    '/change-password',
  ].includes(route)
  const isPasswordEmailDeliveryOperation = [
    '/sign-up/email',
    '/sign-up/credentials',
    '/request-password-reset',
    '/forget-password',
  ].includes(route)
  const isGeneralEmailDeliveryOperation = ['/send-verification-email', '/change-email'].includes(route)

  const emailSignIn = isOtpOperation ? 'email-otp' as const : route === '/sign-in/magic-link' || route === '/magic-link/verify' ? 'magic-link' as const : null
  if (emailSignIn) {
    method = emailSignIn
    const readiness = evaluateProvider(emailSignIn, options)
    diagnostics = readiness.diagnostics
    if (!readiness.availableMethods.includes(emailSignIn)) {
      return unavailableResponse(method, diagnostics, pathname)
    }
  }

  if (isPasswordOperation && !isPasswordLoginEnabled(authConfig, (options.env ?? process.env).NODE_ENV)) {
    return unavailableResponse('email-password', [{
      code: 'EMAIL_PASSWORD_POLICY_DISABLED',
      message: 'Password authentication is off: auth.methods has no email-password and auth.emailAndPassword.enabled is not true.',
    }], pathname)
  }

  if (isPasswordEmailDeliveryOperation || isGeneralEmailDeliveryOperation) {
    method = isPasswordEmailDeliveryOperation ? 'email-password' : 'email-otp'
    const readiness = evaluateProvider('email-otp', options)
    diagnostics = readiness.diagnostics
    if (!readiness.availableMethods.includes('email-otp')) {
      return unavailableResponse(method, diagnostics, pathname)
    }
  }

  // A built-in provider's sign-in and callback need its readiness; a request
  // naming no provider is treated as Google, as before. Other providers of the
  // map are left to Better Auth, which answers for one it does not serve.
  const requested = route === '/sign-in/social'
    ? (await requestedSocialProvider(request)) ?? 'google'
    : route.startsWith('/callback/') ? route.slice('/callback/'.length) : null
  if (isSocialLoginMethod(requested)) {
    method = requested
    const readiness = evaluateProvider(requested, options)
    diagnostics = readiness.diagnostics
    if (authConfig?.providers?.[requested]?.enabled === false) {
      return unavailableResponse(method, [{
        code: `${requested.toUpperCase()}_POLICY_DISABLED`,
        message: `${SOCIAL_PROVIDER_LABELS[requested]} authentication is disabled by auth.providers.${requested}.enabled.`,
      }], pathname)
    }
    if (!readiness.availableMethods.includes(requested)) {
      return unavailableResponse(method, diagnostics, pathname)
    }
  }

  return null
}

/** Execute a Better Auth handler only after its operation passes the runtime gate. */
export async function withAuthRequestReadiness(
  request: Request,
  handler: () => Promise<Response>,
  options: RuntimeAuthReadinessOptions = {},
): Promise<Response> {
  const response = await getAuthReadinessResponse(request, options)
  return response ?? handler()
}
