/**
 * Posts with a tag (Blog Theme)
 *
 * Same as the category page: a server component with no client code, the published rule of the feed and the sitemap, and a
 * not-found for a tag no public post has (tags are free text, so there is no list of them to check against).
 */
import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getPublicLocale, getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { PostList } from '@/components/public/PostList'
import { getTagPosts } from '@/lib/public-posts'

interface PageProps {
  params: Promise<{ tag: string }>
}

/** The tag of the URL: a tag with a space or an accent arrives percent-encoded. */
function tagOf(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const tag = tagOf((await params).tag)
  const [t, posts] = await Promise.all([getPublicTranslations('blog'), getTagPosts(tag)])
  if (!posts.length) return { title: t('tag.notFound'), robots: { index: false } }
  const title = t('tag.title', { tag })
  return pageMetadata({ title, description: title, path: `/tag/${encodeURIComponent(tag)}` })
}

export default function TagPage({ params }: PageProps) {
  return (
    <Suspense fallback={null}>
      <Tag params={params} />
    </Suspense>
  )
}

async function Tag({ params }: PageProps) {
  const tag = tagOf((await params).tag)
  const posts = await getTagPosts(tag)
  if (!posts.length) notFound()
  const [t, locale] = await Promise.all([getPublicTranslations('blog'), getPublicLocale()])

  return (
    <div className="max-w-4xl mx-auto">
      <section className="py-12 border-b border-border">
        <h1 className="font-serif text-3xl md:text-4xl font-bold" data-cy="tag-title">{t('tag.title', { tag })}</h1>
      </section>
      <PostList posts={posts} locale={locale} />
    </div>
  )
}
