/**
 * Authors List Page
 *
 * Public page listing all blog authors. The heading is rendered on the server (in the prerendered HTML, no client
 * translation code); the grid is a client component that fetches the list.
 */

import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { AuthorsList } from '@/components/public/AuthorsList'

export default async function AuthorsPage() {
  const t = await getPublicTranslations('blog')
  return (
    <div className="max-w-4xl mx-auto">
      <section className="py-12 border-b border-border">
        <h1 className="font-serif text-3xl md:text-4xl font-bold mb-4">{t('authors.title')}</h1>
        <p className="text-lg text-muted-foreground">{t('authors.subtitle')}</p>
      </section>
      <AuthorsList loadingText={t('authors.loading')} />
    </div>
  )
}
