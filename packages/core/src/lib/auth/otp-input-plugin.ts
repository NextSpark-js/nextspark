/**
 * Better Auth Plugin: email code input
 *
 * Every Better Auth route that takes an email code in the body (`/sign-in/email-otp`, `/email-otp/verify-email`,
 * `/email-otp/reset-password`, `/email-otp/check-verification-otp`, `/email-otp/change-email`,
 * `/email-otp/request-email-change`, and any later one) answers the code check's own 400 `INVALID_OTP` before it runs
 * when the code is not exactly `otpLength` digits, the only codes core issues (random or NEXTSPARK_E2E_FIXED_OTP).
 * An empty or malformed code is then never compared with a stored one.
 */

import { APIError, type BetterAuthPlugin } from 'better-auth'

export function isWellFormedOtp(value: unknown, otpLength: number): boolean {
  return typeof value === 'string' && value.length === otpLength && /^[0-9]+$/.test(value)
}

export const otpInputPlugin = (otpLength: number): BetterAuthPlugin => ({
  id: 'otp-input',
  hooks: {
    before: [
      {
        matcher: (ctx) => {
          const body = ctx.body as Record<string, unknown> | undefined
          return typeof body === 'object' && body !== null && 'otp' in body
        },
        handler: async (ctx) => {
          if (!isWellFormedOtp((ctx.body as { otp?: unknown } | undefined)?.otp, otpLength)) {
            throw new APIError('BAD_REQUEST', { code: 'INVALID_OTP', message: 'Invalid OTP' })
          }
        },
      },
    ],
  },
})
