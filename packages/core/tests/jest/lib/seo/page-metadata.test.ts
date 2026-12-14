/**
 * Metadata of the public pages (#365): a canonical link and Open Graph tags next to the title and description, resolved
 * against the app URL the public layout declares as `metadataBase`.
 */
jest.mock('@nextsparkjs/core/lib/config/public-config-client', () => ({ APP_NAME: 'Test App' }))
jest.mock('next-intl/server', () => ({ getLocale: async () => 'en', getMessages: async () => ({}), getTranslations: async () => (key: string) => key }))
jest.mock('next-intl', () => ({ NextIntlClientProvider: () => null }))
jest.mock('@nextsparkjs/core/components/public/entities/PublicEntityGrid', () => ({ PublicEntityGrid: () => null }))

import { resolveAppUrl } from '../../../../src/lib/utils/base-url'
import { pageMetadata } from '../../../../src/lib/seo/page-metadata'
import { defaultMetadata } from '../../../../src/routes/_internal/public-layout'
import { createPublicArchiveMetadata } from '../../../../src/routes/_internal/public-archive-route'
import type { EntityConfig } from '../../../../src/lib/entities/types'

const origin = resolveAppUrl().replace(/\/+$/, '')

describe('pageMetadata', () => {
  it('carries the canonical path and repeats title and description in Open Graph', () => {
    expect(pageMetadata({ title: 'Support', description: 'Get help', path: '/support' })).toEqual({
      title: 'Support',
      description: 'Get help',
      alternates: { canonical: `${origin}/support` },
      openGraph: { type: 'website', siteName: 'Test App', title: 'Support', description: 'Get help', url: `${origin}/support` },
    })
  })
})

describe('pageMetadata for an article with an image (#725)', () => {
  afterEach(() => {
    delete process.env.__NEXT_ROUTER_BASEPATH
  })

  it('says article, carries the times and the image, and asks for the large Twitter card', () => {
    const meta = pageMetadata({
      title: 'A post', description: 'About it', path: '/posts/a-post', type: 'article',
      image: '/api/v1/media/files/1.png', publishedTime: '2026-01-02T00:00:00.000Z', modifiedTime: new Date('2026-02-03T04:05:06.000Z'),
    })
    expect(meta.openGraph).toMatchObject({
      type: 'article', publishedTime: '2026-01-02T00:00:00.000Z', modifiedTime: '2026-02-03T04:05:06.000Z',
      images: [{ url: `${origin}/api/v1/media/files/1.png` }],
    })
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', images: [`${origin}/api/v1/media/files/1.png`] })
  })

  it('keeps an absolute image URL and puts the basePath on an upload path', () => {
    process.env.__NEXT_ROUTER_BASEPATH = '/base'
    expect(pageMetadata({ title: 'T', description: 'D', path: '/x', image: 'https://cdn.test/a.png' }).openGraph?.images).toEqual([{ url: 'https://cdn.test/a.png' }])
    expect(pageMetadata({ title: 'T', description: 'D', path: '/x', image: '/api/v1/media/files/1.png' }).openGraph?.images).toEqual([{ url: `${origin}/base/api/v1/media/files/1.png` }])
  })

  it('leaves out a time that is not a date, and the times of a page that is not an article', () => {
    expect((pageMetadata({ title: 'T', description: 'D', path: '/x', type: 'article', publishedTime: 'nope' }).openGraph as Record<string, unknown>).publishedTime).toBeUndefined()
    expect((pageMetadata({ title: 'T', description: 'D', path: '/x', publishedTime: '2026-01-02' }).openGraph as Record<string, unknown>).publishedTime).toBeUndefined()
  })
})

describe('pageMetadata under a Next basePath', () => {
  afterEach(() => {
    delete process.env.__NEXT_ROUTER_BASEPATH
  })

  it('puts the basePath between the app URL and the path, as the sitemap does', () => {
    process.env.__NEXT_ROUTER_BASEPATH = '/base'
    expect(pageMetadata({ title: 'T', description: 'D', path: '/support' }).alternates?.canonical).toBe(`${origin}/base/support`)
    expect(pageMetadata({ title: 'T', description: 'D', path: '/' }).openGraph).toMatchObject({ url: `${origin}/base` })
  })
})

describe('public layout defaults', () => {
  it('resolve the relative canonical against the app URL and set the Open Graph defaults', () => {
    expect(defaultMetadata.metadataBase).toBeInstanceOf(URL)
    expect(defaultMetadata.metadataBase?.href).toBe(new URL(resolveAppUrl()).href)
    expect(defaultMetadata.title).toEqual({ template: '%s | Test App', default: 'Test App' })
    expect(defaultMetadata.openGraph).toMatchObject({ type: 'website', siteName: 'Test App' })
  })
})

describe('createPublicArchiveMetadata', () => {
  const entity = (access: Record<string, unknown>) =>
    ({ slug: 'posts', names: { singular: 'Post', plural: 'Posts' }, access }) as unknown as EntityConfig

  it('puts the canonical at the entity basePath, or at its slug without one', async () => {
    const withBase = await createPublicArchiveMetadata(entity({ basePath: '/blog' }))()
    expect(withBase.alternates?.canonical).toBe(`${origin}/blog`)
    expect(withBase.openGraph?.title).toBe('Posts')
    expect((await createPublicArchiveMetadata(entity({}))()).alternates?.canonical).toBe(`${origin}/posts`)
  })
})
