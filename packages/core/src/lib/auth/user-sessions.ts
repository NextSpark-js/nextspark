/**
 * The signed-in sessions of a user, for the Security settings page (#711).
 *
 * Better Auth's own `/list-sessions` refuses a session older than `session.freshAge` (a day by default) and includes
 * each session's `token` (the session cookie's value). So the page does not use it: the routes under
 * `/api/v1/users/me/sessions` read the user's own rows of the `session` table without `token`, and revoke through
 * `auth.api.revokeSession` / `revokeOtherSessions` (which read the authoritative session, with no freshness rule).
 */
import { queryWithRLS, queryOneWithRLS } from '../db'
import { AUTH_CONFIG } from '../config'
import { resolveSessionConfig } from './session-config'

/** More sessions than this are not listed (a client that signs in on every request would otherwise grow the page). */
export const MAX_LISTED_SESSIONS = 50

export interface UserSessionSummary {
  /** `session.id`: the handle to revoke one. Not the token. */
  id: string
  /** `'Chrome'`, `'Safari'`, ... or null when the user agent says nothing recognizable. */
  browser: string | null
  /** `'macOS'`, `'Windows'`, ... or null. */
  os: string | null
  ipAddress: string | null
  /** When this device signed in (ISO 8601). */
  createdAt: string
  /** The session of this request. */
  current: boolean
}

/**
 * A device label from a User-Agent: order matters (Edge and Opera say "Chrome", Chrome says "Safari", iPhones say
 * "Mac OS X"). A rough label for a person to recognize a device by, not an identification.
 */
export function parseUserAgent(userAgent: string | null | undefined): { browser: string | null; os: string | null } {
  const ua = userAgent ?? ''
  const browser = /Edg(?:e|A|iOS)?\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) && /Version\//.test(ua) ? 'Safari'
    : null
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux|X11/.test(ua) ? 'Linux'
    : null
  return { browser, os }
}

/** The user's unexpired sessions, newest first. Never selects `token`. */
export async function listUserSessions(userId: string, currentSessionId: string | undefined): Promise<UserSessionSummary[]> {
  // "userId" is filtered by hand: the policy lets a superadmin or developer read every row
  const rows = await queryWithRLS<{ id: string; ipAddress: string | null; userAgent: string | null; createdAt: Date | string }>(
    `SELECT id, "ipAddress", "userAgent", "createdAt" FROM "session"
      WHERE "userId" = $1 AND "expiresAt" > now()
      ORDER BY "createdAt" DESC
      LIMIT ${MAX_LISTED_SESSIONS}`,
    [userId],
    userId,
  )
  return rows.map(row => ({
    id: row.id,
    ...parseUserAgent(row.userAgent),
    ipAddress: row.ipAddress,
    createdAt: new Date(row.createdAt).toISOString(),
    current: row.id === currentSessionId,
  }))
}

/** The token of one of the user's own sessions, or null when `sessionId` is not theirs (or does not exist). */
export async function findUserSessionToken(userId: string, sessionId: string): Promise<string | null> {
  const row = await queryOneWithRLS<{ token: string }>(
    `SELECT token FROM "session" WHERE id = $1 AND "userId" = $2 AND "expiresAt" > now()`,
    [sessionId, userId],
    userId,
  )
  return row?.token ?? null
}

/**
 * How long a signed-out device can keep working, in minutes: Better Auth keeps a signed cookie cache of the session
 * for `session.cookieCache.maxAge`, and a revoked session is believed until it expires. 0 when the cache is off.
 */
export function cookieCacheMinutes(): number {
  const { cookieCache } = resolveSessionConfig(AUTH_CONFIG)
  return cookieCache.enabled ? Math.ceil(cookieCache.maxAge / 60) : 0
}
