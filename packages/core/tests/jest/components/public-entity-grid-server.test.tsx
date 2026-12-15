/**
 * The archive grid of a public entity renders its first page on the server (#724): the items are real links in the
 * HTML, the pages are `?page=N` links, and the read is the anonymous list of the API (published, date come).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@/core/lib/i18n/public-translations', () => ({
  getPublicLocale: async () => 'en',
  getPublicTranslations: async () => (key: string, values?: Record<string, unknown>) => `${key}${values ? JSON.stringify(values) : ''}`,
}))

import { harness } from '../api/entity/__helpers__/generic-handler-harness'
import { PublicEntityGrid } from '@/core/components/public/entities/PublicEntityGrid'
import { SYSTEM_TIMESTAMP_FIELDS } from '@/core/lib/entities/system-fields'
import type { EntityConfig } from '@/core/lib/entities/types'

const { mocks } = harness

const field = (name: string, extra: object = {}) => ({ name, type: 'text', api: { readOnly: false }, display: { label: name, showInList: true }, ...extra })
const posts = {
  slug: 'posts', tableName: 'posts', enabled: true, names: { singular: 'post', plural: 'Posts' },
  access: { api: true, public: true, shared: true, basePath: '/blog' },
  builder: { enabled: true },
  fields: [field('title'), field('slug'), field('excerpt'), field('status'), field('publishedAt', { type: 'datetime' })],
} as unknown as EntityConfig

const rows = (count: number, total: number) => Array.from({ length: count }, (_, i) => ({
  id: `id-${i}`, slug: `post-${i}`, title: `Post title ${i}`, excerpt: `Excerpt ${i}`, status: 'published', createdAt: new Date('2026-01-02T00:00:00Z'), total_count: String(total),
}))

async function render(searchParams: Record<string, string> = {}, props: object = {}) {
  return renderToStaticMarkup(await PublicEntityGrid({
    entityType: 'posts', entitySlug: 'posts', entityConfig: posts, basePath: '/blog', searchParams, timestampFields: SYSTEM_TIMESTAMP_FIELDS, ...props,
  }))
}

const listCall = () => mocks.queryWithRLS.mock.calls.find(([sql]: [string]) => sql.includes('FROM "posts"')) as [string, unknown[], unknown]

beforeEach(() => harness.reset())

test('the items are links, with title and excerpt, in the server HTML', async () => {
  mocks.queryWithRLS.mockResolvedValue(rows(3, 3))
  const html = await render()
  expect(html).toContain('href="/blog/post-0"')
  expect(html).toContain('href="/blog/post-2"')
  expect(html).toContain('Post title 1')
  expect(html).toContain('Excerpt 1')
  expect(html).not.toContain('rel="next"')
})

test('the read is the anonymous one: published only, the publishing date come, no user, 12 per page', async () => {
  mocks.queryWithRLS.mockResolvedValue(rows(1, 1))
  await render()
  const [sql, params, userId] = listCall()
  expect(sql).toContain(`t."status" = 'published'`)
  expect(sql).toContain(`t."publishedAt" IS NULL OR t."publishedAt" <= NOW()`)
  expect(userId).toBeNull()
  expect(params).toEqual(expect.arrayContaining([12, 0]))
})

test('the pages of the plain listing are paths: next on the first, prev and next in the middle, prev on the last, the first page is the archive', async () => {
  mocks.queryWithRLS.mockResolvedValue(rows(12, 30))
  const link = (html: string, rel: string) => html.match(new RegExp(`<a [^>]*rel="${rel}"[^>]*href="([^"]*)"|<a [^>]*href="([^"]*)"[^>]*rel="${rel}"`))?.slice(1).find(Boolean)
  const first = await render({}, { searchParams: undefined, page: 1, archivePath: '/blog' })
  expect(link(first, 'next')).toBe('/blog/page/2')
  expect(link(first, 'prev')).toBeUndefined()
  const middle = await render({}, { searchParams: undefined, page: 2, archivePath: '/blog' })
  expect(link(middle, 'prev')).toBe('/blog')
  expect(link(middle, 'next')).toBe('/blog/page/3')
  expect(listCall()[1]).toEqual(expect.arrayContaining([12, 12]))
  const last = await render({}, { searchParams: undefined, page: 3, archivePath: '/blog' })
  expect(link(last, 'prev')).toBe('/blog/page/2')
  expect(link(last, 'next')).toBeUndefined()
  expect(last).toContain('aria-current="page"')
})

test('the variant keeps its parameters in the pager, and the pager uses the read page, not the raw parameter (#724)', async () => {
  mocks.queryWithRLS.mockResolvedValue(rows(12, 30))
  const html = await render({ search: 'a b', page: '99999999999999999999' }, { archivePath: '/blog' })
  expect(html).toContain('href="/blog/page/search?search=a+b&amp;page=2"')
  expect(html).not.toContain('99999999999999999999')
  expect(html).toMatch(/aria-current="page"[^>]*>1<|>1<\/a>/)
})

test('a page past the last one is a 404, not an empty listing', async () => {
  mocks.queryWithRLS.mockResolvedValue([])
  await expect(render({}, { searchParams: undefined, page: 9, archivePath: '/blog' })).rejects.toThrow('NEXT_NOT_FOUND')
  await expect(render({ page: '9' }, { archivePath: '/blog' })).rejects.toThrow('NEXT_NOT_FOUND')
})

test('the plain listing reads through the source it is given', async () => {
  const read = jest.fn(async () => ({ data: rows(1, 1), meta: { page: 1, limit: 12, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false } }))
  const html = await render({}, { searchParams: undefined, page: 1, archivePath: '/blog', read })
  expect(read).toHaveBeenCalledWith({ page: 1, search: '', sortBy: 'createdAt', sortOrder: 'desc' })
  expect(html).toContain('href="/blog/post-0"')
  expect(mocks.queryWithRLS).not.toHaveBeenCalled()
})

test('the controls go to the variant and leave out what is empty or default', async () => {
  mocks.queryWithRLS.mockResolvedValue(rows(1, 1))
  const html = await render({}, { searchParams: undefined, page: 1, archivePath: '/blog' })
  expect(html).toContain('action="/blog/page/search"')
  expect(html).not.toMatch(/type="hidden"/)
  expect(html).toContain('href="/blog/page/search?order=asc"')
  expect(html).toContain('href="/blog/page/search?view=list"')
  const sorted = await render({ sort: 'updatedAt', order: 'asc', search: 'x' }, { archivePath: '/blog' })
  expect(sorted).toContain('name="sort" value="updatedAt"')
  expect(sorted).toContain('name="order" value="asc"')
  expect(sorted).toContain('<details')
})

test('an empty listing says so, and the pagination links keep the search', async () => {
  mocks.queryWithRLS.mockResolvedValue([])
  expect(await render({ search: 'nothing' })).toContain('noneFound')
  mocks.queryWithRLS.mockResolvedValue(rows(12, 30))
  expect(await render({ search: 'a b' }, { archivePath: '/blog' })).toContain('page=2')
})

test('the grid is a server component: no client directive, no browser fetch, no hooks, and no call into @nextsparkjs/ui, whose bundle is a client module', () => {
  for (const file of ['PublicEntityGrid.tsx', 'PublicEntityCard.tsx']) {
    const source = readFileSync(join(__dirname, '../../../src/components/public/entities', file), 'utf8')
    expect(source).not.toMatch(/['"]use client['"]/)
    expect(source).not.toMatch(/\bfetch\(|useState|useEffect|useTranslations|buttonVariants/)
  }
})
