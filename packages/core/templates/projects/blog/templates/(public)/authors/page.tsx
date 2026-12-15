/**
 * Authors List Page
 *
 * Public page listing the blog's authors, rendered on the server (#725): the heading and a link to every author are in
 * the HTML. The list is the same read the authors API answers, cached with the posts.
 */
import type { Metadata } from 'next'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { AuthorsList } from '@/components/public/AuthorsList'
import { getAuthorsList } from '@/lib/public-posts'
import { readOrDefer } from '@nextsparkjs/core/lib/build-phase-read'
import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'

// Renders in its place in the HTML (#724): the layouts put no boundary around the page (it reads no request data)
renderInPlace('/authors')
// A read left for request time (a build with no database, lib/build-phase-read) blocks the route, which Next.js accepts only with `instant = false`
export const instant = false

export async function generateMetadata(): Promise<Metadata> {
  const t = await getPublicTranslations('blog')
  return pageMetadata({ title: t('authors.title'), description: t('authors.subtitle'), path: '/authors' })
}

export default async function AuthorsPage() {
  const [t, authors] = await Promise.all([getPublicTranslations('blog'), readOrDefer('/authors', () => getAuthorsList())])
  return (
    <div className="max-w-4xl mx-auto">
      <section className="py-12 border-b border-border">
        <h1 className="font-serif text-3xl md:text-4xl font-bold mb-4">{t('authors.title')}</h1>
        <p className="text-lg text-muted-foreground">{t('authors.subtitle')}</p>
      </section>
      <AuthorsList authors={authors!} emptyText={t('authors.empty')} postLabel={t('authors.post')} postsLabel={t('authors.posts')} />
    </div>
  )
}
