import { Suspense } from 'react'
import Link from 'next/link'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { SkeletonLandingPage } from '@nextsparkjs/core/components/ui/skeleton-public'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { APP_NAME } from '@nextsparkjs/core/lib/config'
import type { Metadata } from 'next'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getPublicTranslations('home')
  return pageMetadata({ title: t('hero.title', { appName: APP_NAME }), description: t('hero.subtitle'), path: '/' })
}

// The skeleton is scoped to the home page. A loading.tsx in this route group would wrap every public route, the
// catch-all that ends in notFound() included, and Next answers 200 for a not-found that renders behind a boundary
export default function HomePage() {
  return (
    <Suspense fallback={<SkeletonLandingPage />}>
      <HomeContent />
    </Suspense>
  )
}

async function HomeContent() {
  const t = await getPublicTranslations('home')
  const features = [
    { key: 'tasks', title: t('features.items.tasks.title'), description: t('features.items.tasks.description') },
    { key: 'analytics', title: t('features.items.analytics.title'), description: t('features.items.analytics.description') },
    { key: 'teams', title: t('features.items.teams.title'), description: t('features.items.teams.description') },
  ]

  return (
    <div className="flex min-h-screen flex-col" data-cy="home-page">
      {/* Hero Section */}
      <section className="flex flex-col items-center justify-center px-4 py-24 text-center">
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
          {t('hero.title', { appName: APP_NAME })}
        </h1>
        <p className="mt-6 text-lg text-muted-foreground max-w-2xl">
          {t('hero.subtitle')}
        </p>
        <div className="mt-10">
          <Button asChild size="lg">
            <Link href="/dashboard">{t('hero.cta')}</Link>
          </Button>
        </div>
      </section>

      {/* Features Section */}
      <section className="px-4 py-24 bg-muted/50">
        <div className="max-w-6xl mx-auto">
          <h2 className="text-3xl font-bold text-center">{t('features.title')}</h2>
          <p className="mt-4 text-center text-muted-foreground">
            {t('features.subtitle')}
          </p>
          <div className="mt-12 grid gap-6 md:grid-cols-3">
            {features.map((feature) => (
              <div key={feature.key} className="rounded-lg border bg-background p-6">
                <h3 className="font-semibold">{feature.title}</h3>
                <p className="mt-2 text-sm text-muted-foreground">{feature.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
