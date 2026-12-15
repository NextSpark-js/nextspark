/**
 * Blog Home Page
 *
 * Rendered on the server (#725): the latest posts, with the featured one first, are in the HTML with real links, and
 * older posts are reached by URL (`/page/2`), not by a button that fetches. The page is static (the read is cached, tag
 * `entity:posts`) and sends no JavaScript of its own.
 */
import type { Metadata } from 'next'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { PostFeed } from '@/components/public/PostFeed'
import { getPublishedPostsPage } from '@/lib/public-posts'
import { readOrDefer } from '@nextsparkjs/core/lib/build-phase-read'
import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'
import { homeTitle, siteDescription } from '@/lib/site'

// Renders in its place in the HTML (#724): the layouts put no boundary around the page (it reads no request data)
renderInPlace('/')
// A read left for request time (a build with no database, lib/build-phase-read) blocks the route, which Next.js accepts only with `instant = false`
export const instant = false

export async function generateMetadata(): Promise<Metadata> {
  const t = await getPublicTranslations('blog')
  return pageMetadata({ title: homeTitle(t('publicFeed.title')), description: siteDescription(t('publicFeed.subtitle')), path: '/' })
}

export default async function BlogHomePage() {
  // while building without a database the page is left for its first request (a failed read is never baked in)
  const { posts, total } = (await readOrDefer('/', () => getPublishedPostsPage(1)))!
  return <PostFeed page={1} posts={posts} total={total} />
}
