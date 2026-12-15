/**
 * The RSS 2.0 feed of the blog (#721): `/feed.xml`, built on the server from the published posts. Pure: the posts are read
 * by `getFeedPosts` (lib/public-posts.ts), so the document is testable without a database.
 */

import { plainText } from '@/lib/plain-text'

/** The name of the blog in the navbar, the footer and the feed. */
export const BLOG_TITLE = 'My Blog'

export const FEED_PATH = '/feed.xml'
export const FEED_MAX_ITEMS = 50

export interface FeedPost {
  id: string
  title: string
  slug: string
  excerpt: string | null
  content: string | null
  publishedAt: Date | string | null
  createdAt: Date | string
}

// XML 1.0 forbids most control characters; a stray one from pasted text would make the whole document invalid
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g
const escapeXml = (text: string) =>
  text.replace(INVALID_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** The summary of an item: the excerpt, else the start of the text of the content. */
function summary(post: FeedPost): string {
  const excerpt = post.excerpt?.trim()
  if (excerpt) return excerpt
  const text = plainText(post.content ?? '')
  return text.length > 300 ? `${text.slice(0, 297).trimEnd()}...` : text
}

function rfc822(value: Date | string): string | null {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toUTCString()
}

/**
 * @param origin `https://example.com`, no trailing slash
 * @param basePath the Next `basePath`, or ''
 */
export function buildFeed({ posts, origin, basePath = '', title = BLOG_TITLE, description = title }: {
  posts: readonly FeedPost[]
  origin: string
  basePath?: string
  title?: string
  description?: string
}): string {
  const site = `${origin}${basePath || '/'}`
  const items = posts.slice(0, FEED_MAX_ITEMS).map(post => {
    const link = escapeXml(`${origin}${basePath}/posts/${encodeURIComponent(post.slug)}`)
    const date = rfc822(post.publishedAt ?? post.createdAt)
    return [
      '    <item>',
      `      <title>${escapeXml(post.title)}</title>`,
      `      <link>${link}</link>`,
      `      <guid isPermaLink="false">${escapeXml(post.id)}</guid>`,
      ...(date ? [`      <pubDate>${date}</pubDate>`] : []),
      `      <description>${escapeXml(summary(post))}</description>`,
      '    </item>',
    ].join('\n')
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(site)}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <atom:link href="${escapeXml(`${origin}${basePath}${FEED_PATH}`)}" rel="self" type="application/rss+xml"/>`,
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}
