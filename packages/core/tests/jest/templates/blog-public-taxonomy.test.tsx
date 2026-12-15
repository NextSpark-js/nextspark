/**
 * @jest-environment node
 *
 * The public category and tag pages of the blog template (#717): the reads apply the published rule of the feed and the
 * sitemap (no draft, no post whose date has not come), an unknown category or tag is not found, and the pages are server
 * components that send no client code.
 */
import fs from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

const queryWithRLS = jest.fn()
jest.mock('@/lib/plain-text', () => jest.requireActual('../../../templates/projects/blog/lib/plain-text'), { virtual: true })
jest.mock('@nextsparkjs/core/lib/db', () => ({ queryWithRLS: (...a: unknown[]) => queryWithRLS(...a) }))
jest.mock('next/cache', () => ({ cacheLife: jest.fn(), cacheTag: jest.fn() }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('@/lib/public-posts', () => jest.requireActual('../../../templates/projects/blog/lib/public-posts'), { virtual: true })

import { getCategoryPosts, getPostCategories, getTagPosts, tagsOf } from '../../../templates/projects/blog/lib/public-posts'
import { PostList } from '../../../templates/projects/blog/components/public/PostList'

const BLOG = path.resolve(__dirname, '../../../templates/projects/blog')
const read = (file: string) => fs.readFileSync(path.join(BLOG, file), 'utf8')
const RULE = /p\.status = 'published' AND \(p\."publishedAt" IS NULL OR p\."publishedAt" <= NOW\(\)\)/

beforeEach(() => queryWithRLS.mockReset())

describe('getCategoryPosts', () => {
  test('is null for a slug no category has, without listing any post', async () => {
    queryWithRLS.mockResolvedValueOnce([])
    expect(await getCategoryPosts('nope')).toBeNull()
    expect(queryWithRLS).toHaveBeenCalledTimes(1)
  })

  test('a category is found only through a public post in it: its name is not public before that', async () => {
    queryWithRLS.mockResolvedValueOnce([])
    await getCategoryPosts('zz-private')
    const sql = queryWithRLS.mock.calls[0][0]
    expect(sql).toMatch(/SELECT c\.name FROM categories c/)
    expect(sql).toMatch(/EXISTS \(SELECT 1 FROM post_categories pc JOIN posts p ON p\.id = pc\."postId" WHERE pc\."categoryId" = c\.id AND p\.status = 'published' AND \(p\."publishedAt" IS NULL OR p\."publishedAt" <= NOW\(\)\)\)/)
  })

  test('lists the posts of the slug under the published rule, newest first', async () => {
    queryWithRLS.mockResolvedValueOnce([{ name: 'AI' }]).mockResolvedValueOnce([{ id: 'p1', title: 'One' }])
    expect(await getCategoryPosts('ai')).toEqual({ name: 'AI', posts: [{ id: 'p1', title: 'One' }] })
    const [sql, params] = queryWithRLS.mock.calls[1]
    expect(sql).toMatch(RULE)
    expect(sql).toMatch(/c\.slug = \$1/)
    expect(sql).toMatch(/ORDER BY p\."publishedAt" DESC NULLS LAST/)
    expect(params).toEqual(['ai'])
  })

  test('refuses a slug that is not a short string without querying', async () => {
    expect(await getCategoryPosts('')).toBeNull()
    expect(await getCategoryPosts('x'.repeat(300))).toBeNull()
    expect(queryWithRLS).not.toHaveBeenCalled()
  })
})

describe('getTagPosts', () => {
  test('matches the tag in the posts array under the published rule', async () => {
    queryWithRLS.mockResolvedValueOnce([{ id: 'p1' }])
    expect(await getTagPosts('machine learning')).toEqual([{ id: 'p1' }])
    const [sql, params] = queryWithRLS.mock.calls[0]
    expect(sql).toMatch(RULE)
    expect(sql).toMatch(/p\.tags @> \$1::jsonb/)
    expect(params).toEqual(['["machine learning"]'])
  })

  test('refuses an empty or very long tag without querying', async () => {
    expect(await getTagPosts('')).toEqual([])
    expect(await getTagPosts('x'.repeat(300))).toEqual([])
    expect(queryWithRLS).not.toHaveBeenCalled()
  })
})

test('the categories of a post are read by name', async () => {
  queryWithRLS.mockResolvedValueOnce([{ name: 'AI', slug: 'ai' }])
  expect(await getPostCategories('p1')).toEqual([{ name: 'AI', slug: 'ai' }])
  expect(queryWithRLS.mock.calls[0][1]).toEqual(['p1'])
})

test('the lists are cached for five minutes, so a scheduled post shows in them soon after its date', () => {
  const source = read('lib/public-posts.ts')
  for (const fn of ['getCategoryPosts', 'getTagPosts']) {
    // the cacheLife call that comes first after the function's name is the function's own
    const body = source.slice(source.indexOf(`export async function ${fn}`)).split(/\nexport /)[0]
    expect(body).toMatch(/cacheLife\(\{ stale: 60, revalidate: 300, expire: 86400 \}\)/)
  }
})

test('tagsOf keeps the strings of an array and nothing else', () => {
  expect(tagsOf(['ai', 3, '', 'saas', null])).toEqual(['ai', 'saas'])
  expect(tagsOf(null)).toEqual([])
  expect(tagsOf('ai')).toEqual([])
})

describe('PostList', () => {
  const post = { id: 'p1', title: 'One', slug: 'one two', excerpt: 'About one', authorName: 'Marcos', publishedAt: '2026-03-04T10:00:00.000Z', createdAt: '2026-03-01T00:00:00.000Z' }

  test('links each post by its slug and writes the date in the locale', () => {
    const html = renderToStaticMarkup(<PostList posts={[post]} locale="es" />)
    expect(html).toContain('href="/posts/one%20two"')
    expect(html).toContain('One')
    expect(html).toContain('About one')
    expect(html).toContain('Marcos')
    expect(html).toContain('4 de marzo de 2026')
    expect(renderToStaticMarkup(<PostList posts={[post]} locale="en" />)).toContain('March 4, 2026')
  })

  test('a post with no date shows its creation date', () => {
    expect(renderToStaticMarkup(<PostList posts={[{ ...post, publishedAt: null }]} locale="en" />)).toContain('March 1, 2026')
  })
})

describe('the pages', () => {
  test.each([['templates/(public)/category/[slug]/page.tsx', 'getCategoryPosts'], ['templates/(public)/tag/[tag]/page.tsx', 'getTagPosts']])('%s is a server component that reads %s and answers not-found for nothing', (file, reader) => {
    const source = read(file)
    expect(source).not.toMatch(/['"]use client['"]/)
    expect(source).toMatch(new RegExp(`${reader}\\(`))
    expect(source).toMatch(/notFound\(\)/)
    expect(source).toMatch(/getPublicTranslations\('blog'\)/)
    expect(source).toMatch(/<Suspense/)
  })

  test('the components they render are server components too', () => {
    expect(read('components/public/PostList.tsx')).not.toMatch(/['"]use client['"]/)
  })

  test('the post page links its categories and tags', () => {
    const page = read('templates/(public)/posts/[slug]/page.tsx')
    expect(page).toMatch(/href=\{`\/category\/\$\{encodeURIComponent\(category\.slug\)\}`\}/)
    expect(page).toMatch(/href=\{`\/tag\/\$\{encodeURIComponent\(tag\)\}`\}/)
    expect(page).toMatch(/getPostCategories\(post\.id\)/)
  })
})
