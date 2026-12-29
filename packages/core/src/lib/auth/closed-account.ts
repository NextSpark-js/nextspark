/**
 * An account that may not use the app: suspended (lib/auth/suspension.ts), or deleted. A deleted account keeps its row,
 * with the email UserService.deleteAccount gives it, and a sign-in that was under way during the deletion can save a
 * session after it. Core refuses the sessions and API keys of both; the routes of Better Auth
 * itself (`/api/auth/*`) do not ask. No imports: the proxy uses it.
 */
export function isClosedAccount(user: { id?: unknown; email?: unknown; role?: unknown }): boolean {
  return user.role === 'suspended' || user.email === `deleted+${user.id}@deleted.invalid`
}
