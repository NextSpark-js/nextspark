/**
 * The archive is paginated by path (#724): `<archive>/page/N` is page N, `<archive>/page/search` the dynamic variant,
 * every page's canonical is its own path, and the host prerenders the pages that exist.
 */
const catalog: Record<string, string> = { 'public.route.browseAll': 'Browse {entities}' }
const connection = jest.fn()
jest.mock('next/server', () => ({ connection: () => connection() }))
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@nextsparkjs/core/components/public/entities/PublicEntityGrid', () => ({ PublicEntityGrid: () => null, readAnonymous: jest.fn() }))
jest.mock('@nextsparkjs/core/lib/seo/page-metadata', () => ({ pageMetadata: ({ path, title }: { path: string; title: string }) => ({ title, alternates: { canonical: path } }) }))
jest.mock('@nextsparkjs/core/lib/i18n/public-translations', () => ({
  getPublicLocale: async () => 'en',
  getPublicTranslations: async () => Object.assign((key: string, values?: { entities?: string }) => (catalog[key] ?? key).replace('{entities}', values?.entities ?? ''), { has: () => false }),
}))

import { Suspense, type ReactElement } from 'react'
import { bindPublicArchiveRoutes } from '../../../src/routes/_internal/public-archive-route'
import type { EntityConfig } from '../../../src/lib/entities/types'

const config = { slug: 'posts', fields: [], enabled: true, names: { singular: 'Post', plural: 'Posts' }, access: { public: true, basePath: '/blog' }, ui: { public: { hasArchivePage: true } } } as unknown as EntityConfig
const read = jest.fn()
const routes = bindPublicArchiveRoutes({ read })

/** The props the route gives its grid: Route > div > [Suspense >] ArchiveGrid (async) > PublicEntityGrid. */
async function gridProps(page: string, searchParams: object = {}) {
  // `search` is its own route (`<archive>/page/search`, #724): on an ISR host it cannot share the pages' `revalidate`
  const root = (page === 'search'
    ? routes.createPublicArchiveSearchRoute(config)({ searchParams: Promise.resolve(searchParams) })
    : await routes.createPublicArchivePageRoute(config)({ params: Promise.resolve({ page }) })) as ReactElement<{ children: ReactElement[] }>
  // Only the variant, which reads request data, streams behind a boundary; the plain pages add no boundary of their own
  const suspense = root.props.children.find(child => child.type === Suspense) as ReactElement<{ children: ReactElement }> | undefined
  expect(Boolean(suspense)).toBe(page === 'search')
  const archiveGrid = suspense ? suspense.props.children : root.props.children.find(child => (child.type as { name?: string }).name === 'ArchiveGrid')!
  const grid = await (archiveGrid.type as (props: unknown) => Promise<ReactElement<Record<string, unknown>>>)(archiveGrid.props)
  return grid.props
}

test('page N is the plain listing at that page, with the archive path for its pager', async () => {
  const props = await gridProps('3')
  expect(props).toMatchObject({ page: 3, archivePath: '/blog' })
  expect(props.searchParams).toBeUndefined()
  expect(typeof props.read).toBe('function')
})

test('the search variant is the dynamic listing: it gets the query and reads nothing through the source', async () => {
  const props = await gridProps('search', { search: 'x' })
  expect(props.searchParams).toEqual({ search: 'x' })
  expect(props.read).toBeUndefined()
})

test.each(['0', '01', '-1', 'abc', '1e3', '123456'])('"%s" is not a page', async page => {
  await expect(gridProps(page)).rejects.toThrow('NEXT_NOT_FOUND')
})

test('a page of an entity that is not public or has no archive is a 404', async () => {
  const closed = { ...config, access: { public: false, basePath: '/blog' } } as unknown as EntityConfig
  await expect(Promise.resolve().then(() => routes.createPublicArchivePageRoute(closed)({ params: Promise.resolve({ page: '2' }) }))).rejects.toThrow('NEXT_NOT_FOUND')
})

test('every page has its own canonical; page 1 is the archive; the variant is the archive and noindex', async () => {
  const meta = (page: string) => routes.createPublicArchivePageMetadata(config)({ params: Promise.resolve({ page }) })
  expect(await meta('2')).toMatchObject({ title: 'Posts - 2', alternates: { canonical: '/blog/page/2' } })
  expect(await meta('1')).toMatchObject({ title: 'Posts', alternates: { canonical: '/blog' } })
  expect(await routes.createPublicArchiveSearchMetadata(config)()).toMatchObject({ alternates: { canonical: '/blog' }, robots: { index: false } })
  // the pages' own route does not know `search` any more
  expect(await meta('search')).toEqual({ robots: { index: false } })
  await expect(gridProps('search').then(() => routes.createPublicArchivePageRoute(config)({ params: Promise.resolve({ page: 'search' }) }))).rejects.toThrow('NEXT_NOT_FOUND')
  expect(await meta('nope')).toEqual({ robots: { index: false } })
  expect(await routes.createPublicArchiveMetadata(config)()).toMatchObject({ alternates: { canonical: '/blog' } })
})

test('the host prerenders the pages that exist (at most 100), and page 1 when there is no data to read', async () => {
  read.mockResolvedValueOnce({ data: [], meta: { totalPages: 3 } })
  expect(await routes.createPublicArchiveStaticParams(config)()).toEqual([{ page: '1' }, { page: '2' }, { page: '3' }])
  read.mockResolvedValueOnce({ data: [], meta: { totalPages: 500 } })
  expect((await routes.createPublicArchiveStaticParams(config)())).toHaveLength(100)
  read.mockResolvedValueOnce({ data: [], meta: { totalPages: 0 } })
  expect(await routes.createPublicArchiveStaticParams(config)()).toEqual([{ page: '1' }])
  read.mockRejectedValueOnce(new Error('no database'))
  expect(await routes.createPublicArchiveStaticParams(config)()).toEqual([{ page: '1' }])
})

test('an archive at the entity\'s own path (no base path) uses /<slug> for its pages', async () => {
  const own = { ...config, access: { public: true } } as unknown as EntityConfig
  expect(await routes.createPublicArchivePageMetadata(own)({ params: Promise.resolve({ page: '2' }) })).toMatchObject({ alternates: { canonical: '/posts/page/2' } })
})

describe('no database while building (#724)', () => {
  const phase = process.env.NEXT_PHASE
  afterEach(() => { process.env.NEXT_PHASE = phase })
  const query = { page: 1, search: '', sortBy: 'createdAt', sortOrder: 'desc' }

  test('a page whose read fails is left for its first request, and the list of pages falls back to page 1', async () => {
    process.env.NEXT_PHASE = 'phase-production-build'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    read.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5432'))
    const props = await gridProps('2')
    await expect((props.read as (q: typeof query) => Promise<unknown>)(query)).rejects.toThrow('ECONNREFUSED')
    expect(connection).toHaveBeenCalled()
    expect(await routes.createPublicArchiveStaticParams(config)()).toEqual([{ page: '1' }])
    expect(warn.mock.calls.some(([line]) => String(line).includes('/blog') && String(line).includes('on request'))).toBe(true)
    warn.mockRestore()
  })

  test('a marker that comes back from a persistent cache handler warns in the list of pages', async () => {
    process.env.NEXT_PHASE = 'phase-production-build'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    read.mockResolvedValue({ deferredRead: 'stored marker for /blog-cache' })
    expect(await routes.createPublicArchiveStaticParams(config)()).toEqual([{ page: '1' }])
    expect(warn.mock.calls.some(([line]) => String(line).includes('stored marker for /blog-cache'))).toBe(true)
    warn.mockRestore()
  })

  test('at request time the same failure is just an error', async () => {
    process.env.NEXT_PHASE = 'phase-production-server'
    connection.mockClear()
    read.mockRejectedValue(new Error('down'))
    const props = await gridProps('2')
    await expect((props.read as (q: typeof query) => Promise<unknown>)(query)).rejects.toThrow('down')
    expect(connection).not.toHaveBeenCalled()
  })
})
