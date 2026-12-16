/**
 * Core's default home, `/`: a project with no home page of its own goes to the dashboard (#724).
 *
 * A Route Handler, not a page that calls redirect(): a page is prerendered and its redirect only reaches a browser with
 * JavaScript, with a 200 and a year of cache for everyone else. Here the answer is a 307 for any client. A project
 * with a page of its own at `/` (in any route group) replaces this route when `nextspark prepare` plans the app
 * (`yieldsToUrl` in the route manifest). The redirect is temporary, so a browser never keeps it for a project that adds
 * its home later. The query string is kept and the Location carries the basePath. An anonymous visitor is sent on to
 * the login by the proxy's check for /dashboard, with its callbackUrl.
 */
import { withBasePath } from '@nextsparkjs/core/lib/base-path'

export function GET(request: Request) {
  const { search } = new URL(request.url)
  return new Response(null, { status: 307, headers: { Location: `${withBasePath('/dashboard')}${search}` } })
}

export const HEAD = GET
