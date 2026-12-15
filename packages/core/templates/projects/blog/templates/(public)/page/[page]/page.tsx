/**
 * Page N of the post list (`/page/2`, #725): older posts with real links, for crawlers and for visitors without
 * JavaScript. `/page/1` is the home's content with the home as its canonical (a redirect from inside the Suspense
 * boundary would be sent after the response started), and a page past the last one is a not-found. It renders in place, like the
 * post page (Cache Components).
 */
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { PostFeed, lastPage, pagePath } from '@/components/public/PostFeed'
import { getPublishedPostsPage, getStaticPageNumbers } from '@/lib/public-posts'
import { readOrDefer } from '@nextsparkjs/core/lib/build-phase-read'
import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'
import { siteDescription } from '@/lib/site'

interface PageProps {
  params: Promise<{ page: string }>
}

const parse = (value: string) => (/^[1-9]\d{0,4}$/.test(value) ? Number(value) : null)

// Renders in its place in the HTML (#724): no boundary of the layouts around it, and `generateStaticParams` gives Next.js its params
renderInPlace('/page/[page]')
// A read left for request time (a build with no database, lib/build-phase-read) blocks the route, which Next.js accepts only with `instant = false`
export const instant = false

export async function generateStaticParams() {
  return (await getStaticPageNumbers()).map(page => ({ page: String(page) }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = parse((await params).page)
  if (!page) return { robots: { index: false } }
  const t = await getPublicTranslations('blog')
  // the layout's `%s | name` template adds the name here (it does not reach the home itself)
  if (page === 1) return pageMetadata({ title: t('publicFeed.title'), description: siteDescription(t('publicFeed.subtitle')), path: '/' })
  return pageMetadata({
    title: `${t('publicFeed.title')} - ${t('publicFeed.page', { page })}`,
    description: siteDescription(t('publicFeed.subtitle')),
    path: pagePath(page),
  })
}

export default async function PostsPage({ params }: PageProps) {
  const page = parse((await params).page)
  if (!page) notFound()
  const { posts, total } = (await readOrDefer('/page/[page]', () => getPublishedPostsPage(page)))!
  if (page > lastPage(total)) notFound()
  return <PostFeed page={page} posts={posts} total={total} />
}
