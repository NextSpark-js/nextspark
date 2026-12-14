/**
 * Structured data of the public pages (#725): `BlogPosting` for a post and `Person` for an author, as plain objects the
 * page hands to core's `JsonLd`. URLs are absolute (the app URL, the basePath, the path), like the sitemap's.
 */
import type { PostAuthor, PublicPost } from '@/lib/public-posts'

interface Site {
  /** `https://example.com`, no trailing slash */
  origin: string
  /** The Next basePath, or '' */
  basePath?: string
}

export const siteUrl = ({ origin, basePath = '' }: Site, path: string) => `${origin}${basePath}${path}`
const absolute = (site: Site, url: string) => (/^https?:\/\//i.test(url) ? url : siteUrl(site, url.startsWith('/') ? url : `/${url}`))
const iso = (value: Date | string | null | undefined) => {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

export const authorPath = (username: string) => `/author/${encodeURIComponent(username)}`

function person(site: Site, author: Pick<PostAuthor, 'name' | 'username' | 'bio' | 'image' | 'socialTwitter' | 'socialLinkedin' | 'socialWebsite'>) {
  const sameAs = [author.socialTwitter, author.socialLinkedin, author.socialWebsite].filter((url): url is string => !!url)
  return {
    '@type': 'Person',
    name: author.name,
    ...(author.username ? { url: siteUrl(site, authorPath(author.username)) } : {}),
    ...(author.bio ? { description: author.bio } : {}),
    ...(author.image ? { image: absolute(site, author.image) } : {}),
    ...(sameAs.length ? { sameAs } : {}),
  }
}

export function postJsonLd({ post, author, description, ...site }: Site & { post: PublicPost; author: PostAuthor | null; description: string }) {
  const url = siteUrl(site, `/posts/${encodeURIComponent(post.slug)}`)
  const published = iso(post.publishedAt ?? post.createdAt)
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description,
    ...(post.featuredImage ? { image: absolute(site, post.featuredImage) } : {}),
    ...(published ? { datePublished: published } : {}),
    // a post scheduled for later is saved before its date: modified is never earlier than published
    dateModified: [iso(post.updatedAt), published].filter((d): d is string => !!d).sort().pop(),
    ...(author ? { author: person(site, author) } : {}),
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
  }
}

export function authorJsonLd({ author, ...site }: Site & { author: PostAuthor }) {
  return { '@context': 'https://schema.org', ...person(site, author) }
}
