/**
 * Every Better Auth route that takes an email code in the body refuses, before it runs, a code that is not exactly
 * otpLength digits, with the code check's own 400 INVALID_OTP; lib/auth.ts registers the plugin.
 */
import { describe, test, expect } from '@jest/globals'
import { otpInputPlugin, isWellFormedOtp } from '@/core/lib/auth/otp-input-plugin'

describe('otpInputPlugin', () => {
  const [hook] = otpInputPlugin(6).hooks!.before!

  test('matches every body that carries an otp, whatever the route', () => {
    for (const path of ['/sign-in/email-otp', '/email-otp/verify-email', '/email-otp/reset-password', '/email-otp/check-verification-otp', '/email-otp/change-email', '/email-otp/request-email-change']) {
      expect(hook.matcher({ path, body: { email: 'a@b.c', otp: '' } } as never)).toBe(true)
    }
    expect(hook.matcher({ path: '/sign-in/email', body: { email: 'a@b.c', password: 'x' } } as never)).toBe(false)
  })

  test.each([[''], ['12345'], ['1234567'], ['12345a'], [' 23456'], [123456], [null], [['123456']]])('refuses %p with INVALID_OTP', async (otp) => {
    await expect(hook.handler({ path: '/sign-in/email-otp', body: { email: 'a@b.c', otp } } as never)).rejects.toMatchObject({
      status: 'BAD_REQUEST',
      body: expect.objectContaining({ code: 'INVALID_OTP' }),
    })
  })

  test('lets a code of otpLength digits through', async () => {
    await expect(hook.handler({ path: '/sign-in/email-otp', body: { email: 'a@b.c', otp: '012345' } } as never)).resolves.toBeUndefined()
    expect(isWellFormedOtp('12345678', 8)).toBe(true)
    expect(isWellFormedOtp('١٢٣٤٥٦', 6)).toBe(false)
  })
})
