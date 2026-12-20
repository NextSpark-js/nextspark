/**
 * Posts of a category (Blog Theme)
 *
 * A server component with no client code: the category and its public posts are read with cached functions
 * (lib/public-posts.ts, the same published rule as the feed and the sitemap: a draft, or a post whose date has not come, is
 * not listed), and the part that awaits `params` is behind its own Suspense boundary like the post page. A slug no category
 * has is a not-found.
 */
import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getPublicLocale, getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { PostList } from '@/components/public/PostList'
import { getCategoryPosts } from '@/lib/public-posts'

interface PageProps {
  params: Promise<{ slug: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const [t, category] = await Promise.all([getPublicTranslations('blog'), getCategoryPosts(slug)])
  if (!category) return { title: t('category.notFound'), robots: { index: false } }
  const title = t('category.title', { category: category.name })
  return pageMetadata({ title, description: title, path: `/category/${encodeURIComponent(slug)}` })
}

export default function CategoryPage({ params }: PageProps) {
  return (
    <Suspense fallback={null}>
      <Category params={params} />
    </Suspense>
  )
}

async function Category({ params }: PageProps) {
  const { slug } = await params
  const category = await getCategoryPosts(slug)
  if (!category) notFound()
  const [t, locale] = await Promise.all([getPublicTranslations('blog'), getPublicLocale()])

  return (
    <div className="max-w-4xl mx-auto">
      <section className="py-12 border-b border-border">
        <h1 className="font-serif text-3xl md:text-4xl font-bold" data-cy="category-title">{t('category.title', { category: category.name })}</h1>
      </section>
      {category.posts.length ? (
        <PostList posts={category.posts} locale={locale} />
      ) : (
        <p className="py-12 text-muted-foreground" data-cy="category-empty">{t('category.noResults')}</p>
      )}
    </div>
  )
}
