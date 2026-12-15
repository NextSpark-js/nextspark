/**
 * The home is the blog's archive (#725): `/` and `/page/N` are the pages search engines should index. `/posts` (core's
 * archive page, kept for its search and sorting) points its canonical at `/`. Only the metadata is overridden: the page
 * itself is core's, built by the same factory the generated host uses.
 */
import type { Metadata } from 'next'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'

/** Core's metadata for the archive, with the canonical and `og:url` at the home. `robots` and the texts stay. */
export function withHomeCanonical(meta: Metadata): Metadata {
  const home = pageMetadata({ title: String(meta.title ?? ''), description: String(meta.description ?? ''), path: '/' })
  return { ...meta, alternates: home.alternates, openGraph: home.openGraph }
}
