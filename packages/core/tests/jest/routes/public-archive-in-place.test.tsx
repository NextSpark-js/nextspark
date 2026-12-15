/**
 * The plain pages of an entity's archive render in place (#724): the archive, the catch-all it is served at without a base
 * path and `page/[page]` are registered when their factories run; the search variant, which reads `searchParams`, is not;
 * and `publicArchivesInPlace: false` leaves every archive behind its boundary.
 */
let store: { route?: unknown } | undefined
let appConfig: Record<string, unknown> = {}
jest.mock('next/dist/server/app-render/work-async-storage.external', () => ({ workAsyncStorage: { getStore: () => store } }))
jest.mock('@nextsparkjs/core/lib/config/config-sync', () => ({ get APP_CONFIG_MERGED() { return appConfig } }))
jest.mock('next/cache', () => ({ cacheLife: jest.fn(), cacheTag: jest.fn() }))
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@nextsparkjs/core/components/public/entities/PublicEntityGrid', () => ({ PublicEntityGrid: () => null, readAnonymous: jest.fn() }))
jest.mock('@nextsparkjs/core/lib/seo/page-metadata', () => ({ pageMetadata: jest.fn() }))
jest.mock('@nextsparkjs/core/lib/i18n/public-translations', () => ({ getPublicLocale: async () => 'en', getPublicTranslations: async () => Object.assign((key: string) => key, { has: () => false }) }))

import type { EntityConfig } from '../../../src/lib/entities/types'

const entity = (slug: string, access: object) => ({ slug, fields: [], enabled: true, names: { singular: slug, plural: slug }, access, ui: { public: { hasArchivePage: true } } }) as unknown as EntityConfig

/** The archive module and the registry it fills, fresh (both keep state at module level). */
function load(config: Record<string, unknown> = {}) {
  appConfig = config
  let archive!: typeof import('../../../src/routes/_internal/public-archive-route.cc')
  let inPlace!: typeof import('../../../src/lib/render-in-place')
  jest.isolateModules(() => {
    archive = require('../../../src/routes/_internal/public-archive-route.cc')
    inPlace = require('../../../src/lib/render-in-place')
  })
  const at = (route: string) => { store = { route }; return inPlace.isRenderedInPlace() }
  return { archive, at }
}

test('the archive and its pages register their routes when the factories run', () => {
  const { archive, at } = load()
  expect(at('/blog')).toBe(false)
  archive.createPublicArchiveRoute(entity('posts', { public: true, basePath: '/blog' }))
  expect(at('/blog')).toBe(true)
  expect(at('/blog/[[...rest]]')).toBe(true)
  expect(at('/blog/page/[page]')).toBe(false)
  archive.createPublicArchivePageRoute(entity('posts', { public: true, basePath: '/blog' }))
  expect(at('/blog/page/[page]')).toBe(true)
})

test('an archive without a base path registers the route it is served at', () => {
  const { archive, at } = load()
  archive.createPublicArchiveRoute(entity('tasks', { public: true }))
  expect(at('/tasks')).toBe(true)
  expect(at('/tasks/[[...rest]]')).toBe(true)
})

test('the search variant reads searchParams, so it keeps its boundary', () => {
  const { archive, at } = load()
  const config = entity('posts', { public: true, basePath: '/blog' })
  archive.createPublicArchiveRoute(config)
  archive.createPublicArchivePageRoute(config)
  archive.createPublicArchiveSearchRoute(config)
  expect(at('/blog/page/search')).toBe(false)
})

test('publicArchivesInPlace: false keeps every archive behind its boundary', () => {
  const { archive, at } = load({ publicArchivesInPlace: false })
  const config = entity('posts', { public: true, basePath: '/blog' })
  archive.createPublicArchiveRoute(config)
  archive.createPublicArchivePageRoute(config)
  for (const route of ['/blog', '/blog/[[...rest]]', '/blog/page/[page]']) expect(at(route)).toBe(false)
})
