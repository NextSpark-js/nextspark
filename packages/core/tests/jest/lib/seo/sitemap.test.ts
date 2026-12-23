/**
 * #273: the sitemap builder - which URLs, lastmod, extra and excluded paths, base path - and the rows it is given.
 */
import { buildSitemap, isExcluded, isSitemapEntity, sitemapArchivePath, type BuildSitemapInput, type SitemapEntity } from '@/core/lib/seo/sitemap'
import { readEntities, readPublishedEntries } from '@/core/lib/seo/sitemap-entries'
import type { EntityConfig } from '@/core/lib/entities/types'
import { resolveSitemap } from 'next/dist/build/webpack/loaders/metadata/resolve-route-data'

const entity = (overrides: Record<string, unknown> = {}): EntityConfig =>
  ({
    slug: 'posts',
    tableName: 'posts',
    access: { public: true, basePath: '/blog' },
    builder: { enabled: true },
    ui: { public: { hasArchivePage: true } },
    ...overrides,
  }) as unknown as EntityConfig

const BASE: BuildSitemapInput = {
  origin: 'https://example.com',
}

const urls = (sitemap: ReturnType<typeof buildSitemap>) => sitemap.map(entry => entry.url)

describe('buildSitemap', () => {
  it('lists static pages and published entries, once per URL, with no hreflang alternates', () => {
    const sitemap = buildSitemap({
      ...BASE,
      staticPaths: ['/', '/support'],
      entities: [{ config: entity(), rows: [{ slug: 'first-post', updatedAt: '2026-01-02T03:04:05.000Z' }] }],
    })

    expect(urls(sitemap)).toEqual(['https://example.com/', 'https://example.com/support', 'https://example.com/blog', 'https://example.com/blog/first-post'])
    expect(sitemap.at(-1)).toEqual({
      url: 'https://example.com/blog/first-post',
      lastModified: new Date('2026-01-02T03:04:05.000Z'),
    })
  })

  it('sets lastModified from updatedAt (a Date or a string) and none for static pages or an unreadable date', () => {
    const sitemap = buildSitemap({
      ...BASE,
      staticPaths: ['/support'],
      entities: [{ config: entity(), rows: [{ slug: 'a', updatedAt: new Date('2026-03-04T00:00:00Z') }, { slug: 'b', updatedAt: 'not a date' }, { slug: 'c', updatedAt: null }] }],
    })

    expect(sitemap.find(entry => entry.url.endsWith('/support'))).not.toHaveProperty('lastModified')
    expect(sitemap.find(entry => entry.url.endsWith('/a'))!.lastModified).toEqual(new Date('2026-03-04T00:00:00Z'))
    expect(sitemap.find(entry => entry.url.endsWith('/b'))).not.toHaveProperty('lastModified')
    expect(sitemap.find(entry => entry.url.endsWith('/c'))).not.toHaveProperty('lastModified')
  })

  it('serves an entity at the site root without a prefix, and nested slugs as paths', () => {
    const pages = entity({ slug: 'pages', access: { public: true, basePath: '/', allowNestedSlugs: true }, ui: {} })
    const sitemap = buildSitemap({ ...BASE, entities: [{ config: pages, rows: [{ slug: 'about' }, { slug: 'docs/intro' }] }] })

    expect(urls(sitemap)).toEqual(['https://example.com/about', 'https://example.com/docs/intro'])
  })

  it('follows the base path', () => {
    const sitemap = buildSitemap({ ...BASE, basePath: '/app', staticPaths: ['/', '/support'], entities: [{ config: entity(), rows: [{ slug: 'x' }] }] })

    expect(urls(sitemap)).toEqual(['https://example.com/app', 'https://example.com/app/support', 'https://example.com/app/blog', 'https://example.com/app/blog/x'])
  })

  it('leaves out an entity that is not public: no builder, no public access, no base path', () => {
    const rows = [{ slug: 'secret' }]
    const entities: SitemapEntity[] = [
      { config: entity({ access: { public: false, basePath: '/blog' } }), rows },
      { config: entity({ access: { basePath: '/blog' } }), rows },
      { config: entity({ builder: { enabled: false } }), rows },
      { config: entity({ builder: undefined }), rows },
      { config: entity({ access: { public: true } }), rows },
    ]

    // the items stay out; the two without a builder still have the archive the host serves at /<slug> (#730)
    expect(urls(buildSitemap({ ...BASE, entities }))).toEqual(['https://example.com/posts'])
    expect(entities.map(({ config }) => isSitemapEntity(config))).toEqual([false, false, false, false, false])
  })

  it('adds the archive of an entity only when it has one and is not at the root', () => {
    const noArchive = entity({ ui: {} })
    const root = entity({ access: { public: true, basePath: '/' }, ui: { public: { hasArchivePage: true } } })

    expect(urls(buildSitemap({ ...BASE, entities: [{ config: noArchive, rows: [] }] }))).toEqual([])
    expect(urls(buildSitemap({ ...BASE, entities: [{ config: root, rows: [] }] }))).toEqual([])
    expect(urls(buildSitemap({ ...BASE, entities: [{ config: entity(), rows: [] }] }))).toEqual(['https://example.com/blog'])
  })

  it('lists the archive of a public entity whose items have no page, and no item (#730)', async () => {
    // `tasks` in the starter: no base path, no builder, no `hasSinglePage`; /tasks answers 200
    const tasks = entity({ slug: 'tasks', tableName: 'tasks', enabled: true, access: { public: true }, builder: undefined, ui: { public: { hasArchivePage: true, hasSinglePage: false } } })
    const run = jest.fn()
    const { entities } = await readEntities([tasks], run)

    expect(run).not.toHaveBeenCalled()
    expect(urls(buildSitemap({ ...BASE, entities }))).toEqual(['https://example.com/tasks'])
    // what the archive route answers 404 is not listed: a disabled entity without a base path, a private one, one without an archive
    for (const config of [entity({ ...tasks, enabled: false }), entity({ ...tasks, access: { public: false } }), entity({ ...tasks, ui: {} })]) {
      expect(urls(buildSitemap({ ...BASE, entities: [{ config, rows: [{ slug: 'x' }] }] }))).toEqual([])
    }
  })

  it('sitemapArchivePath: an archive at the root is the home page, and one without a base path needs `enabled` (#730)', () => {
    const archive = { public: { hasArchivePage: true, hasSinglePage: true } }
    // items with a page, archived at the root: the home page, which the static paths list
    expect(sitemapArchivePath(entity({ access: { public: true, basePath: '/' }, ui: archive }))).toBeUndefined()
    expect(sitemapArchivePath(entity({ access: { public: true, basePath: '/blog/' }, ui: archive }))).toBe('/blog')
    // no base path, no builder: the host serves /<slug>, but its route answers 404 unless the entity is `enabled`
    const plain = { slug: 'tasks', access: { public: true }, builder: undefined, ui: { public: { hasArchivePage: true } } }
    expect(sitemapArchivePath(entity({ ...plain, enabled: true }))).toBe('/tasks')
    expect(sitemapArchivePath(entity({ ...plain, enabled: undefined }))).toBeUndefined()
    expect(sitemapArchivePath(entity({ ...plain, enabled: false }))).toBeUndefined()
    // with a base path and no page for the items, `enabled: false` alone takes it out (the host does not serve it)
    const withBase = { ...plain, access: { public: true, basePath: '/archive' } }
    expect(sitemapArchivePath(entity({ ...withBase, enabled: true }))).toBe('/tasks')
    expect(sitemapArchivePath(entity({ ...withBase, enabled: false }))).toBeUndefined()
  })

  it('adds the extra urls and drops the excluded paths, exact or by prefix, from everything', () => {
    const sitemap = buildSitemap({
      ...BASE,
      staticPaths: ['/', '/support', '/legal/terms'],
      entities: [{ config: entity(), rows: [{ slug: 'keep' }, { slug: 'draft-idea' }, { slug: 'draft-two' }] }],
      urls: ['/pricing', '/support', 'relative', '/legal/privacy'],
      exclude: ['/support', '/blog/draft-*', '/legal/*'],
    })

    expect(urls(sitemap)).toEqual(['https://example.com/', 'https://example.com/blog', 'https://example.com/blog/keep', 'https://example.com/pricing'])
  })

  it('lists a URL once even when a path comes from two sources', () => {
    const sitemap = buildSitemap({ ...BASE, staticPaths: ['/blog'], entities: [{ config: entity(), rows: [{ slug: 'a' }] }], urls: ['/blog/a', '/blog'] })

    expect(urls(sitemap)).toEqual(['https://example.com/blog', 'https://example.com/blog/a'])
  })

  it('percent-encodes what a slug may carry', () => {
    const sitemap = buildSitemap({ ...BASE, entities: [{ config: entity(), rows: [{ slug: 'a b&c' }] }] })

    expect(urls(sitemap)).toContain('https://example.com/blog/a%20b%26c')
  })
})

describe('the rendered document', () => {
  it('is well-formed XML whatever the paths hold, with a & in a static page, an extra url and a slug', () => {
    const sitemap = buildSitemap({
      ...BASE,
      staticPaths: ['/terms&conditions', "/it's"],
      urls: ['/a&b=c', '/q"<x>'],
      entities: [{ config: entity(), rows: [{ slug: 'a&b' }] }],
    })
    const xml = resolveSitemap(sitemap)

    const parsed = new DOMParser().parseFromString(xml, 'application/xml')
    expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0)
    const locs = Array.from(parsed.getElementsByTagName('loc')).map(loc => loc.textContent)
    expect(locs).toContain('https://example.com/terms&conditions')
    expect(locs).toContain('https://example.com/a&b=c')
    expect(locs).toContain('https://example.com/blog/a%26b')
    expect(xml).toContain('<loc>https://example.com/terms&amp;conditions</loc>')
    expect(xml).not.toContain('xhtml:link')
  })
})

describe('isExcluded', () => {
  it('matches an exact path, or the prefix before a trailing *', () => {
    expect(isExcluded('/a', ['/a'])).toBe(true)
    expect(isExcluded('/a/b', ['/a'])).toBe(false)
    expect(isExcluded('/a/b', ['/a/*'])).toBe(true)
    expect(isExcluded('/a', ['/a/*'])).toBe(false)
    expect(isExcluded('/anything', undefined)).toBe(false)
  })
})

describe('readPublishedEntries', () => {
  const row = (slug: string) => ({ slug, updatedAt: '2026-01-01' })

  it('asks for published rows only, one per slug, through the entity table', async () => {
    const run = jest.fn().mockResolvedValue({ rows: [row('ok')] })

    await expect(readPublishedEntries(entity({ tableName: 'blog_posts' }), run, 10)).resolves.toEqual([row('ok')])

    const [sql, params] = run.mock.calls[0]
    expect(sql).toContain('FROM "blog_posts"')
    expect(sql).toContain("WHERE status = 'published'")
    expect(sql).toContain('GROUP BY slug')
    expect(params).toEqual([10])
  })

  it('leaves out a scheduled row of an entity with a publishing date, and asks nothing more of one without (#542)', async () => {
    const run = jest.fn().mockResolvedValue({ rows: [] })
    await readPublishedEntries(entity({ fields: [{ name: 'publishedAt', type: 'datetime' }] }), run)
    expect(run.mock.calls[0][0]).toContain(`WHERE status = 'published' AND ("publishedAt" IS NULL OR "publishedAt" <= NOW()) AND noindex IS NOT TRUE GROUP BY slug`)
    await readPublishedEntries(entity({ fields: [{ name: 'title', type: 'text' }] }), run)
    expect(run.mock.calls[1][0]).not.toContain('publishedAt')
  })

  it('leaves out a noindex row only for an entity whose editor has the SEO section (#621)', async () => {
    const run = jest.fn().mockResolvedValue({ rows: [] })
    await readPublishedEntries(entity({ builder: { enabled: true } }), run)
    await readPublishedEntries(entity({ builder: { enabled: true, seo: true } }), run)
    expect(run.mock.calls[0][0]).toContain("WHERE status = 'published' AND noindex IS NOT TRUE GROUP BY slug")
    expect(run.mock.calls[1][0]).toContain('AND noindex IS NOT TRUE')
    // No SEO columns on these tables: the query does not name noindex
    await readPublishedEntries(entity({ builder: { enabled: true, seo: false } }), run)
    await readPublishedEntries(entity({ builder: undefined }), run)
    expect(run.mock.calls[2][0]).not.toContain('noindex')
    expect(run.mock.calls[3][0]).not.toContain('noindex')
  })

  it('drops slugs the public route answers not found for', async () => {
    const rows = ['ok', 'v1.0', 'logo.png', 'robots.txt', '-leading', 'with space', 'nested/slug', 'x'.repeat(201)].map(row)
    const run = jest.fn().mockResolvedValue({ rows })

    // base path /blog: `[...slug]`, so a nested slug is served
    expect((await readPublishedEntries(entity(), run)).map(r => r.slug)).toEqual(['ok', 'v1.0', 'nested/slug'])
    // the site root without nested slugs: `[slug]`, one segment only
    const root = entity({ access: { public: true, basePath: '/' } })
    expect((await readPublishedEntries(root, run)).map(r => r.slug)).toEqual(['ok', 'v1.0'])
  })

  it('drops a slug of an entity at the site root that one of core\'s routes answers', async () => {
    const run = jest.fn().mockResolvedValue({ rows: ['about', 'dashboard', 'Login', 'login-help', 'api/x'].map(row) })
    const root = entity({ access: { public: true, basePath: '/', allowNestedSlugs: true } })

    expect((await readPublishedEntries(root, run)).map(r => r.slug)).toEqual(['about', 'login-help'])
    // under a base path of its own nothing is shadowed
    expect((await readPublishedEntries(entity(), run)).map(r => r.slug)).toEqual(['about', 'dashboard', 'Login', 'login-help', 'api/x'])
  })

  it('refuses a table name that is not an identifier, without querying', async () => {
    const run = jest.fn()

    await expect(readPublishedEntries(entity({ tableName: 'posts"; DROP TABLE users; --' }), run)).resolves.toEqual([])
    expect(run).not.toHaveBeenCalled()
  })
})

describe('the blog template posts (#551)', () => {
  // the entity as the project declares it: a public entity with its own post page, not a builder entity
  const { postEntityConfig } = jest.requireActual('../../../../templates/projects/blog/entities/posts/posts.config')

  it('is listed with /posts and /posts/<slug>, as the page answers', async () => {
    expect(isSitemapEntity(postEntityConfig)).toBe(true)
    const run = jest.fn().mockResolvedValue({ rows: [{ slug: 'hello', updatedAt: '2026-01-01' }] })
    const rows = await readPublishedEntries(postEntityConfig, run)

    expect(run.mock.calls[0][0]).toContain(`status = 'published' AND ("publishedAt" IS NULL OR "publishedAt" <= NOW())`)
    expect(urls(buildSitemap({ ...BASE, entities: [{ config: postEntityConfig, rows }] }))).toEqual(['https://example.com/posts', 'https://example.com/posts/hello'])
  })

  it('drops a nested slug: the post page is one `[slug]` segment, unlike the builder\'s `[...slug]`', async () => {
    const run = jest.fn().mockResolvedValue({ rows: [{ slug: 'hello' }, { slug: 'a/b' }] })
    expect((await readPublishedEntries(postEntityConfig, run)).map(r => r.slug)).toEqual(['hello'])
    expect((await readPublishedEntries(entity(), run)).map(r => r.slug)).toEqual(['hello', 'a/b'])
  })

  it('an entity with no page of its own is still left out without the builder', () => {
    expect(isSitemapEntity(entity({ builder: undefined, ui: { public: { hasSinglePage: false } } }))).toBe(false)
  })
})
