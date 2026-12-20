/**
 * Auth Context - AsyncLocalStorage for signup flow context
 *
 * This module provides a way to pass context from the signup route
 * to the Better Auth afterUserCreate hook, allowing us to skip
 * team creation when a user is being created via invitation.
 *
 * Why AsyncLocalStorage?
 * - Better Auth hooks don't receive custom parameters
 * - We need to communicate between the route handler and the hook
 * - AsyncLocalStorage provides request-scoped context in Node.js
 */

import { AsyncLocalStorage } from 'async_hooks'

/**
 * Context passed during signup operations
 */
export interface SignupContext {
  /**
   * If true, skip automatic team creation in afterUserCreate hook.
   * Used when user is being created via invitation flow.
   */
  skipTeamCreation?: boolean

  /**
   * The team ID the user is being invited to.
   * Used for tracking/logging purposes.
   */
  invitedTeamId?: string

  /**
   * If true, the flow already proved the new account's address (signup-with-invite
   * validated the invitation token): the account is created verified and the
   * sign-up sends no verification email. One flag for both, so an account is never
   * left unverified without the email that verifies it.
   */
  emailVerified?: boolean

  /**
   * If true, this is the first user in single-tenant mode.
   * Should create the global work team.
   */
  isFirstUserSingleTenant?: boolean

  /**
   * Optional signup intent for the current request. The user.create hook maps it
   * to an initial team role via AUTH_CONFIG.signupIntent.
   */
  signupIntent?: string
}

/**
 * AsyncLocalStorage instance for signup context
 *
 * Usage in route handler:
 * ```typescript
 * import { signupContextStorage } from './auth-context'
 *
 * await signupContextStorage.run({ skipTeamCreation: true }, async () => {
 *   // Create user via Better Auth
 *   await auth.signUp(...)
 * })
 * ```
 *
 * Usage in afterUserCreate hook:
 * ```typescript
 * import { signupContextStorage } from './auth-context'
 *
 * const context = signupContextStorage.getStore()
 * if (context?.skipTeamCreation) {
 *   return // Skip team creation
 * }
 * ```
 */
export const signupContextStorage = new AsyncLocalStorage<SignupContext>()

/**
 * Helper to get current signup context
 * Returns undefined if not within a signupContextStorage.run() call
 */
export function getSignupContext(): SignupContext | undefined {
  return signupContextStorage.getStore()
}

/**
 * Helper to check if team creation should be skipped
 */
export function shouldSkipTeamCreation(): boolean {
  const context = getSignupContext()
  return context?.skipTeamCreation === true
}

/**
 * Helper to run code within a signup context
 */
export async function withSignupContext<T>(
  context: SignupContext,
  fn: () => Promise<T>
): Promise<T> {
  return signupContextStorage.run(context, fn)
}
