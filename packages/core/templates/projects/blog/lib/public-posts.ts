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
import { deferWhileBuilding, warnDeferredRead, type DeferredRead } from '@nextsparkjs/core/lib/build-phase-read'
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
  tags: unknown // a JSON array of strings; anything else is no tags
  publishedAt: Date | string | null // pg returns a Date
  createdAt: Date | string
  updatedAt: Date | string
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
const CATEGORIES_TAG = 'entity:categories'
const MAX_SLUG_LENGTH = 200
const MAX_RELATED = 12
/** The rule of every public read of a post (the category and tag pages, whose queries alias `posts` as `p`): published, and a date that has come or none. */
const PUBLIC_POST = `p.status = 'published' AND (p."publishedAt" IS NULL OR p."publishedAt" <= NOW())`

// A 'use cache' function is a server reference: its arguments are the cache key, so they are checked before anything else.
export async function getPublishedPostBySlug(slug: string): Promise<PublicPost | null> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)
  if (typeof slug !== 'string' || slug.length === 0 || slug.length > MAX_SLUG_LENGTH) return null

  const rows = await queryWithRLS<PublicPost>(
    `SELECT id, "userId", title, slug, content, excerpt, "featuredImage", category, tags, "publishedAt", "createdAt", "updatedAt"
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

export interface PostCategory {
  name: string
  slug: string
}

/** A post in a category or tag page: what the list shows. */
export interface ListedPost {
  id: string
  title: string
  slug: string
  excerpt: string | null
  authorName: string | null
  publishedAt: Date | string | null
  createdAt: Date | string
}

const MAX_LISTED = 50
const LISTED_COLUMNS = `p.id, p.title, p.slug, p.excerpt, u.name AS "authorName", p."publishedAt", p."createdAt"`

/** The tags of a post as the post page shows them: the strings of its `tags` array. */
export function tagsOf(tags: unknown): string[] {
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === 'string' && tag.length > 0) : []
}

/** The categories a post is in, by name. */
export async function getPostCategories(postId: string): Promise<PostCategory[]> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG, CATEGORIES_TAG)
  if (typeof postId !== 'string' || postId.length === 0 || postId.length > MAX_SLUG_LENGTH) return []

  return queryWithRLS<PostCategory>(
    `SELECT DISTINCT c.name, c.slug
     FROM post_categories pc JOIN categories c ON c.id = pc."categoryId"
     WHERE pc."postId" = $1
     ORDER BY c.name`,
    [postId],
  )
}

/**
 * A category and its public posts, newest first; null when no category has this slug. Categories belong to an author's
 * team and their slugs repeat across teams, so the page lists the posts of every category with the slug, as the home feed
 * lists every author's posts.
 */
export async function getCategoryPosts(slug: string): Promise<{ name: string; posts: ListedPost[] } | null> {
  'use cache'
  cacheLife({ stale: 60, revalidate: 300, expire: 86400 }) // five minutes: a scheduled post shows in the lists soon after its date
  cacheTag(POSTS_TAG, CATEGORIES_TAG)
  if (typeof slug !== 'string' || slug.length === 0 || slug.length > MAX_SLUG_LENGTH) return null

  // a category with no public post is not found: its name is not public until a post in it is
  const category = await queryWithRLS<{ name: string }>(
    `SELECT c.name FROM categories c
     WHERE c.slug = $1
       AND EXISTS (SELECT 1 FROM post_categories pc JOIN posts p ON p.id = pc."postId" WHERE pc."categoryId" = c.id AND ${PUBLIC_POST})
     ORDER BY c."createdAt" LIMIT 1`,
    [slug],
  )
  if (!category.length) return null
  const posts = await queryWithRLS<ListedPost>(
    `SELECT ${LISTED_COLUMNS}
     FROM posts p LEFT JOIN users u ON u.id = p."userId"
     WHERE ${PUBLIC_POST}
       AND EXISTS (SELECT 1 FROM post_categories pc JOIN categories c ON c.id = pc."categoryId" WHERE pc."postId" = p.id AND c.slug = $1)
     ORDER BY p."publishedAt" DESC NULLS LAST
     LIMIT ${MAX_LISTED}`,
    [slug],
  )
  return { name: category[0].name, posts }
}

/** The public posts with a tag, newest first. */
export async function getTagPosts(tag: string): Promise<ListedPost[]> {
  'use cache'
  cacheLife({ stale: 60, revalidate: 300, expire: 86400 }) // five minutes: a scheduled post shows in the lists soon after its date
  cacheTag(POSTS_TAG)
  if (typeof tag !== 'string' || tag.length === 0 || tag.length > MAX_SLUG_LENGTH) return []

  return queryWithRLS<ListedPost>(
    `SELECT ${LISTED_COLUMNS}
     FROM posts p LEFT JOIN users u ON u.id = p."userId"
     WHERE ${PUBLIC_POST} AND p.tags @> $1::jsonb
     ORDER BY p."publishedAt" DESC NULLS LAST
     LIMIT ${MAX_LISTED}`,
    [JSON.stringify([tag])],
  )
}

/**
 * The slug of a page the build lists when there is nothing to list (no post yet, or no database while building): Next.js
 * needs one parameter for a route that awaits `params` and has no Suspense boundary (the page renders in place). It is
 * not a slug a post can have (`^[a-z0-9-]+$`), so the page answers a not-found for it without reading anything.
 */
export const PLACEHOLDER_SLUG = '_'
const MAX_STATIC_POSTS = 100

/** The slugs of the newest published posts, prerendered when the site is built; the others render on their first visit. */
export async function getStaticPostSlugs(): Promise<string[]> {
  try {
    const rows = await queryWithRLS<{ slug: string }>(
      `SELECT p.slug FROM posts p WHERE ${PUBLIC_POST} ORDER BY p."publishedAt" DESC NULLS LAST, p.id LIMIT ${MAX_STATIC_POSTS}`,
      [],
    )
    if (rows.length) return rows.map(row => row.slug)
  } catch (error) {
    // No database while building: the page is left for its first request (lib/build-phase-read)
    warnDeferredRead('/posts/[slug]', error)
  }
  return [PLACEHOLDER_SLUG]
}

/** Posts per page of the home and its pages (`/page/2`). */
export const POSTS_PAGE_SIZE = 12
const MAX_STATIC_PAGES = 100

/** The page numbers `/page/N` lists when the site is built (page 1 always: a route needs one param); a page past those renders on its first visit. */
export async function getStaticPageNumbers(): Promise<number[]> {
  try {
    const rows = await queryWithRLS<{ total: number }>(`SELECT COUNT(*)::integer AS total FROM posts p WHERE ${PUBLIC_POST}`, [])
    const last = Math.min(Math.max(1, Math.ceil((rows[0]?.total ?? 0) / POSTS_PAGE_SIZE)), MAX_STATIC_PAGES)
    return Array.from({ length: last }, (_, index) => index + 1)
  } catch (error) {
    warnDeferredRead('/page/[page]', error) // no database while building: page 1 is left for its first request
    return [1]
  }
}
const MAX_PAGE = 10_000
const MAX_LLMS_POSTS = 500
const CATEGORIES = `COALESCE((SELECT json_agg(json_build_object('name', c.name, 'slug', c.slug) ORDER BY c.name) FROM post_categories pc JOIN categories c ON c.id = pc."categoryId" WHERE pc."postId" = p.id), '[]'::json) AS categories`
const READING_TIME = `GREATEST(1, CEIL(cardinality(regexp_split_to_array(btrim(regexp_replace(p.content, '<[^>]*>', ' ', 'g')), '\\s+')) / 200.0))::integer AS "readingTime"`

/** A post as a card of a list, with its author's public fields. */
export interface PostListItem {
  id: string
  title: string
  slug: string
  excerpt: string | null
  featuredImage: string | null
  category: string | null
  publishedAt: Date | string | null
  createdAt: Date | string
  readingTime: number
  /** The post's real categories (`post_categories`), by name: what a card may link to */
  categories: PostCategory[]
  authorName: string | null
  authorUsername: string | null
  authorImage: string | null
}

/**
 * One page of the published posts, newest first, and how many there are. Same visibility rule as the public feed API,
 * the sitemap and the post page. The reading time is counted in SQL (200 words a minute over the text of the content),
 * so the content itself is not part of the cached value.
 */
export async function getPublishedPostsPage(page: number): Promise<{ posts: PostListItem[]; total: number } | DeferredRead> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG, CATEGORIES_TAG)
  try {
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) return { posts: [], total: 0 }

    const [posts, count] = await Promise.all([
      queryWithRLS<PostListItem>(
        `SELECT p.id, p.title, p.slug, p.excerpt, p."featuredImage", p.category, p."publishedAt", p."createdAt",
                ${READING_TIME}, ${CATEGORIES},
                u.name AS "authorName", u.username AS "authorUsername", u.image AS "authorImage"
         FROM posts p
         LEFT JOIN users u ON u.id = p."userId"
         WHERE ${PUBLIC_POST}
         ORDER BY p."publishedAt" DESC NULLS LAST, p.id
         LIMIT $1 OFFSET $2`,
        [POSTS_PAGE_SIZE, (page - 1) * POSTS_PAGE_SIZE],
      ),
      queryWithRLS<{ total: number }>(`SELECT COUNT(*)::integer AS total FROM posts p WHERE ${PUBLIC_POST}`, []),
    ])
    return { posts, total: count[0]?.total ?? 0 }
  } catch (error) {
    return deferWhileBuilding(error) // while building, a failed read is left for the first request (lib/build-phase-read)
  }
}

export interface AuthorListItem {
  id: string
  name: string | null
  username: string
  bio: string | null
  image: string | null
  postCount: number
}

/** The authors with at least one published post (what `/api/authors` answers), for `/authors`. */
export async function getAuthorsList(): Promise<AuthorListItem[] | DeferredRead> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)
  try {
    return await queryWithRLS<AuthorListItem>(
      `SELECT u.id, u.name, u.username, u.bio, u.image, COUNT(p.id)::integer AS "postCount"
       FROM users u
       INNER JOIN posts p ON p."userId" = u.id
       WHERE u.username IS NOT NULL AND ${PUBLIC_POST}
       GROUP BY u.id, u.name, u.username, u.bio, u.image
       ORDER BY COUNT(p.id) DESC, u.name ASC`,
      [],
    )
  } catch (error) {
    return deferWhileBuilding(error) // while building, a failed read is left for the first request (lib/build-phase-read)
  }
}

export interface AuthorProfileData {
  author: PostAuthor & { id: string }
  posts: PostListItem[]
  totalPosts: number
}

/** The profile of an author and their latest 50 published posts (what `/api/authors/<username>` answers); null for an unknown username. */
export async function getAuthorProfile(username: string): Promise<AuthorProfileData | null> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG, CATEGORIES_TAG)
  if (typeof username !== 'string' || username.length === 0 || username.length > MAX_SLUG_LENGTH) return null

  const authors = await queryWithRLS<Omit<PostAuthor, 'name'> & { id: string; name: string | null }>(
    `SELECT id, name, username, bio, image, "social_twitter" AS "socialTwitter", "social_linkedin" AS "socialLinkedin", "social_website" AS "socialWebsite"
     FROM users WHERE username = $1`,
    [username],
  )
  const row = authors[0]
  if (!row) return null
  const [posts, count] = await Promise.all([
    queryWithRLS<PostListItem>(
      `SELECT p.id, p.title, p.slug, p.excerpt, p."featuredImage", p.category, p."publishedAt", p."createdAt",
              ${READING_TIME}, ${CATEGORIES},
              NULL::text AS "authorName", NULL::text AS "authorUsername", NULL::text AS "authorImage"
       FROM posts p
       WHERE p."userId" = $1 AND ${PUBLIC_POST}
       ORDER BY p."publishedAt" DESC NULLS LAST, p.id
       LIMIT 50`,
      [row.id],
    ),
    queryWithRLS<{ total: number }>(`SELECT COUNT(*)::integer AS total FROM posts p WHERE p."userId" = $1 AND ${PUBLIC_POST}`, [row.id]),
  ])
  return { author: { ...row, name: row.name?.trim() || row.username || '' }, posts, totalPosts: count[0]?.total ?? 0 }
}

export interface LlmsPost {
  title: string
  slug: string
  excerpt: string | null
  content: string
  publishedAt: Date | string | null
  createdAt: Date | string
  authorName: string | null
}

/** The published posts with their text, newest first, for `/llms.txt` and `/llms-full.txt` (the latest 500). */
export async function getLlmsPosts(): Promise<LlmsPost[]> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag(POSTS_TAG)
  return queryWithRLS<LlmsPost>(
    `SELECT p.title, p.slug, p.excerpt, p.content, p."publishedAt", p."createdAt", u.name AS "authorName"
     FROM posts p
     LEFT JOIN users u ON u.id = p."userId"
     WHERE ${PUBLIC_POST}
     ORDER BY p."publishedAt" DESC NULLS LAST, p.id
     LIMIT ${MAX_LLMS_POSTS}`,
    [],
  )
}
