import { cacheLife } from 'next/cache'
import { connection } from 'next/server'

/**
 * A page that reads the database while Next.js prerenders it (`next build`) must not fail the build when the database is not
 * there yet: a Docker image, a CI job and a deploy that migrates after building have none. Such a read is left for request time
 * instead (#724): in the build phase a failed read prints one warning naming the route and the cause, and `connection()` makes
 * Next.js leave the page for request time, so no empty list or error page is baked into the static output. At request time
 * nothing changes: an error is an error, and `null` is returned for the caller to show.
 *
 * A project's own cached read needs both functions (docs/13-performance/05-caching-strategies.md, "A cached read of a project
 * that builds without a database"): `deferWhileBuilding` in the catch of the `'use cache'` function, because a throw inside it
 * fails the build whatever the caller does, and `readOrDefer` in the code that calls it, outside any `'use cache'` function
 * (`connection()` is not allowed inside one).
 *
 * What a page left for request time costs: on the default host it is rendered on each visit, with the cached read behind it (one
 * query per page and process until it expires or a write), and a CDN cannot cache it; on an ISR host it is dynamic, so every
 * request queries, until a build that has a database.
 */
export const inBuildPhase = () => process.env.NEXT_PHASE === 'phase-production-build'

/** The text of the warning that tells a read was left for request time. CI fails a build that has a database if its log has it. */
export const DEFERRED_READ_WARNING = 'the data could not be read while building'

const warned = new Set<string>()

/** One line per route and cause in the build log (a build prerenders a route many times). */
export function warnDeferredRead(route: string, cause: unknown) {
  const text = typeof cause === 'string' ? cause : describeReadError(cause)
  // Next.js rejects a dynamic cached read again when the prerender of the page ends: a consequence, not a cause
  if (text.startsWith('During prerendering, dynamic "use cache" rejects')) return
  const key = `${route}\n${text}`
  if (warned.has(key)) return
  warned.add(key)
  console.warn(`[build] ${route}: ${DEFERRED_READ_WARNING} (${text}); the page is rendered on request, not at build time, until a build that has the data`)
}

/** What a cached read returns, instead of throwing, when it fails while building (a throw inside `'use cache'` fails the build). */
export interface DeferredRead { deferredRead: string }
const isDeferred = (value: unknown): value is DeferredRead => typeof value === 'object' && value !== null && typeof (value as DeferredRead).deferredRead === 'string'

/** The cause of a failed read as one line (a pool error with several addresses is an AggregateError with an empty message). */
export function describeReadError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const inner = (error as Error & { errors?: unknown[] }).errors?.find(item => item instanceof Error) as Error | undefined
  return error.message || inner?.message || error.name
}

/**
 * For the catch of a `'use cache'` function: while building, a failed read is answered with a marker that expires at once,
 * so it is never cached and Next.js leaves the page dynamic; `readOrDefer` turns the marker into the warning and the
 * hand-over to the request. Anywhere else the error is rethrown.
 */
export function deferWhileBuilding(error: unknown): DeferredRead {
  if (!inBuildPhase()) throw error
  cacheLife({ stale: 0, revalidate: 0, expire: 0 })
  return { deferredRead: describeReadError(error) }
}

export async function readOrDefer<T>(route: string, read: () => Promise<T | DeferredRead | null>): Promise<T | null> {
  let cause: unknown
  try {
    const result = await read()
    if (isDeferred(result)) cause = result.deferredRead
    else if (result !== null || !inBuildPhase()) return result
    else cause = 'the read was refused'
  } catch (error) {
    if (!inBuildPhase()) throw error
    cause = error
  }
  warnDeferredRead(route, cause)
  await connection()
  // `connection()` ends the prerender of the page; it only returns where there is no prerender to end
  throw cause instanceof Error ? cause : new Error(String(cause))
}
