import type { MetadataRoute } from 'next'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url'

/** Each area is blocked by itself (`/api$`), its subpaths (`/api/`) and its query URLs (`/api?`), so `/apiary` stays crawlable. */
const DISALLOWED = ['/dashboard', '/superadmin', '/devtools', '/api']

/**
 * Uploads served by the `local` storage driver live under `/api/`, and a page's `og:image` and images point at them: a
 * crawler that honors robots.txt must be able to fetch them (#725). The longer rule wins over `/api/`.
 */
const ALLOWED_UNDER_API = '/api/v1/media/files/'

/**
 * The `robots()` of /robots.txt: public pages are crawlable, the authenticated areas and the API are not,
 * and the sitemap is advertised with its absolute URL, base path included (#273). The generated host composes the
 * route with `{ sitemap: false }` when nextspark.config.ts sets `sitemap.enabled: false`.
 */
export function createRobotsRoute({ sitemap = true }: { sitemap?: boolean } = {}) {
  return function robots(): MetadataRoute.Robots {
    const origin = resolveAppUrl().replace(/\/+$/, '')
    return {
      rules: {
        userAgent: '*',
        allow: [withBasePath('/'), withBasePath(ALLOWED_UNDER_API)],
        disallow: DISALLOWED.flatMap(path => ['$', '/', '?'].map(end => `${withBasePath(path)}${end}`)),
      },
      ...(sitemap ? { sitemap: `${origin}${withBasePath('/sitemap.xml')}` } : {}),
    }
  }
}
