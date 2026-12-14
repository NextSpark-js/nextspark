/**
 * /llms-full.txt (#725): the blog as text for assistants and answer engines, rendered on the server (no client JavaScript).
 *
 * Same visibility rule as the sitemap and the public pages: `status = 'published'` and a `publishedAt` that has come or is
 * empty. Like the sitemap it opens with `connection()`, so the build reads nothing; the read itself is cached (tag
 * `entity:posts`, which core expires on every write of a post), and a CDN may cache the response for an hour.
 */
import { connection } from 'next/server'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url'
import { buildLlmsFullTxt } from '@/lib/llms'
import { getLlmsPosts } from '@/lib/public-posts'
import { SITE_NAME, siteDescription } from '@/lib/site'

export async function GET() {
  await connection()
  const [posts, t] = await Promise.all([getLlmsPosts(), getPublicTranslations('blog')])
  const body = buildLlmsFullTxt({
    name: SITE_NAME,
    description: siteDescription(t('publicFeed.subtitle')),
    posts,
    origin: resolveAppUrl().replace(/\/+$/, ''),
    basePath: (process.env.__NEXT_ROUTER_BASEPATH || '').replace(/\/+$/, ''),
  })
  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  })
}
