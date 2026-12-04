/**
 * Better Auth Plugin: profile input
 *
 * Every Better Auth route that writes the name or the avatar from the request body (`/update-user`, `/sign-up/email`,
 * a first email-code or sign-in-link sign-in) gets the limits of `PATCH /api/v1/users/:id` (lib/users/schema) before
 * it runs: the names go into the session cookie, so an unbounded one would make every request of that user too large
 * to serve. The avatar may only be an image of this app (a path, or a URL on its own origin): an outside URL would be
 * loaded by the browser of everyone who sees the user. Checked before the route, so a sign-up answers the same for an
 * address that has an account and one that has not.
 */

import { APIError, type BetterAuthPlugin } from 'better-auth'
import { avatarImageSchema, updateProfileSchema } from '../users/schema'
import { resolveAppUrl, resolveBaseUrl } from '../utils/base-url'

const NAME_FIELDS = ['firstName', 'lastName', 'name'] as const
const FIELDS = [...NAME_FIELDS, 'image'] as const

/** Only the upper bounds of the profile schema: Better Auth and the sign-up forms decide what an empty name means. */
const nameLimit = (field: (typeof NAME_FIELDS)[number]) => updateProfileSchema.shape[field].unwrap().maxLength ?? Infinity

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/** null or '' (no avatar), a path of this app, or a URL on the app's own origin. */
export function isOwnAvatar(value: unknown): boolean {
  if (value === null || value === '') return true
  if (typeof value !== 'string' || !avatarImageSchema.safeParse(value).success) return false
  if (value.startsWith('/')) return true
  const origin = originOf(value)
  return origin !== null && (origin === originOf(resolveAppUrl()) || origin === originOf(resolveBaseUrl()))
}

/** The first problem with the profile fields of a request body, or null. */
export function profileInputProblem(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const fields = body as Record<string, unknown>
  for (const field of NAME_FIELDS) {
    const value = fields[field]
    if (value === undefined || value === null) continue
    if (typeof value !== 'string') return `${field} must be text`
    if (value.length > nameLimit(field)) return `${field} must be at most ${nameLimit(field)} characters`
  }
  if (fields.image !== undefined && !isOwnAvatar(fields.image)) return 'image must be an image of this app'
  return null
}

export const profileInputPlugin = (): BetterAuthPlugin => ({
  id: 'profile-input',
  hooks: {
    before: [
      {
        matcher: (ctx) => {
          const body = ctx.body as Record<string, unknown> | undefined
          return typeof body === 'object' && body !== null && FIELDS.some((field) => field in body)
        },
        handler: async (ctx) => {
          const problem = profileInputProblem(ctx.body)
          if (problem) throw new APIError('BAD_REQUEST', { code: 'INVALID_PROFILE_FIELD', message: problem })
        },
      },
    ],
  },
})
