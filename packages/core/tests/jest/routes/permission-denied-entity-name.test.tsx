/**
 * @jest-environment jsdom
 *
 * #628: "You don't have permission to create pages" names the entity as the interface does (its translated plural, in
 * the sentence's case), not by its slug.
 */
import React from 'react'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'

const es = require('../../../src/messages/es/entities.json')

const mockRegistry: Record<string, { config: { slug: string; names: { singular: string; plural: string } } }> = {
  pages: { config: { slug: 'pages', names: { singular: 'Page', plural: 'Pages' } } },
}
jest.mock('@nextsparkjs/registries/entity-registry', () => ({ get ENTITY_REGISTRY() { return mockRegistry } }))
jest.mock('next-intl/server', () => {
  const catalog: Record<string, string> = { 'pages.entity.singular': 'página', 'pages.entity.plural': 'Páginas' }
  return {
    getLocale: async () => 'es',
    getTranslations: async () => Object.assign((key: string) => catalog[key], { has: (key: string) => key in catalog }),
  }
})
// the client component reads the Spanish `entities.denied` texts
jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { entity?: string }) => String(es.denied[key]).replace('{entity}', values?.entity ?? ''),
}))
jest.mock('next/navigation', () => ({ useRouter: () => ({ back: jest.fn() }) }))

import PermissionDeniedPage from '../../../src/routes/dashboard/permission-denied/page'

/** The page is a Suspense around an async server component: resolve that component the way the server does. */
async function renderPage(search: { entity?: string; action?: string }) {
  const suspense = PermissionDeniedPage({ searchParams: Promise.resolve(search) }) as ReactElement<{ children: ReactElement<object> }>
  const message = suspense.props.children
  const resolved = await (message.type as (props: object) => Promise<ReactElement>)(message.props)
  render(resolved)
}

test('an entity of the project is named by its translated plural', async () => {
  await renderPage({ entity: 'pages', action: 'create' })
  expect(document.querySelector('[data-cy="permission-denied-description"]')?.textContent).toContain('crear páginas.')
})

test('a slug that is no entity is shown as written', async () => {
  await renderPage({ entity: 'constructor', action: 'create' })
  expect(document.querySelector('[data-cy="permission-denied-description"]')?.textContent).toContain('crear constructor.')
})
