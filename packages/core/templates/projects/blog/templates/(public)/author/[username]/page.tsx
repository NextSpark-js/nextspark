/**
 * Author Profile Page
 *
 * A server component (#725): the profile and the author's posts are read here, so the HTML has the `<h1>`, the bio and
 * a link to every post, and a `Person` JSON-LD. A username with no author is answered here ("Author not found", HTTP 200
 * as for any missing one-segment page, #581).
 */
import Link from 'next/link'
import { JsonLd } from '@nextsparkjs/core/lib/seo/json-ld'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url'
import { AuthorProfile } from '@/components/public/AuthorProfile'
import { authorJsonLd } from '@/lib/json-ld'
import { getAuthorProfile } from '@/lib/public-posts'

interface PageProps {
  params: Promise<{ username: string }>
}

export default async function AuthorPage({ params }: PageProps) {
  const { username } = await params
  const [t, profile] = await Promise.all([getPublicTranslations('blog'), getAuthorProfile(username)])
  if (profile) {
    return (
      <>
        <JsonLd
          data={authorJsonLd({
            author: profile.author,
            origin: resolveAppUrl().replace(/\/+$/, ''),
            basePath: (process.env.__NEXT_ROUTER_BASEPATH || '').replace(/\/+$/, ''),
          })}
        />
        <AuthorProfile profile={profile} t={t} />
      </>
    )
  }
  return (
    <div className="max-w-4xl mx-auto">
      <div className="text-center py-16">
        <h2 className="text-2xl font-bold mb-2">{t('author.notFound')}</h2>
        <p className="text-muted-foreground mb-6">{t('author.notFoundDescription')}</p>
        <Link
          href="/"
          className="inline-block px-6 py-3 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
        >
          {t('backToHome')}
        </Link>
      </div>
    </div>
  )
}
