/**
 * The cached read of the archive pages is a server reference (#724): it takes a slug, a page and a sort, checks them
 * first, reads only a public entity this process serves, and never caches a failure as an empty page.
 */
const cacheTag = jest.fn()
const readAnonymous = jest.fn()
const cacheLife = jest.fn()
jest.mock('next/cache', () => ({ cacheLife: (...a: unknown[]) => cacheLife(...a), cacheTag: (...a: unknown[]) => cacheTag(...a) }))
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@nextsparkjs/core/components/public/entities/PublicEntityGrid', () => ({ PublicEntityGrid: () => null, readAnonymous: (...a: unknown[]) => readAnonymous(...a) }))
jest.mock('@nextsparkjs/core/lib/seo/page-metadata', () => ({ pageMetadata: jest.fn() }))
jest.mock('@nextsparkjs/core/lib/i18n/public-translations', () => ({ getPublicLocale: async () => 'en', getPublicTranslations: async () => Object.assign((key: string) => key, { has: () => false }) }))

import { readArchivePage, createPublicArchiveRoute } from '../../../src/routes/_internal/public-archive-route.cc'
import type { EntityConfig } from '../../../src/lib/entities/types'

const entity = (access: object) => ({ slug: 'posts', fields: [], enabled: true, names: { singular: 'Post', plural: 'Posts' }, access, ui: { public: { hasArchivePage: true } } }) as unknown as EntityConfig
const page = { data: [{ id: 'a', createdAt: new Date('2026-01-01') }], meta: { page: 1, limit: 12, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false } }

beforeEach(() => { jest.clearAllMocks(); readAnonymous.mockResolvedValue(page) })

test('an entity no route of this process serves is an error, not an empty page', async () => {
  await expect(readArchivePage('posts', 1, 'createdAt', 'desc')).rejects.toThrow('no route of this process')
})

test('the arguments are checked before anything is read', async () => {
  createPublicArchiveRoute(entity({ public: true, basePath: '/blog' }))
  for (const args of [['../x', 1, 'createdAt', 'desc'], ['posts', 0, 'createdAt', 'desc'], ['posts', 1.5, 'createdAt', 'desc'], ['posts', 100000, 'createdAt', 'desc'], ['posts', 1, 'a b; drop', 'desc']] as const) {
    expect(await readArchivePage(...args)).toBeNull()
  }
  expect(readAnonymous).not.toHaveBeenCalled()
})

test('a public entity is read as an anonymous visitor, tagged by entity, and the entry holds JSON', async () => {
  createPublicArchiveRoute(entity({ public: true, basePath: '/blog' }))
  const result = await readArchivePage('posts', 2, 'createdAt', 'asc')
  expect(readAnonymous).toHaveBeenCalledWith(expect.objectContaining({ slug: 'posts' }), { page: 2, search: '', sortBy: 'createdAt', sortOrder: 'asc' })
  expect(cacheTag).toHaveBeenCalledWith('entity:posts')
  expect(result?.data[0].createdAt).toBe('2026-01-01T00:00:00.000Z')
})

test('a refused read throws, so it is not cached', async () => {
  createPublicArchiveRoute(entity({ public: true, basePath: '/blog' }))
  readAnonymous.mockResolvedValue(null)
  await expect(readArchivePage('posts', 1, 'createdAt', 'desc')).rejects.toThrow('refused')
})

test('an entity that is not public is never read', async () => {
  createPublicArchiveRoute(entity({ public: false, basePath: '/blog' }))
  expect(await readArchivePage('posts', 1, 'createdAt', 'desc')).toBeNull()
  expect(readAnonymous).not.toHaveBeenCalled()
})

test('while building, a failed read answers an expiring marker instead of throwing, and is not cached (#724)', async () => {
  const phase = process.env.NEXT_PHASE
  process.env.NEXT_PHASE = 'phase-production-build'
  createPublicArchiveRoute(entity({ public: true, basePath: '/blog' }))
  readAnonymous.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5432'))
  await expect(readArchivePage('posts', 1, 'createdAt', 'desc')).resolves.toEqual({ deferredRead: 'connect ECONNREFUSED 127.0.0.1:5432' })
  expect(cacheLife).toHaveBeenCalledWith({ stale: 0, revalidate: 0, expire: 0 })
  process.env.NEXT_PHASE = phase
})
