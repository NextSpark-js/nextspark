/**
 * `/posts/page/search`: core's search, sort and view of the archive (`noindex`), with its canonical at the home (#725),
 * not at `/posts`, which points there itself.
 */
import type { Metadata } from 'next'
import { postEntityConfig } from '@/entities/posts/posts.config'
import { createPublicArchiveSearchMetadata, createPublicArchiveSearchRoute } from '@nextsparkjs/core/routes/_internal/public-archive-route.cc'
import { withHomeCanonical } from '@/lib/archive-canonical'

export default createPublicArchiveSearchRoute(postEntityConfig)

export async function generateMetadata(): Promise<Metadata> {
  return withHomeCanonical(await createPublicArchiveSearchMetadata(postEntityConfig)())
}
