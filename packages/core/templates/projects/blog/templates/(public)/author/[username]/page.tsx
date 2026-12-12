/**
 * Author Profile Page
 *
 * A server component: the layout already looks the author up for the `<title>`, and the page uses the same read, so a
 * username with no author is answered here ("Author not found", HTTP 200 as for any missing one-segment page, #581)
 * without the browser asking the API for it. A known author gets the client profile, which fetches the posts.
 */
import Link from 'next/link'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { AuthorProfile } from '@/components/public/AuthorProfile'
import { getAuthorName } from '@/lib/public-posts'

interface PageProps {
  params: Promise<{ username: string }>
}

export default async function AuthorPage({ params }: PageProps) {
  const { username } = await params
  const [t, name] = await Promise.all([getPublicTranslations('blog'), getAuthorName(username)])
  if (name) {
    return (
      <AuthorProfile
        username={username}
        name={name}
        loadingText={t('author.loading')}
        // the counts are formatted in the browser, once the profile is fetched: the templates keep their `{count}`
        postsCountText={t.raw('author.postsCount') as string}
        postsCountSingularText={t.raw('author.postsCountSingular') as string}
        postsByText={t('author.postsBy', { name })}
        noPostsText={t('author.noPosts')}
        minReadLabel={t('meta.minRead')}
      />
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
