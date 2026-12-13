import type { SocialLoginMethod } from '../lib/config/types'

/**
 * Authentication provider types
 */
export type AuthProvider = 'email' | SocialLoginMethod
export type AuthProviderWithNull = AuthProvider | null

/**
 * Error code mapping for authentication errors
 */
export type AuthErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'USER_NOT_FOUND'
  | 'EMAIL_NOT_VERIFIED'
  | 'ACCOUNT_LOCKED'
  | 'RATE_LIMITED'
  | 'OAUTH_ERROR'
  | 'NETWORK_ERROR'
  | 'SERVER_ERROR'
  | 'UNKNOWN_ERROR'
  | 'DOMAIN_NOT_ALLOWED'
  | 'SIGNUP_RESTRICTED'
  | 'EMAIL_SEND_FAILED'
  | 'INVALID_EMAIL_OR_PASSWORD'
  | 'INVALID_PASSWORD'
  | 'USER_ALREADY_EXISTS'
  | 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'
  | 'INVALID_TOKEN'
  | 'INVALID_OTP'
  | 'OTP_EXPIRED'
  | 'TOO_MANY_ATTEMPTS'

/**
 * Authentication error with code mapping
 */
export interface AuthError extends Error {
  code?: AuthErrorCode
  /** Seconds to wait, from the `Retry-After` of a 429 (code `RATE_LIMITED`) */
  retryAfter?: number
}

/**
 * Authentication method type (alias for AuthProviderWithNull for backward compatibility)
 */
export type AuthMethod = AuthProviderWithNull