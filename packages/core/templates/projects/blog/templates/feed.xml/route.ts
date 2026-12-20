/**
 * /feed.xml (#721): the RSS feed of the published posts, rendered on the server (no client JavaScript).
 *
 * Same visibility rule as the sitemap and the public pages: `status = 'published'` and a `publishedAt` that has come or is
 * empty. Like the sitemap, it opens with `connection()`, so the build reads nothing; the read itself is cached (tag
 * `entity:posts`, which core expires on every write of a post), and the response may be cached by a CDN for an hour.
 */
import { connection } from 'next/server'
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url'
import { buildFeed } from '@/lib/feed'
import { getFeedPosts } from '@/lib/public-posts'
import { SITE_NAME } from '@/lib/site'

export async function GET() {
  await connection()
  const posts = await getFeedPosts()
  const body = buildFeed({
    posts,
    title: SITE_NAME,
    origin: resolveAppUrl().replace(/\/+$/, ''),
    basePath: (process.env.__NEXT_ROUTER_BASEPATH || '').replace(/\/+$/, ''),
  })
  return new Response(body, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  })
}
