/**
 * `/posts`: core's archive page (the posts entity's), with its canonical at the home (#725). The route table is
 * unchanged: the page is the one the host would generate, so it stays static.
 */
import type { Metadata } from 'next'
import { postEntityConfig } from '@/entities/posts/posts.config'
import { createPublicArchiveMetadata, createPublicArchiveRoute } from '@nextsparkjs/core/routes/_internal/public-archive-route.cc'
import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'
import { withHomeCanonical } from '@/lib/archive-canonical'

// Renders in its place in the HTML (#724): no boundary of the layouts around it. Core's factory does not register the page, so one a
// project replaces keeps its boundary
renderInPlace('/posts')

export default createPublicArchiveRoute(postEntityConfig)

// A read left for request time (a build with no database, lib/build-phase-read) blocks the route, which Next.js accepts only with `instant = false`
export const instant = false

export async function generateMetadata(): Promise<Metadata> {
  return withHomeCanonical(await createPublicArchiveMetadata(postEntityConfig)())
}
