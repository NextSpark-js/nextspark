/**
 * @jest-environment jsdom
 *
 * #702: the archive grid has no entity config in the browser, so the server route resolves what the grid shows of the
 * entity's catalog (the name on a card, the labels of the sort list) in the page's locale and passes it as props.
 */
import type { ReactElement } from 'react'

const catalog: Record<string, string> = {
  'posts.entity.singular': 'publicación',
  'posts.fields.createdAt.label': 'Creado',
}
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@nextsparkjs/core/components/public/entities/PublicEntityGrid', () => ({ PublicEntityGrid: () => null }))
jest.mock('@nextsparkjs/core/lib/seo/page-metadata', () => ({ pageMetadata: (meta: object) => meta }))
jest.mock('@nextsparkjs/core/lib/i18n/public-translations', () => ({
  getPublicLocale: async () => 'es',
  getPublicTranslations: async () => Object.assign((key: string) => catalog[key], { has: (key: string) => key in catalog }),
}))

import { createPublicArchiveRoute } from '../../../src/routes/_internal/public-archive-route'
import type { EntityConfig } from '../../../src/lib/entities/types'

const posts = { slug: 'posts', fields: [], enabled: true, names: { singular: 'post', plural: 'Posts' }, access: { public: true, basePath: '/posts' }, ui: { public: { hasArchivePage: true } } } as unknown as EntityConfig

async function gridProps(config: EntityConfig) {
  const root = createPublicArchiveRoute(config)({ searchParams: Promise.resolve({}) }) as ReactElement<{ children: ReactElement[] }>
  const archiveGrid = root.props.children.find(child => (child.type as { name?: string }).name === 'ArchiveGrid') as ReactElement
  const grid = await (archiveGrid.type as (props: object) => Promise<ReactElement>)(archiveGrid.props)
  return grid.props as { entityName: string; entityConfig: EntityConfig; timestampFields: { name: string; display: { label: string } }[] }
}

test('the grid gets the singular name and the date fields of the catalog', async () => {
  expect(await gridProps(posts)).toMatchObject({ entityName: 'Publicación' })
  expect((await gridProps(posts)).timestampFields.map(f => [f.name, f.display.label])).toEqual([['createdAt', 'Creado'], ['updatedAt', 'Updated At']])
})

test('an entity without those catalog keys keeps its config name and the core labels', async () => {
  expect(await gridProps({ ...posts, slug: 'items', names: { singular: 'item', plural: 'Items' } } as EntityConfig)).toMatchObject({ entityName: 'Item' })
  expect((await gridProps({ ...posts, slug: 'items', names: { singular: 'item', plural: 'Items' } } as EntityConfig)).timestampFields.map(f => f.display.label)).toEqual(['Created At', 'Updated At'])
})

test('the config the grid gets carries the names of the catalog (#724)', async () => {
  expect((await gridProps(posts)).entityConfig.names.singular).toBe('publicación')
})
