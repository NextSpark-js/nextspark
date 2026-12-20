/**
 * @jest-environment node
 *
 * The home, /authors and the author page are server-rendered (#725): the HTML itself has the h1, a link to every post
 * and author, and the pagination is made of links. As client components they fetched /api in the browser, which robots.txt
 * blocks, so a crawler saw neither.
 */
import { renderToStaticMarkup } from 'react-dom/server'

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, rel }: { children: React.ReactNode; href: string; rel?: string }) => <a href={href} rel={rel}>{children}</a> }))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@nextsparkjs/core/lib/i18n/public-translations', () => ({
  getPublicTranslations: async () => (key: string, values?: Record<string, unknown>) => `{${key}${values ? JSON.stringify(values) : ''}}`,
}))
jest.mock('@nextsparkjs/core/lib/seo/page-metadata', () => ({ pageMetadata: (m: Record<string, unknown>) => m }))
jest.mock('@nextsparkjs/core/lib/seo/json-ld', () => jest.requireActual('../../../src/lib/seo/json-ld'))
jest.mock('@/components/public/PostCard', () => ({
  PostCard: (p: { slug: string; title: string; variant: string; authorUsername?: string }) => <article data-variant={p.variant}><a href={`/posts/${p.slug}`}>{p.title}</a>{p.authorUsername && <a href={`/author/${p.authorUsername}`}>by</a>}</article>,
}), { virtual: true })
jest.mock('@/lib/site', () => ({ siteDescription: (fallback: string) => fallback, homeTitle: (h: string) => `${h} | Site` }), { virtual: true })
jest.mock('@/lib/json-ld', () => jest.requireActual('../../../templates/projects/blog/lib/json-ld'), { virtual: true })
// the template's own components are the code under test: `@/` has no alias in this jest, so each maps to its file
for (const name of ['PostFeed', 'AuthorsList', 'AuthorProfile']) {
  jest.mock(`@/components/public/${name}`, () => jest.requireActual(`../../../templates/projects/blog/components/public/${name}`), { virtual: true })
}
const getPublishedPostsPage = jest.fn()
const getAuthorsList = jest.fn()
const getAuthorProfile = jest.fn()
jest.mock('@/lib/public-posts', () => ({
  POSTS_PAGE_SIZE: 2,
  getPublishedPostsPage: (page: number) => getPublishedPostsPage(page),
  getAuthorsList: () => getAuthorsList(),
  getAuthorProfile: (u: string) => getAuthorProfile(u),
}), { virtual: true })

import Home from '../../../templates/projects/blog/templates/(public)/page'
import * as home from '../../../templates/projects/blog/templates/(public)/page'
import * as pageN from '../../../templates/projects/blog/templates/(public)/page/[page]/page'
import AuthorsPage from '../../../templates/projects/blog/templates/(public)/authors/page'
import * as authors from '../../../templates/projects/blog/templates/(public)/authors/page'
import AuthorPage from '../../../templates/projects/blog/templates/(public)/author/[username]/page'

const post = (n: number) => ({ id: `p${n}`, title: `Post ${n}`, slug: `post-${n}`, excerpt: null, featuredImage: null, category: null, publishedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', readingTime: 2, categories: [], authorName: 'Ana', authorUsername: 'ana', authorImage: null })

/** Renders an element whose component is async (a server component), which renderToStaticMarkup cannot do itself. */
async function html(el: React.ReactElement): Promise<string> {
  let node = el
  while (typeof node.type === 'function') {
    const next = await (node.type as (props: unknown) => unknown)(node.props)
    if (typeof next !== 'object' || next === null || !('type' in next)) break
    node = next as React.ReactElement
  }
  return renderToStaticMarkup(node)
}

beforeEach(() => {
  getPublishedPostsPage.mockReset().mockResolvedValue({ posts: [post(1), post(2)], total: 5 })
  getAuthorsList.mockReset().mockResolvedValue([{ id: 'u1', name: 'Ana', username: 'ana', bio: 'Writes', image: null, postCount: 2 }])
  getAuthorProfile.mockReset().mockResolvedValue(null)
})

test('the home has the h1, a link to each post and its author, and a link to the next page', async () => {
  const out = await html(await Home())
  expect(out).toContain('<h1')
  expect(out).toContain('{publicFeed.title}')
  expect(out).toContain('href="/posts/post-1"')
  expect(out).toContain('href="/posts/post-2"')
  expect(out).toContain('href="/author/ana"')
  expect(out).toContain('data-variant="featured"')
  expect(out).toContain('<a href="/page/2" rel="next">')
  expect(out).not.toContain('rel="prev"')
  expect(getPublishedPostsPage).toHaveBeenCalledWith(1)
})

test('the home metadata has its own title, description and canonical', async () => {
  expect(await home.generateMetadata()).toEqual({ title: '{publicFeed.title} | Site', description: '{publicFeed.subtitle}', path: '/' })
})

test('page 2 links back to the home and on, is its own canonical, and has no featured card', async () => {
  const render = async (page: string) => {
    const el = pageN.default({ params: Promise.resolve({ page }) }) as React.ReactElement<{ children: React.ReactElement<{ params: Promise<{ page: string }> }> }>
    const inner = el.props.children
    return html(inner)
  }
  getPublishedPostsPage.mockResolvedValue({ posts: [post(3), post(4)], total: 5 })
  const out = await render('2')
  expect(out).toContain('<a href="/" rel="prev">')
  expect(out).toContain('<a href="/page/3" rel="next">')
  expect(out).not.toContain('data-variant="featured"')
  expect((await pageN.generateMetadata({ params: Promise.resolve({ page: '2' }) })).path).toBe('/page/2')
  await expect(render('4')).rejects.toThrow('NEXT_NOT_FOUND') // 5 posts, 2 a page: 3 pages
  await expect(render('abc')).rejects.toThrow('NEXT_NOT_FOUND')
  // page 1 is the home's content, canonical at the home
  expect(await render('1')).toContain('data-variant="featured"')
  expect(await pageN.generateMetadata({ params: Promise.resolve({ page: '1' }) })).toMatchObject({ path: '/', title: '{publicFeed.title}' })
})

test('/authors has the h1 and a link to every author, and its own metadata', async () => {
  const html = renderToStaticMarkup(await AuthorsPage())
  expect(html).toContain('{authors.title}')
  expect(html).toContain('href="/author/ana"')
  expect(await authors.generateMetadata()).toMatchObject({ title: '{authors.title}', description: '{authors.subtitle}', path: '/authors' })
})

test('the author page has the h1, the posts as links and a Person JSON-LD; an unknown author is the not-found text', async () => {
  getAuthorProfile.mockResolvedValue({
    author: { id: 'u1', name: 'Ana', username: 'ana', bio: 'Writes', image: null, socialTwitter: null, socialLinkedin: null, socialWebsite: 'https://ana.test' },
    posts: [post(1)], totalPosts: 1,
  })
  const html = renderToStaticMarkup(await AuthorPage({ params: Promise.resolve({ username: 'ana' }) }))
  expect(html).toMatch(/<h1[^>]*>Ana<\/h1>/)
  expect(html).toContain('href="/posts/post-1"')
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1])
  expect(ld).toMatchObject({ '@type': 'Person', name: 'Ana', description: 'Writes', sameAs: ['https://ana.test'] })

  getAuthorProfile.mockResolvedValue(null)
  const missing = renderToStaticMarkup(await AuthorPage({ params: Promise.resolve({ username: 'nobody' }) }))
  expect(missing).toContain('{author.notFound}')
  expect(missing).not.toContain('<h1')
})
