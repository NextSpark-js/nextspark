/**
 * Author page layout: it only gives the (client) page a `<title>` with the author's name, read on the server, so the
 * page sends no JavaScript for it. The page itself fetches the profile in the browser.
 */
import type { Metadata } from 'next'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { getAuthorName } from '@/lib/public-posts'

interface LayoutProps {
  children: React.ReactNode
  params: Promise<{ username: string }>
}

export async function generateMetadata({ params }: Pick<LayoutProps, 'params'>): Promise<Metadata> {
  const { username } = await params
  const name = await getAuthorName(username)
  if (!name) return { title: 'Author not found', robots: { index: false } }
  return pageMetadata({ title: name, description: `Posts by ${name}`, path: `/author/${encodeURIComponent(username)}` })
}

export default function AuthorLayout({ children }: Pick<LayoutProps, 'children'>) {
  return children
}
