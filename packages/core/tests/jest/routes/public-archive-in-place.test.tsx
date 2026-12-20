/**
 * The plain pages of an entity's archive render in place (#724): the first page of the archive at its base path is registered when the facade's factory call asks for it; `page/[page]`, with an address for every number, and the
 * search variant, which reads `searchParams`, are not. Whether the host's facade asks is decided when it is generated, from `publicArchivesInPlace: true` (host-entities.test.mjs).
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

test('the facade asks for the first page of the archive, and no page of the archive registers itself', () => {
  const { archive, at } = load()
  const config = entity('posts', { public: true, basePath: '/blog' })
  expect(at('/blog')).toBe(false)
  archive.createPublicArchiveRoute(config, true)
  expect(at('/blog')).toBe(true)
  // `<archive>/page/N` has an address for every number: a not-found rendered in place would be stored for each
  archive.createPublicArchivePageRoute(config)
  expect(at('/blog/page/[page]')).toBe(false)
})

test('a page of a project that calls the factory without asking keeps its boundary', () => {
  const { archive, at } = load()
  archive.createPublicArchiveRoute(entity('posts', { public: true, basePath: '/blog' }))
  expect(at('/blog')).toBe(false)
})

test('the search variant reads searchParams, so it keeps its boundary', () => {
  const { archive, at } = load()
  const config = entity('posts', { public: true, basePath: '/blog' })
  archive.createPublicArchiveRoute(config, true)
  archive.createPublicArchiveSearchRoute(config)
  expect(at('/blog/page/search')).toBe(false)
})

describe('development warning when the merged config says true but the generated page does not ask', () => {
  const run = (config: Record<string, unknown>, ...args: [boolean?]) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const previous = process.env.NODE_ENV
    ;(process.env as Record<string, string>).NODE_ENV = 'development'
    try {
      load(config).archive.createPublicArchiveRoute(entity('posts', { public: true, basePath: '/blog' }), ...args)
      return warn.mock.calls.length
    } finally {
      ;(process.env as Record<string, string>).NODE_ENV = previous
      warn.mockRestore()
    }
  }

  test('a generated page passes an explicit false: it warns', () => {
    expect(run({ publicArchivesInPlace: true }, false)).toBe(1)
  })

  test('a page of the project that calls the factory without the argument does not', () => {
    expect(run({ publicArchivesInPlace: true })).toBe(0)
  })

  test('with the option off, or read as true by the generator, it is silent', () => {
    expect(run({}, false)).toBe(0)
    expect(run({ publicArchivesInPlace: true }, true)).toBe(0)
  })
})
