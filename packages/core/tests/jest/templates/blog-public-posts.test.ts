/**
 * @jest-environment node
 *
 * Blog public post reads: the database is mocked, so the SQL is what is checked. Only a published post whose
 * publishedAt has come may reach a public page (#493). Both reads are cached ('use cache', tag `entity:posts`, which
 * core expires on every write of a post): uncached, the post page could not be prerendered and the browser got a
 * hydration error (React #419) on every post.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const queryWithRLS = jest.fn()
const cacheTag = jest.fn()
const cacheLife = jest.fn()
jest.mock('@/lib/plain-text', () => jest.requireActual('../../../templates/projects/blog/lib/plain-text'), { virtual: true })
jest.mock('@nextsparkjs/core/lib/db', () => ({ queryWithRLS: (...args: unknown[]) => queryWithRLS(...args) }))
jest.mock('next/cache', () => ({ cacheTag: (...a: unknown[]) => cacheTag(...a), cacheLife: (...a: unknown[]) => cacheLife(...a) }))

import { getAuthorName, getAuthorProfile, getAuthorsList, getLlmsPosts, getPostAuthor, getPublishedPostBySlug, getPublishedPostsPage, getRelatedPosts, POSTS_PAGE_SIZE } from '../../../templates/projects/blog/lib/public-posts'

beforeEach(() => {
  queryWithRLS.mockReset().mockResolvedValue([])
  cacheTag.mockReset()
  cacheLife.mockReset()
})

test('the post read asks for a published post whose date has come, by slug', async () => {
  expect(await getPublishedPostBySlug('a-post')).toBeNull()
  const [sql, params] = queryWithRLS.mock.calls[0]
  expect(sql).toContain("status = 'published'")
  expect(sql).toContain('("publishedAt" IS NULL OR "publishedAt" <= NOW())')
  expect(params).toEqual(['a-post'])
})

test('the related read asks for published posts whose date has come, other than the current one', async () => {
  await getRelatedPosts('p1')
  const [sql, params] = queryWithRLS.mock.calls[0]
  expect(sql).toContain("status = 'published'")
  expect(sql).toContain('("publishedAt" IS NULL OR "publishedAt" <= NOW())')
  expect(params).toEqual(['p1', 3])
})

test('a published post with no date is public now and sorts after the dated ones, as in core\'s public reads (#542)', async () => {
  await getPublishedPostBySlug('undated')
  await getRelatedPosts('p1')
  for (const [sql] of queryWithRLS.mock.calls) {
    expect(sql).toContain('"publishedAt" IS NULL OR')
    expect(sql).toContain('ORDER BY "publishedAt" DESC NULLS LAST')
  }
})

test('no public read of the blog template requires a date: every one lets an undated published post through (#542)', () => {
  const blog = join(__dirname, '../../../templates/projects/blog')
  const files = ['lib/public-posts.ts', 'config/hooks/proxy.ts', 'routes/posts/public/route.ts', 'routes/authors/route.ts', 'routes/authors/[username]/route.ts', 'entities/posts/migrations/001_posts_table.sql']
  for (const file of files) {
    const source = readFileSync(join(blog, file), 'utf8')
    const dateRules = source.match(/(?:[a-z]\.)?"publishedAt" <= NOW\(\)/g) ?? []
    const withNull = source.match(/\((?:[a-z]\.)?"publishedAt" IS NULL OR (?:[a-z]\.)?"publishedAt" <= NOW\(\)\)/g) ?? []
    expect([file, dateRules.length]).toEqual([file, withNull.length])
    expect(dateRules.length).toBeGreaterThan(0)
    expect(source).not.toMatch(/ORDER BY (?:[a-z]\.)?"publishedAt" DESC(?! NULLS LAST)/)
  }
  // the request hook's single query (slug or id, for the 404 and the id-to-slug redirect of #540) is one of them
  const proxy = readFileSync(join(blog, 'config/hooks/proxy.ts'), 'utf8')
  expect(proxy).toMatch(/WHERE \(slug = \$1 OR id = \$1\) AND status = 'published' AND \("publishedAt" IS NULL OR "publishedAt" <= NOW\(\)\)/)
})

test('both reads are cached functions, tagged with the tag core expires when a post is written', async () => {
  const source = readFileSync(join(__dirname, '../../../templates/projects/blog/lib/public-posts.ts'), 'utf8')
  for (const name of ['getPublishedPostBySlug', 'getRelatedPosts', 'getPostAuthor']) {
    expect(source).toMatch(new RegExp(`export async function ${name}\\([^)]*\\)[^{]*\\{\\s*'use cache'\\n`))
  }
  await getPublishedPostBySlug('a-post')
  await getRelatedPosts('p1')
  expect(cacheTag.mock.calls).toEqual([['entity:posts'], ['entity:posts']])
  expect(cacheLife).toHaveBeenCalledTimes(2)
})

test('an argument that is not a plain value is not a cache key and reads nothing', async () => {
  expect(await getPublishedPostBySlug({} as never)).toBeNull()
  expect(await getPublishedPostBySlug('x'.repeat(201))).toBeNull()
  expect(await getRelatedPosts('p1', 10_000)).toEqual([])
  expect(queryWithRLS).not.toHaveBeenCalled()
})

test('an author with an empty name is still an author, named by the username; a username with no user is none (#703)', async () => {
  queryWithRLS.mockResolvedValueOnce([{ name: '' }])
  expect(await getAuthorName('lucia_lifestyle')).toBe('lucia_lifestyle')
  queryWithRLS.mockResolvedValueOnce([{ name: ' Lucía ' }])
  expect(await getAuthorName('lucia_lifestyle')).toBe('Lucía')
  queryWithRLS.mockResolvedValueOnce([])
  expect(await getAuthorName('nobody-here')).toBeNull()
})

test('the author of a post is read by the post\'s userId and named by the username when the name is empty (#708)', async () => {
  queryWithRLS.mockResolvedValueOnce([{ name: ' ', username: 'lucia_p', bio: null, image: null, socialTwitter: null, socialLinkedin: null, socialWebsite: null }])
  expect(await getPostAuthor('u1')).toMatchObject({ name: 'lucia_p', username: 'lucia_p' })
  const [sql, params] = queryWithRLS.mock.calls[0]
  expect(sql).toContain('FROM users')
  expect(sql).toContain('WHERE id = $1')
  expect(params).toEqual(['u1'])
  queryWithRLS.mockResolvedValueOnce([])
  expect(await getPostAuthor('gone')).toBeNull()
  queryWithRLS.mockClear()
  expect(await getPostAuthor(null)).toBeNull()
  expect(await getPostAuthor({} as never)).toBeNull()
  expect(queryWithRLS).not.toHaveBeenCalled()
})

test('the post read returns the author\'s id so the page can read the author (#708)', async () => {
  await getPublishedPostBySlug('a-post')
  expect(queryWithRLS.mock.calls[0][0]).toContain('"userId"')
})

test('the list, authors, profile and llms reads apply the same visibility rule, are cached with the posts tag and read the page asked for (#725)', async () => {
  queryWithRLS.mockResolvedValue([{ id: 'u1', total: 0 }])
  await getPublishedPostsPage(3)
  await getAuthorsList()
  await getAuthorProfile('ana')
  await getLlmsPosts()
  const posts = queryWithRLS.mock.calls.filter(([sql]) => /posts p/.test(sql))
  expect(posts.length).toBeGreaterThanOrEqual(6)
  for (const [sql] of posts) {
    expect(sql).toContain("p.status = 'published'")
    expect(sql).toContain('(p."publishedAt" IS NULL OR p."publishedAt" <= NOW())')
  }
  expect(queryWithRLS.mock.calls[0][1]).toEqual([POSTS_PAGE_SIZE, 2 * POSTS_PAGE_SIZE])
  expect(cacheTag).toHaveBeenCalledTimes(4)
  expect(cacheTag).toHaveBeenCalledWith('entity:posts')
})

test('the list read refuses a page that is not a positive integer, without querying', async () => {
  for (const page of [0, -1, 1.5, Number.NaN, 1e9]) expect(await getPublishedPostsPage(page)).toEqual({ posts: [], total: 0 })
  expect(queryWithRLS).not.toHaveBeenCalled()
})

test('the list and profile reads bring each post\'s real categories from post_categories (#725)', async () => {
  queryWithRLS.mockResolvedValue([{ id: 'u1', total: 0 }])
  await getPublishedPostsPage(1)
  await getAuthorProfile('ana')
  const lists = queryWithRLS.mock.calls.map(([sql]) => sql as string).filter(sql => sql.includes('AS "readingTime"'))
  expect(lists).toHaveLength(2)
  for (const sql of lists) expect(sql).toMatch(/FROM post_categories pc JOIN categories c ON c\.id = pc\."categoryId" WHERE pc\."postId" = p\.id\), '\[\]'::json\) AS categories/)
})

test('the list and profile reads carry the categories tag too, so renaming a category expires the links on the cards (#725)', async () => {
  await getPublishedPostsPage(1)
  await getAuthorProfile('ana')
  expect(cacheTag.mock.calls).toEqual([['entity:posts', 'entity:categories'], ['entity:posts', 'entity:categories']])
})

describe('a build without a database (#725)', () => {
  const phase = process.env.NEXT_PHASE
  afterEach(() => { process.env.NEXT_PHASE = phase })

  test('the home and authors reads answer a marker that expires at once while building, and throw otherwise', async () => {
    queryWithRLS.mockRejectedValue(new Error('connect ECONNREFUSED'))
    process.env.NEXT_PHASE = 'phase-production-build'
    expect(await getPublishedPostsPage(1)).toEqual({ deferredRead: 'connect ECONNREFUSED' })
    expect(await getAuthorsList()).toEqual({ deferredRead: 'connect ECONNREFUSED' })
    expect(cacheLife).toHaveBeenLastCalledWith({ stale: 0, revalidate: 0, expire: 0 })
    process.env.NEXT_PHASE = 'phase-production-server'
    await expect(getPublishedPostsPage(1)).rejects.toThrow('ECONNREFUSED')
    await expect(getAuthorsList()).rejects.toThrow('ECONNREFUSED')
  })

  test('the pages that read at build time hand the read to readOrDefer, and the other reads are not prerendered', () => {
    const page = (file: string) => readFileSync(join(__dirname, '../../../templates/projects/blog/templates', file), 'utf8')
    expect(page('(public)/page.tsx')).toMatch(/readOrDefer\('\/', \(\) => getPublishedPostsPage\(1\)\)/)
    expect(page('(public)/page/[page]/page.tsx')).toMatch(/readOrDefer\('\/page\/\[page\]', \(\) => getPublishedPostsPage\(page\)\)/)
    expect(page('(public)/authors/page.tsx')).toMatch(/readOrDefer\('\/authors', \(\) => getAuthorsList\(\)\)/)
    // Route Handlers open with connection(): they never read while building
    for (const route of ['feed.xml', 'llms.txt', 'llms-full.txt']) expect(page(`${route}/route.ts`)).toMatch(/await connection\(\)/)
  })
})
