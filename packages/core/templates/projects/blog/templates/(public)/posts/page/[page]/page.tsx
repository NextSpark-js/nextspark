/**
 * `/posts/page/N`: core's page N of the archive, `noindex, follow` (#725). The home and `/page/N` are the blog's indexed
 * archive, and their order is not this list's (`publishedAt` against `createdAt`), so the pages cannot point at each
 * other one by one; the posts are reachable from the home and the sitemap.
 */
import type { Metadata } from 'next'
import { postEntityConfig } from '@/entities/posts/posts.config'
import { createPublicArchivePageMetadata, createPublicArchivePageRoute, createPublicArchiveStaticParams } from '@nextsparkjs/core/routes/_internal/public-archive-route.cc'

export default createPublicArchivePageRoute(postEntityConfig)

// A read left for request time (a build with no database, lib/build-phase-read) blocks the route, which Next.js accepts only with `instant = false`
export const instant = false

export async function generateStaticParams() {
  return createPublicArchiveStaticParams(postEntityConfig)()
}

export async function generateMetadata(props: { params: Promise<{ page: string }> }): Promise<Metadata> {
  return { ...(await createPublicArchivePageMetadata(postEntityConfig)(props)), robots: { index: false, follow: true } }
}
