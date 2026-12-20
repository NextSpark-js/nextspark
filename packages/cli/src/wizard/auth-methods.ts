import type { AuthConfig } from './types.js'

/** The login methods an auth answer asks for, in the order `auth.methods` lists them (the first email method is the form shown first). */
export function authMethods(auth: Pick<AuthConfig, 'emailOtp' | 'emailPassword' | 'googleOAuth'>): string[] {
  return [
    ...(auth.emailOtp ? ['email-otp'] : []),
    ...(auth.emailPassword ? ['email-password'] : []),
    ...(auth.googleOAuth ? ['google'] : []),
  ]
}
