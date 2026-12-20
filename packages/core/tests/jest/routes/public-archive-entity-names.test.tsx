/**
 * @jest-environment jsdom
 *
 * #680: the public archive names the entity as the interface does (`<slug>.entity.plural` of the entity's catalog), not
 * by the config's own name, in the title, the `<title>` and the line under it; an entity without a catalog keeps its config.
 */
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'

let locale = 'es'
const catalog: Record<string, string> = {
  'posts.entity.plural': 'Publicaciones',
  'public.route.browseAll': 'Explora {entities}',
}
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@nextsparkjs/core/components/public/entities/PublicEntityGrid', () => ({ PublicEntityGrid: () => null }))
jest.mock('@nextsparkjs/core/lib/seo/page-metadata', () => ({ pageMetadata: (meta: object) => meta }))
jest.mock('@nextsparkjs/core/lib/i18n/public-translations', () => ({
  getPublicLocale: async () => locale,
  getPublicTranslations: async () =>
    Object.assign((key: string, values?: { entities?: string }) => catalog[key].replace('{entities}', values?.entities ?? ''), { has: (key: string) => key in catalog }),
}))

import { createPublicArchiveMetadata, createPublicArchiveRoute } from '../../../src/routes/_internal/public-archive-route'
import type { EntityConfig } from '../../../src/lib/entities/types'

const entity = (slug: string) =>
  ({ slug, fields: [], enabled: true, names: { singular: 'Item', plural: 'Items' }, access: { public: true, basePath: `/${slug}` }, ui: { public: { hasArchivePage: true } } }) as unknown as EntityConfig

async function renderHeading(config: EntityConfig) {
  const root = createPublicArchiveRoute(config)({ searchParams: Promise.resolve({}) }) as ReactElement<{ children: ReactElement[] }>
  const heading = root.props.children.find(child => typeof child.type === 'function' && child.type.name === 'ArchiveHeading') as ReactElement<object>
  render(await (heading.type as (props: object) => Promise<ReactElement>)(heading.props))
}

test('the heading and the line under it use the plural of the catalog', async () => {
  await renderHeading(entity('posts'))
  expect(document.querySelector('h1')?.textContent).toBe('Publicaciones')
  expect(document.querySelector('p')?.textContent).toBe('Explora publicaciones')
})

test('the title and description of the page use it too', async () => {
  expect(await createPublicArchiveMetadata(entity('posts'))()).toMatchObject({ title: 'Publicaciones', description: 'Explora publicaciones' })
})

test.each([
  ['de', 'Beiträge', 'Beiträge'],
  ['es', 'Publicaciones', 'publicaciones'],
  ['en', 'Posts', 'posts'],
  ['fr', 'Articles', 'articles'],
])('the line under the heading in %s writes the name %s as %s', async (code, plural, inText) => {
  locale = code
  catalog['posts.entity.plural'] = plural
  catalog['public.route.browseAll'] = '{entities}'
  await renderHeading(entity('posts'))
  expect(document.querySelector('p')?.textContent).toBe(inText)
  locale = 'es'
})

test('an entity without a catalog keeps the name of its config', async () => {
  expect(await createPublicArchiveMetadata(entity('things'))()).toMatchObject({ title: 'Items' })
})
