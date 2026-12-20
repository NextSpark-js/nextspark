/**
 * @jest-environment node
 *
 * The blog's RSS feed (#721): the document built by lib/feed.ts, the read behind it (the rule of the sitemap and of the
 * public pages: published, date come or empty), the route, and the discovery link of the public layout.
 */
jest.mock('@/lib/plain-text', () => jest.requireActual('../../../templates/projects/blog/lib/plain-text'), { virtual: true })
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const queryWithRLS = jest.fn()
jest.mock('@nextsparkjs/core/lib/db', () => ({ queryWithRLS: (...args: unknown[]) => queryWithRLS(...args) }))
jest.mock('next/cache', () => ({ cacheTag: jest.fn(), cacheLife: jest.fn() }))
const connection = jest.fn(async () => undefined)
jest.mock('next/server', () => ({ connection: () => connection() }))
jest.mock('@/lib/feed', () => jest.requireActual('../../../templates/projects/blog/lib/feed'), { virtual: true })
jest.mock('@/lib/site', () => ({ SITE_NAME: 'My Blog' }), { virtual: true })
const getFeedPosts = jest.fn()
jest.mock('@/lib/public-posts', () => ({ getFeedPosts: () => getFeedPosts() }), { virtual: true })

import { buildFeed, FEED_MAX_ITEMS } from '../../../templates/projects/blog/lib/feed'
import { getFeedPosts as realGetFeedPosts } from '../../../templates/projects/blog/lib/public-posts'
import { GET } from '../../../templates/projects/blog/templates/feed.xml/route'

const blog = join(__dirname, '../../../templates/projects/blog')
const post = (over: Partial<Parameters<typeof buildFeed>[0]['posts'][number]> = {}) => ({
  id: 'p1', title: 'Hello', slug: 'hello', excerpt: 'First post', content: '<p>Body</p>', publishedAt: new Date('2026-12-01T10:00:00Z'), createdAt: new Date('2026-11-30T10:00:00Z'), ...over,
})

beforeEach(() => {
  queryWithRLS.mockReset().mockResolvedValue([])
  connection.mockClear()
  getFeedPosts.mockReset().mockResolvedValue([])
})

test('an item is the post: title, absolute link and guid by id, RFC 822 date and the excerpt', () => {
  const xml = buildFeed({ posts: [post()], origin: 'https://blog.example' })
  expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
  expect(xml).toContain('<rss version="2.0"')
  expect(xml).toContain('<title>Hello</title>')
  expect(xml).toContain('<link>https://blog.example/posts/hello</link>')
  // the guid is the id, so a new slug does not make readers show the post as new
  expect(xml).toContain('<guid isPermaLink="false">p1</guid>')
  expect(buildFeed({ posts: [post({ slug: 'renamed' })], origin: 'https://blog.example' })).toContain('<guid isPermaLink="false">p1</guid>')
  expect(xml).toContain('<pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>')
  expect(xml).toContain('<description>First post</description>')
  expect(xml).toContain('<atom:link href="https://blog.example/feed.xml" rel="self" type="application/rss+xml"/>')
})

test('a base path prefixes the links, and the feed address', () => {
  const xml = buildFeed({ posts: [post()], origin: 'https://example.com', basePath: '/blog' })
  expect(xml).toContain('<link>https://example.com/blog/posts/hello</link>')
  expect(xml).toContain('href="https://example.com/blog/feed.xml"')
})

test('text is escaped, characters XML forbids are dropped and a slug is percent-encoded', () => {
  const xml = buildFeed({ posts: [post({ title: `Q&A <b> "x" it's \u0000\u0008ok`, slug: 'a&b c', excerpt: null, content: '<p>One   two</p><script>x</script>' })], origin: 'https://e.test' })
  expect(xml).toContain('<title>Q&amp;A &lt;b&gt; &quot;x&quot; it&apos;s ok</title>')
  expect(xml).toContain('<link>https://e.test/posts/a%26b%20c</link>')
  expect(xml).toContain('<description>One two x</description>') // no excerpt: the text of the content
  expect(xml).not.toMatch(/[\u0000-\u0008]/)
})

test('a post with no date uses its creation date, a long summary is cut, and the list is capped', () => {
  const xml = buildFeed({ posts: [post({ publishedAt: null, excerpt: null, content: 'word '.repeat(200) })], origin: 'https://e.test' })
  expect(xml).toContain('<pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>')
  expect(xml).toMatch(/<description>(word ){10,}.*\.\.\.<\/description>/)
  const many = Array.from({ length: FEED_MAX_ITEMS + 5 }, (_, i) => post({ slug: `p${i}` }))
  expect(buildFeed({ posts: many, origin: 'https://e.test' }).match(/<item>/g)).toHaveLength(FEED_MAX_ITEMS)
})

test('no posts is a valid empty channel', () => {
  const xml = buildFeed({ posts: [], origin: 'https://e.test' })
  expect(xml).toContain('<channel>')
  expect(xml).not.toContain('<item>')
})

test('the read lists only published posts whose date has come, the rule of the sitemap and the pages (drafts and future posts are out)', async () => {
  await realGetFeedPosts()
  const [sql, params] = queryWithRLS.mock.calls[0]
  expect(sql).toContain("status = 'published'")
  expect(sql).toContain('("publishedAt" IS NULL OR "publishedAt" <= NOW())')
  expect(sql).toContain('ORDER BY "publishedAt" DESC NULLS LAST')
  expect(params).toEqual([FEED_MAX_ITEMS])
})

test('the route answers application/rss+xml, opens with connection() (no read at build) and is cacheable by a CDN', async () => {
  getFeedPosts.mockResolvedValue([post()])
  const order: string[] = []
  connection.mockImplementationOnce(async () => { order.push('connection') })
  getFeedPosts.mockImplementationOnce(async () => { order.push('read'); return [post()] })
  const response = await GET()
  expect(order).toEqual(['connection', 'read'])
  expect(response.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8')
  expect(response.headers.get('cache-control')).toMatch(/s-maxage=3600/)
  expect(await response.text()).toMatch(/<link>https?:\/\/[^<]+\/posts\/hello<\/link>/)
})

test('the public layout links the feed from a server component, so no client JavaScript is added', () => {
  const layout = readFileSync(join(blog, 'templates/(public)/layout.tsx'), 'utf8')
  expect(layout).toMatch(/<link rel="alternate" type="application\/rss\+xml"/)
  expect(layout).not.toMatch(/^\s*['"]use client['"]/m)
  const route = readFileSync(join(blog, 'templates/feed.xml/route.ts'), 'utf8')
  expect(route).not.toMatch(/use client/)
})
