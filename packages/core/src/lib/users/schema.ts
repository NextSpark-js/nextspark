/**
 * Users - Zod Validation Schemas
 *
 * The profile fields a user may change on their own account. `PATCH /api/v1/users/:id` and the `updateProfile` /
 * `updateAvatar` Server Actions parse their input with these, so a value is accepted or refused the same way on
 * every path (the avatar: isOwnAvatar).
 *
 * @module core/lib/users/schema
 */

import * as z from 'zod'
import { resolveAppUrl, resolveBaseUrl } from '../utils/base-url'
import { selectStorageDriver } from '../media/storage'

const isTimezone = (value: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export const updateProfileSchema = z.object({
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().max(100).optional(),
  name: z.string().min(1).max(200).optional(),
  // A language tag such as "en" or "pt-BR"
  language: z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'Invalid language').optional(),
  // ISO 3166-1 alpha-2, as the country select stores it
  country: z.string().regex(/^[A-Za-z]{2}$/, 'Invalid country code').optional(),
  timezone: z.string().max(64).refine(isTimezone, 'Invalid timezone').optional(),
})

/** An avatar is an http(s) URL or a path on this app (`/uploads/a.png`); `//host/x` (protocol-relative) is not a path */
export const avatarImageSchema = z
  .string()
  .max(2048)
  .refine(
    (value) => {
      if (/[\u0000-\u001F\u007F]/.test(value)) return false // browsers drop tab and newline: "/\t/host" is "//host"
      if (!value.startsWith('/')) return z.url({ protocol: /^https?$/ }).safeParse(value).success
      // a path stays on this app: resolved against a fixed origin it must keep it ("//host", "/\\host" do not)
      try {
        return new URL(value, 'http://app.invalid').origin === 'http://app.invalid'
      } catch {
        return false // not a URL at all ("//[")
      }
    },
    'Invalid image URL format'
  )

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * The avatar a user, or an admin for them, may write on every path (Better Auth's routes, the `updateAvatar` action,
 * `POST /api/v1/users`): null or '' (no avatar), a path of this app, a URL on the app's own origin
 * (`NEXT_PUBLIC_APP_URL` or `BETTER_AUTH_URL`), or a URL the configured media storage driver returns for its own
 * objects (its S3 bucket or public URL, its Vercel Blob store; `ownsUrl`). The picture an OAuth provider gives at
 * sign-in is stored by Better Auth itself and never passes through here.
 */
export function isOwnAvatar(value: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  if (value === null || value === '') return true
  if (typeof value !== 'string' || !avatarImageSchema.safeParse(value).success) return false
  if (value.startsWith('/')) return true
  const origin = originOf(value)
  if (origin !== null && (origin === originOf(resolveAppUrl()) || origin === originOf(resolveBaseUrl()))) return true
  return selectStorageDriver(env).driver?.ownsUrl(value) ?? false
}

/** avatarImageSchema limited to what isOwnAvatar accepts. */
export const ownAvatarImageSchema = avatarImageSchema.refine((value) => isOwnAvatar(value), 'The avatar must be an image of this app or of its media storage')

export type UpdateProfileSchema = z.infer<typeof updateProfileSchema>
