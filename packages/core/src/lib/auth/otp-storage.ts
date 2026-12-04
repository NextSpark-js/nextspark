/**
 * How the email OTP plugin stores a code in the `verification` table: encrypted with the server secret (Better Auth's
 * own symmetric encryption, the same as `storeOTP: 'encrypted'`, so `nextspark auth:otp` reads it with that secret).
 * A value that does not decrypt (a plain code stored before the upgrade, or one encrypted with a secret the app no longer
 * has) reads as a fresh random value that no submitted code equals, instead of failing the request. Better Auth's
 * `resendStrategy: 'reuse'` would send that value, so it stays unset.
 */

import type { symmetricEncrypt } from 'better-auth/crypto'

export type OtpSecretKey = Parameters<typeof symmetricEncrypt>[0]['key']

// Loaded on first use: the module is ESM-only, and nothing needs it before a code is sent or checked
const crypto = () => import('better-auth/crypto')

export function encryptedOtpStorage(key: () => Promise<OtpSecretKey>) {
  return {
    encrypt: async (otp: string) => (await crypto()).symmetricEncrypt({ key: await key(), data: otp }),
    decrypt: async (stored: string) => {
      try {
        return await (await crypto()).symmetricDecrypt({ key: await key(), data: stored })
      } catch {
        return `unreadable-${globalThis.crypto.randomUUID()}`
      }
    },
  }
}
