/**
 * Author page layout: it only gives the (client) page a `<title>` with the author's name, read on the server, so the
 * page sends no JavaScript for it. The page itself fetches the profile in the browser.
 */
import type { Metadata } from 'next'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { getAuthorName } from '@/lib/public-posts'

interface LayoutProps {
  children: React.ReactNode
  params: Promise<{ username: string }>
}

export async function generateMetadata({ params }: Pick<LayoutProps, 'params'>): Promise<Metadata> {
  const { username } = await params
  const [name, t] = await Promise.all([getAuthorName(username), getPublicTranslations('blog')])
  if (!name) return { title: t('author.notFound'), robots: { index: false } }
  return pageMetadata({ title: name, description: t('author.moreFrom', { name }), path: `/author/${encodeURIComponent(username)}` })
}

export default function AuthorLayout({ children }: Pick<LayoutProps, 'children'>) {
  return children
}
