/**
 * Published posts for the public pages, read on the server.
 *
 * Same rule as the public feed (`/api/posts/public`) and core's public reads: status 'published' and a publishedAt that has
 * come or is empty (#542).
 * A slug is unique across the site (migration 008_posts_unique_slug.sql, #721), so a slug names at most one post.
 *
 * Both reads are `'use cache'` (the project has Cache Components on), so a visit does not query the database and the
 * post page is prerendered around them instead of being blocked by an uncached read (#493). Lifetime as core's public
 * item pages: regenerated an hour after it was filled, 5 minutes in the browser's router cache, gone after a day
 * without a visit. Tag `entity:posts`: core expires it on every write of a post (create, edit, publish, delete), so
 * an edit shows at once. A post scheduled for later appears in the related list within that hour; its own page is
 * not cached before it is published (the request hook answers 404 until then).
 */
import { cacheLife, cacheTag } from 'next/cache'
import { queryWithRLS } from '@nextsparkjs/core/lib/db'
import { FEED_MAX_ITEMS, type FeedPost } from './feed'

export interface PublicPost {
  id: string
  userId: string | null
  title: string
  slug: string
  content: string
  excerpt: string | null
  featuredImage: string | null
  category: string | null
  publishedAt: Date | string | null // pg returns a Date
  createdAt: Date | string
}

/** What the post page shows about the author of a post: the public fields of the profile (as `/api/authors/<username>`). */
export interface PostAuthor {
  name: string
  username: string | null
  bio: string | null
  image: string | null
  socialTwitter: string | null
  socialLinkedin: string | null
  socialWebsite: string | null
}

export interface RelatedPost {
  id: string
  title: string
  slug: string
  featuredImage: string | null
  content: string | null
}

const POSTS_TAG = 'entity:posts'
const MAX_SLUG_LENGTH = 200
const MAX_RELATED = 12

// A 'use cache' function is a server reference: its arguments are the cache key, so they are checked before anything else.
export async function getPublishedPostBySlug(slug: string): Promise<PublicPost | null> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)
  if (typeof slug !== 'string' || slug.length === 0 || slug.length > MAX_SLUG_LENGTH) return null

  const rows = await queryWithRLS<PublicPost>(
    `SELECT id, "userId", title, slug, content, excerpt, "featuredImage", category, "publishedAt", "createdAt"
     FROM posts
     WHERE slug = $1 AND status = 'published' AND ("publishedAt" IS NULL OR "publishedAt" <= NOW())
     ORDER BY "publishedAt" DESC NULLS LAST
     LIMIT 1`,
    [slug],
  )
  return rows[0] ?? null
}

/**
 * The display name of the author with this username, for the author page's `<title>`. Same lifetime and tag as the post
 * reads, so a renamed author shows within the hour (the tag is expired by post writes, not by profile edits).
 */
export async function getAuthorName(username: string): Promise<string | null> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)
  if (typeof username !== 'string' || username.length === 0 || username.length > MAX_SLUG_LENGTH) return null

  const rows = await queryWithRLS<{ name: string | null }>(`SELECT name FROM users WHERE username = $1`, [username])
  // A user with a username is an author even when the name is empty (core writes '' when first and last name are null)
  return rows.length ? (rows[0].name?.trim() || username) : null
}

/**
 * The author of a post, for the author card of the post page: the same public profile fields as the authors API, read
 * with the post's `userId`. The name is the username when the author has none (as in `getAuthorName`, #703); null when
 * the post has no author. Same lifetime and tag as the post reads (a profile edit shows within the hour).
 */
export async function getPostAuthor(userId: string | null): Promise<PostAuthor | null> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)
  if (typeof userId !== 'string' || userId.length === 0 || userId.length > MAX_SLUG_LENGTH) return null

  const rows = await queryWithRLS<Omit<PostAuthor, 'name'> & { name: string | null }>(
    `SELECT name, username, bio, image, "social_twitter" AS "socialTwitter", "social_linkedin" AS "socialLinkedin", "social_website" AS "socialWebsite"
     FROM users
     WHERE id = $1`,
    [userId],
  )
  const author = rows[0]
  if (!author) return null
  return { ...author, name: author.name?.trim() || author.username || '' }
}

/** The latest published posts other than `postId`. */
export async function getRelatedPosts(postId: string, limit = 3): Promise<RelatedPost[]> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)
  if (typeof postId !== 'string' || postId.length > MAX_SLUG_LENGTH || !Number.isInteger(limit) || limit < 1 || limit > MAX_RELATED) return []

  return queryWithRLS<RelatedPost>(
    `SELECT id, title, slug, "featuredImage", content
     FROM posts
     WHERE status = 'published' AND ("publishedAt" IS NULL OR "publishedAt" <= NOW()) AND id <> $1
     ORDER BY "publishedAt" DESC NULLS LAST
     LIMIT $2`,
    [postId, limit],
  )
}

/** The latest published posts for the RSS feed (`/feed.xml`): the rule of the sitemap and of the pages above. */
export async function getFeedPosts(): Promise<FeedPost[]> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)

  return queryWithRLS<FeedPost>(
    `SELECT id, title, slug, excerpt, content, "publishedAt", "createdAt"
     FROM posts
     WHERE status = 'published' AND ("publishedAt" IS NULL OR "publishedAt" <= NOW())
     ORDER BY "publishedAt" DESC NULLS LAST, "createdAt" DESC
     LIMIT $1`,
    [FEED_MAX_ITEMS],
  )
}
