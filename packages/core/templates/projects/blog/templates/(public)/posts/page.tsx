/**
 * `/posts`: core's archive page (the posts entity's), with its canonical at the home (#725). The route table is
 * unchanged: the page is the one the host would generate, so it stays static.
 */
import type { Metadata } from 'next'
import { postEntityConfig } from '@/entities/posts/posts.config'
import { createPublicArchiveMetadata, createPublicArchiveRoute } from '@nextsparkjs/core/routes/_internal/public-archive-route.cc'
import { withHomeCanonical } from '@/lib/archive-canonical'

export default createPublicArchiveRoute(postEntityConfig)

export async function generateMetadata(): Promise<Metadata> {
  return withHomeCanonical(await createPublicArchiveMetadata(postEntityConfig)())
}
