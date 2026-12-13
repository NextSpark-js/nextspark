/**
 * Messages for the codes the auth API answers with: the registration-policy ones
 * (lib/auth/registration-errors.ts), and for EMAIL_SEND_FAILED (a sign-in code
 * that could not be emailed, lib/auth/code-send.ts), as keys in the `auth` namespace.
 * Kept apart from registration-errors.ts so client code doesn't pull in better-auth.
 */
const KEYS: Record<string, string> = {
  DOMAIN_NOT_ALLOWED: 'registrationErrors.domainNotAllowed',
  SIGNUP_RESTRICTED: 'registrationErrors.signupRestricted',
  SOCIAL_EMAIL_UNVERIFIED: 'registrationErrors.socialEmailUnverified',
  EMAIL_SEND_FAILED: 'emailErrors.sendFailed',
  // Better Auth's own codes (#722), onto texts the forms already have
  INVALID_EMAIL_OR_PASSWORD: 'login.errors.invalidCredentials',
  INVALID_PASSWORD: 'login.errors.invalidCredentials',
  EMAIL_NOT_VERIFIED: 'login.errors.emailNotVerified',
  USER_ALREADY_EXISTS: 'signup.errors.userAlreadyExists',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'signup.errors.userAlreadyExists',
  INVALID_OTP: 'login.errors.otpInvalid',
  OTP_EXPIRED: 'login.errors.otpExpired',
  TOO_MANY_ATTEMPTS: 'login.errors.otpTooMany',
}

/** The key for a sign-in error: by the code Better Auth sent, else by the one the forms branch on. */
export function authErrorKey(error: { rawCode?: string; code?: string } | null | undefined): string | null {
  return registrationErrorKey(error?.rawCode) ?? registrationErrorKey(error?.code)
}

export function registrationErrorKey(code: unknown): string | null {
  return typeof code === 'string' ? KEYS[code.toUpperCase()] ?? null : null
}
