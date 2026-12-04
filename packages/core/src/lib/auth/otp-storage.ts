/**
 * How the email OTP plugin stores a code in the `verification` table: encrypted with the server secret (Better Auth's
 * own symmetric encryption, the same as `storeOTP: 'encrypted'`, so `nextspark auth:otp` reads it with that secret).
 * A value that does not decrypt, such as a plain code stored before the upgrade, reads as no code: it never matches
 * and a new one is sent, instead of failing the request.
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
        return ''
      }
    },
  }
}
