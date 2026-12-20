/**
 * Production sign-in readiness
 *
 * NextSpark projects default to passwordless sign-in (email one-time code +
 * Google OAuth). Neither path works in production without a provider:
 * - Resend (RESEND_API_KEY + EMAIL_FROM) delivers the sign-in code.
 *   Without it, emails only print to the dev server log.
 * - Google OAuth (GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET) is optional.
 *
 * The wizard no longer asks for these during project creation: every run is
 * generated LOCAL-ONLY and the final next steps list what to set (below).
 * The credentials writer (`../generators/production-sign-in-env.js`) still
 * accepts a configured result for callers that build one themselves.
 * Password login is never a substitute: it is not an automatic production
 * fallback (#202).
 */


export interface ResendCredentials {
  apiKey: string
  fromEmail: string
}

export interface GoogleCredentials {
  clientId: string
  clientSecret: string
}

/** `postponed: false` with resend required (google optional alongside it). */
interface ConfiguredWithResend {
  resend: ResendCredentials
  google?: GoogleCredentials
}

/** `postponed: false` with only google (no resend). */
interface ConfiguredWithGoogleOnly {
  resend?: undefined
  google: GoogleCredentials
}

/**
 * Result of the production sign-in step — a discriminated union so the two
 * states this type must never represent (a "configured" result with no
 * provider, or a "postponed" result carrying credentials) cannot be built
 * as an object literal: `postponed: true` allows no `resend`/`google` at
 * all, and `postponed: false` requires at least one of them.
 *
 * `ProductionSignInResult` is still a public type, though — a direct call
 * (`generateProject(config, result)`), a test, or a future flag can still
 * construct or receive one this module did not build itself (typically via
 * an `as`/`any` cast, since the union above rejects the bad shapes at
 * compile time for anyone who doesn't cast around it). For that reason
 * `assertProductionSignInResultConsistent` below is a runtime backstop:
 * both `writeProductionSignInEnv` and `describeProductionSignInReadiness`
 * call it before doing anything else with a `ProductionSignInResult` they
 * receive as a parameter.
 */
export type ProductionSignInResult =
  | { postponed: true; resend?: undefined; google?: undefined }
  | ({ postponed: false } & (ConfiguredWithResend | ConfiguredWithGoogleOnly))

/**
 * Throws unless `result` is internally consistent (see the type doc above).
 * The message names only the shape problem, never any credential value —
 * there is nothing else to name, since inconsistency is about which fields
 * are present/absent, not what they contain.
 */
export function assertProductionSignInResultConsistent(result: ProductionSignInResult): void {
  const hasProvider = Boolean(result.resend) || Boolean(result.google)
  if (result.postponed && hasProvider) {
    throw new Error(
      'Invalid ProductionSignInResult: postponed is true but a provider (resend or google) is also present.'
    )
  }
  if (!result.postponed && !hasProvider) {
    throw new Error(
      'Invalid ProductionSignInResult: postponed is false but no provider (resend or google) is present.'
    )
  }
}


/** The result used whenever this step is skipped: `--yes`, quick mode, or a preset run. */
export function getDefaultProductionSignIn(): ProductionSignInResult {
  return { postponed: true }
}

/**
 * Plain-text lines summarizing production sign-in readiness for the
 * wizard's final "next steps" output. Pure and secret-free: it only reads
 * `postponed`/which providers are present, never `apiKey`/`clientSecret`
 * values, so it is safe to print as-is.
 *
 * Throws via `assertProductionSignInResultConsistent` on an inconsistent
 * `result` rather than ever printing "configured" for a result with no
 * provider (or "LOCAL-ONLY" for one that actually has credentials).
 */
export function describeProductionSignInReadiness(result: ProductionSignInResult): string[] {
  assertProductionSignInResultConsistent(result)

  if (result.postponed) {
    return [
      'Sign-in: LOCAL-ONLY — no production provider configured yet.',
      'Set RESEND_API_KEY + EMAIL_FROM and/or GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET in .env,',
      'or declare runtime injection with NEXTSPARK_AUTH_RUNTIME_ONLY=email,google before deploying.',
    ]
  }

  const configured: string[] = []
  if (result.resend) configured.push('Resend')
  if (result.google) configured.push('Google OAuth')

  return [`Sign-in: production provider configured (${configured.join(', ')}).`]
}
