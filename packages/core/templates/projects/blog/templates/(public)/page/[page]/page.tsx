/**
 * Page N of the post list (`/page/2`, #725): older posts with real links, for crawlers and for visitors without
 * JavaScript. `/page/1` is the home, and a page past the last one is a not-found. The part that awaits `params` is behind
 * its own Suspense boundary, like the post page (Cache Components).
 */
import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { PostFeed, lastPage, pagePath } from '@/components/public/PostFeed'
import { getPublishedPostsPage } from '@/lib/public-posts'
import { siteDescription } from '@/lib/site'

interface PageProps {
  params: Promise<{ page: string }>
}

const parse = (value: string) => (/^[1-9]\d{0,4}$/.test(value) ? Number(value) : null)

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = parse((await params).page)
  if (!page || page === 1) return { robots: { index: false } }
  const t = await getPublicTranslations('blog')
  return pageMetadata({
    title: `${t('publicFeed.title')} - ${t('publicFeed.page', { page })}`,
    description: siteDescription(t('publicFeed.subtitle')),
    path: pagePath(page),
  })
}

export default function PostsPage({ params }: PageProps) {
  return (
    <Suspense fallback={null}>
      <Posts params={params} />
    </Suspense>
  )
}

async function Posts({ params }: PageProps) {
  const page = parse((await params).page)
  if (!page) notFound()
  if (page === 1) permanentRedirect(withBasePath('/'))
  const { posts, total } = await getPublishedPostsPage(page)
  if (page > lastPage(total)) notFound()
  return <PostFeed page={page} posts={posts} total={total} />
}
