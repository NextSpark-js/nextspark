/**
 * @jest-environment node
 *
 * Blog public post page: it is a server component, so the HTML carries the post, the metadata is the post's, and a slug
 * with no published post is a real notFound() (#493). As a client component it fetched in an effect: the server HTML
 * was empty and an unknown slug answered like an existing one.
 */
import { Suspense, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

class NotFound extends Error {}
jest.mock('next/navigation', () => ({ notFound: () => { throw new NotFound('NEXT_NOT_FOUND') } }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
// sanitize-html is ESM, which this jest cannot load; what it removes is tested in tests/node/block-html-sanitizing.test.ts
const sanitizeBlockHtml = jest.fn((html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ''))
jest.mock('@nextsparkjs/core/lib/blocks/sanitize-html', () => ({ sanitizeBlockHtml: (html: string) => sanitizeBlockHtml(html) }))
jest.mock('@nextsparkjs/core/lib/seo/page-metadata', () => ({
  pageMetadata: (m: { title: string; description: string; path: string }) => ({ title: m.title, description: m.description, alternates: { canonical: m.path } }),
}))
// the page's texts come from the template catalog: here a key shows as `{key}` so the test sees which one is read
jest.mock('@nextsparkjs/core/lib/i18n/public-translations', () => ({ getPublicTranslations: async () => (key: string) => `{${key}}` }))
// the old client page's own import: lets the suite reach its assertions
jest.mock('@/lib/sanitize-post-html', () => ({ sanitizePostHtml: (html: string) => html }), { virtual: true })
jest.mock('@/lib/lazy-images', () => jest.requireActual('../../../templates/projects/blog/lib/lazy-images'), { virtual: true })
jest.mock('@/lib/article-css', () => ({ ARTICLE_CSS: '.article-content{margin:0}' }), { virtual: true })
jest.mock('@/components/public/ReadingProgress', () => ({ ReadingProgress: () => null }), { virtual: true })
jest.mock('@/components/public/PostDate', () => ({ PostDate: ({ value }: { value: string }) => <time>date:{value}</time> }), { virtual: true })
jest.mock('@/components/public/AuthorBio', () => ({
  AuthorBio: (props: { name: string; username?: string | null; bio?: string | null; socialLinks: { type: string; url: string }[] }) => (
    <aside data-author>{props.name}|{props.username}|{props.bio}|{props.socialLinks.map(l => `${l.type}:${l.url}`).join(',')}</aside>
  ),
}), { virtual: true })
jest.mock('@/components/public/RelatedPosts', () => ({ RelatedPosts: ({ posts, title, minReadLabel }: { posts: { title: string }[]; title: string; minReadLabel: string }) => <ul data-related={`${title}|${minReadLabel}`}>{posts.map(p => <li key={p.title}>{p.title}</li>)}</ul> }), { virtual: true })

const getPublishedPostBySlug = jest.fn()
const getRelatedPosts = jest.fn()
const getPostAuthor = jest.fn()
const getPostCategories = jest.fn()
jest.mock('@/lib/public-posts', () => ({
  getPublishedPostBySlug: (slug: string) => getPublishedPostBySlug(slug),
  getRelatedPosts: (id: string) => getRelatedPosts(id),
  getPostAuthor: (userId: string | null) => getPostAuthor(userId),
  getPostCategories: (id: string) => getPostCategories(id),
  tagsOf: (tags: unknown) => (Array.isArray(tags) ? tags : []),
}), { virtual: true })

import PostPage, * as postPage from '../../../templates/projects/blog/templates/(public)/posts/[slug]/page'

const post = {
  id: 'p1',
  userId: 'u1',
  title: 'A post about caching',
  slug: 'a-post-about-caching',
  content: '<p>The body of the post.</p><script>globalThis.pwned = 1</script>',
  excerpt: 'Why caching matters',
  featuredImage: null,
  category: null,
  tags: [],
  publishedAt: '2026-01-02T00:00:00.000Z',
  createdAt: '2025-12-30T00:00:00.000Z',
}

beforeEach(() => {
  getPublishedPostBySlug.mockReset().mockImplementation(async (slug: string) => (slug === post.slug ? post : null))
  getPostAuthor.mockReset().mockResolvedValue({
    name: 'Lucia Perez', username: 'lucia_p', bio: 'Writes about food', image: null,
    socialTwitter: 'https://x.test/lucia', socialLinkedin: null, socialWebsite: 'https://lucia.test',
  })
  getPostCategories.mockReset().mockResolvedValue([])
  getRelatedPosts.mockReset().mockResolvedValue([{ id: 'p2', title: 'Another post', slug: 'another', featuredImage: null, content: null }])
})

const params = (slug: string) => Promise.resolve({ slug })

/**
 * The page awaits `params` behind a Suspense boundary of its own (Cache Components: without it the dev server reports
 * runtime data outside <Suspense> and a navigation to a post waits for the request). Renders what is inside it.
 */
async function renderPost(slug: string) {
  const page = PostPage({ params: params(slug) }) as ReactElement<{ children: ReactElement<{ params: Promise<{ slug: string }> }> }>
  expect(page.type).toBe(Suspense)
  const post = page.props.children
  return (post.type as (props: typeof post.props) => Promise<ReactElement>)(post.props)
}

test('is not a client component', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const source = require('fs').readFileSync(require.resolve('../../../templates/projects/blog/templates/(public)/posts/[slug]/page.tsx'), 'utf8')
  expect(source).not.toMatch(/^\s*['"]use client['"]/m)
})

test('the server render carries the title, the body and the related posts, with the body sanitised', async () => {
  const html = renderToStaticMarkup(await renderPost(post.slug))
  expect(html).toContain('A post about caching')
  expect(html).toContain('The body of the post.')
  expect(html).toContain('Another post')
  expect(sanitizeBlockHtml).toHaveBeenCalledWith(post.content)
  expect(html).not.toContain('<script')
})

test('the categories and tags are links to their pages, encoded (#717)', async () => {
  getPostCategories.mockResolvedValue([{ name: 'Remote Work', slug: 'remote-work' }, { name: 'AI', slug: 'ai' }])
  getPublishedPostBySlug.mockResolvedValue({ ...post, tags: ['ai', 'machine learning'] })
  const html = renderToStaticMarkup(await renderPost(post.slug))
  expect(html).toContain('<a href="/category/remote-work">')
  expect(html).toContain('>Remote Work</a>')
  expect(html).toContain('href="/category/ai"')
  expect(html).toContain('href="/tag/ai"')
  expect(html).toContain('href="/tag/machine%20learning"')
  expect(html).toContain('>#machine learning</a>')
  expect(getPostCategories).toHaveBeenCalledWith('p1')
})

test('the images of the body load lazily and decode async, and keep the size and the loading the author set (#717)', async () => {
  getPublishedPostBySlug.mockResolvedValue({ ...post, content: '<p>x</p><img src="/a.png" alt="A"><img src="/b.png" alt="B" width="640" height="480"><img src="/c.png" alt="C" loading="eager" /><img src="/d.png" alt="D" decoding="sync">' })
  const html = renderToStaticMarkup(await renderPost(post.slug))
  expect(html).toContain('<img src="/a.png" alt="A" loading="lazy" decoding="async">')
  expect(html).toContain('<img src="/b.png" alt="B" width="640" height="480" loading="lazy" decoding="async">')
  expect(html).toContain('<img src="/c.png" alt="C" loading="eager" decoding="async" />')
  expect(html).toContain('<img src="/d.png" alt="D" decoding="sync" loading="lazy">')
})

test('a post with no category and no tag shows neither', async () => {
  const html = renderToStaticMarkup(await renderPost(post.slug))
  expect(html).not.toContain('/category/')
  expect(html).not.toContain('/tag/')
  expect(html).not.toContain('post-taxonomy')
})

test('a markdown body gets its headings, paragraphs, code and lists, with the items inside their list (#512)', async () => {
  const markdown = '# Title\n\nIntro with **bold** and `a<b>`.\n\n## Points\n\n- one\n- two\n\n1. first\n2. second\n\n```ts\nconst x = 1 < 2\n```\n\nThe end.'
  getPublishedPostBySlug.mockResolvedValue({ ...post, content: markdown })
  await renderPost(post.slug)
  expect(sanitizeBlockHtml).toHaveBeenLastCalledWith(
    '<h1>Title</h1><p>Intro with <strong>bold</strong> and <code>a&lt;b&gt;</code>.</p><h2>Points</h2>' +
      '<ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol><pre><code>const x = 1 &lt; 2</code></pre><p>The end.</p>',
  )
})

test('the post page carries the article styles inline, and imports no stylesheet that a link to a post would preload (#552)', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const source = require('fs').readFileSync(require.resolve('../../../templates/projects/blog/templates/(public)/posts/[slug]/page.tsx'), 'utf8')
  expect(source).not.toMatch(/^import '.*\.css'$/m)
  expect(renderToStaticMarkup(await renderPost(post.slug))).toContain('<style>.article-content{margin:0}</style>')
})

test('the inline article styles are the rules of .article-content, with no stylesheet file left behind (#552)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync, existsSync } = require('fs')
  const css = readFileSync(require.resolve('../../../templates/projects/blog/lib/article-css.ts'), 'utf8')
  expect(css).toContain('export const ARTICLE_CSS')
  expect(css).toContain('.article-content h2')
  expect(existsSync(require.resolve('../../../templates/projects/blog/package.json').replace('package.json', 'styles/article.css'))).toBe(false)
})

test('a post published without a date shows its creation date instead of a placeholder (#542)', async () => {
  expect(renderToStaticMarkup(await renderPost(post.slug))).toContain('date:2026-01-02T00:00:00.000Z')
  getPublishedPostBySlug.mockResolvedValue({ ...post, publishedAt: null })
  expect(renderToStaticMarkup(await renderPost(post.slug))).toContain('date:2025-12-30T00:00:00.000Z')
})

test('a slug with no published post is a notFound(), and the related posts are not read', async () => {
  await expect(renderPost('does-not-exist')).rejects.toBeInstanceOf(NotFound)
  expect(getRelatedPosts).not.toHaveBeenCalled()
})

test('generateMetadata gives the post its own title and description', async () => {
  const metadata = await postPage.generateMetadata({ params: params(post.slug) })
  expect(metadata).toMatchObject({ title: 'A post about caching', description: 'Why caching matters' })
})

test('generateMetadata of an unknown slug is not indexed', async () => {
  const metadata = await postPage.generateMetadata({ params: params('does-not-exist') })
  expect(metadata.robots).toMatchObject({ index: false })
})

test('the author card is the post\'s own author, with the links the profile has, not a fixed author (#708)', async () => {
  const html = renderToStaticMarkup(await renderPost(post.slug))
  expect(getPostAuthor).toHaveBeenCalledWith('u1')
  expect(html).toContain('Lucia Perez|lucia_p|Writes about food|twitter:https://x.test/lucia,website:https://lucia.test')
  expect(html).not.toContain('John Writer')
})

test('a post whose author is gone has no author card instead of a made-up one (#708)', async () => {
  getPostAuthor.mockResolvedValue(null)
  expect(renderToStaticMarkup(await renderPost(post.slug))).not.toContain('data-author')
})

test('the fixed texts of the page are read from the catalog in the page\'s language, not written in English (#708)', async () => {
  const html = renderToStaticMarkup(await renderPost(post.slug))
  for (const key of ['post.backToBlog', 'post.share', 'post.save', 'post.backToAll', 'meta.minRead']) expect(html).toContain(`{${key}}`)
  expect(html).toContain('data-related="{post.related}|{meta.minRead}"')
  expect(html).toMatch(/\d+ \{meta\.minRead\}/)
  for (const english of ['Back to Blog', 'min read', '>Share<', '>Save<', 'You might also like']) expect(html).not.toContain(english)
})
