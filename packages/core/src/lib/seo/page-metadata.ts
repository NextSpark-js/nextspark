/**
 * Metadata of a public page: title, description, the canonical link and the Open Graph tags that repeat them (#365).
 *
 * `path` is the page's own path ("/support"), written without the Next basePath; the canonical and `og:url` are the
 * absolute URL the sitemap lists for it. The `openGraph` key of a page replaces the
 * layout's whole object, so the defaults (`type`, `siteName`) are repeated here.
 *
 * An article (a post) says so with `type: 'article'` and its `publishedTime` / `modifiedTime`; an `image` becomes the
 * `og:image` and the large `twitter:card` (#725). A page that passes none of these gets what it always got.
 */
import type { Metadata } from 'next'
import { APP_NAME } from '@nextsparkjs/core/lib/config/public-config-client'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url'

type DateLike = Date | string | null | undefined

interface PageMetadataInput {
  title: string
  description: string
  path: string
  /** A URL (absolute, or a path of this app such as a stored upload, written without the basePath) for `og:image` and `twitter:image`. */
  image?: string | null
  type?: 'website' | 'article'
  publishedTime?: DateLike
  modifiedTime?: DateLike
}

const iso = (value: DateLike): string | undefined => {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

export function pageMetadata({ title, description, path, image, type = 'website', publishedTime, modifiedTime }: PageMetadataInput): Metadata {
  // Absolute like the sitemap's <loc> (app URL + basePath + path), so it holds under a Next basePath and when a project's
  // layout declares no metadataBase
  const origin = resolveAppUrl().replace(/\/+$/, '')
  const url = `${origin}${withBasePath(path)}`
  // A path of this app (an upload served by the media route) is made absolute like the canonical; an absolute URL stays
  const imageUrl = image ? (/^https?:\/\//i.test(image) ? image : `${origin}${withBasePath(image.startsWith('/') ? image : `/${image}`)}`) : undefined
  const published = type === 'article' ? iso(publishedTime) : undefined
  const modified = type === 'article' ? iso(modifiedTime) : undefined
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type,
      siteName: APP_NAME,
      title,
      description,
      url,
      ...(published ? { publishedTime: published } : {}),
      ...(modified ? { modifiedTime: modified } : {}),
      ...(imageUrl ? { images: [{ url: imageUrl }] } : {}),
    },
    // Without an image Next derives the card from Open Graph (`summary`); with one the card is the large one
    ...(imageUrl ? { twitter: { card: 'summary_large_image', title, description, images: [imageUrl] } } : {}),
  }
}
