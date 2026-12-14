/**
 * Blog Public Layout
 *
 * Clean, minimal layout for the public-facing blog.
 * Uses custom BlogNavbar and BlogFooter components.
 *
 * A server component: the navbar and the footer are client components of their own, and the copyright year is read on
 * the server (cached), so the layout renders into the prerendered HTML of every public page (#493).
 */

import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { FEED_PATH } from '@/lib/feed'
import { BlogNavbar } from '@/components/public/BlogNavbar'
import { BlogFooter } from '@/components/public/BlogFooter'
import { CopyrightYear } from '@/components/public/CopyrightYear'
import { SITE_NAME } from '@/lib/site'

interface BlogLayoutProps {
  children: React.ReactNode
}

// Navigation links for the public blog
const NAV_LINKS = [
  { name: 'Authors', href: '/authors' }
]

export default async function BlogLayout({ children }: BlogLayoutProps) {
  const t = await getPublicTranslations('blog')
  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Feed discovery (#721): a <link> in a server component is hoisted into <head>; the pages' own `alternates` metadata would replace one set here */}
      <link rel="alternate" type="application/rss+xml" title={SITE_NAME} href={withBasePath(FEED_PATH)} />

      {/* Navigation */}
      <BlogNavbar
        blogTitle={SITE_NAME}
        navLinks={NAV_LINKS}
      />

      {/* Main Content */}
      <main className="flex-1 container mx-auto px-4 py-8">
        {children}
      </main>

      {/* Footer */}
      <BlogFooter
        blogTitle={SITE_NAME}
        authorName={SITE_NAME}
        showNewsletter={false}
        description={t('footer.description')}
        labels={{
          quickLinks: t('footer.quickLinks'),
          home: t('footer.home'),
          allPosts: t('footer.allPosts'),
          dashboard: t('footer.dashboard'),
          connect: t('footer.connect'),
          rights: t('footer.rights'),
          madeWith: t('footer.madeWith'),
          by: t('footer.by'),
        }}
        year={<CopyrightYear />}
      />
    </div>
  )
}
