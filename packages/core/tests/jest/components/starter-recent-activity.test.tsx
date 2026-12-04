/**
 * #630: the demo items of the starter's recent activity come from the `analytics` catalog (activity.items.<id>), so
 * /dashboard/analytics shows them in the interface language.
 */
import React from 'react'
import { render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const STARTER = path.join(__dirname, '../../../templates/projects/starter')
const LANGS = ['en', 'es', 'de', 'fr', 'it', 'pt']
const catalog = (lang: string) => JSON.parse(readFileSync(path.join(STARTER, 'messages', lang, 'analytics.json'), 'utf8'))

let mockLang = 'es'
jest.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) =>
    key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], catalog(mockLang)) as string,
}))

import { RecentActivity } from '../../../templates/projects/starter/components/analytics/RecentActivity'

test('the six items show their task and time from the catalog of the language', async () => {
  mockLang = 'es'
  const { container } = render(await RecentActivity())
  const items = [...container.querySelectorAll('[data-cy="activity-item"]')]
  expect(items).toHaveLength(6)
  expect(items[0].textContent).toContain('Actualizar el flujo de autenticación de usuarios')
  expect(items[0].textContent).toContain('hace 5 minutos')
  expect(container.textContent).not.toMatch(/minutes? ago|hours? ago/)
})

test.each(LANGS)('%s has a task and a time for each of the six items', (lang) => {
  const { items } = catalog(lang).activity
  for (const id of ['1', '2', '3', '4', '5', '6']) {
    expect(typeof items[id].task).toBe('string')
    expect(typeof items[id].time).toBe('string')
    if (lang !== 'en') {
      expect(items[id].task).not.toBe(catalog('en').activity.items[id].task)
      expect(items[id].time).not.toBe(catalog('en').activity.items[id].time)
    }
  }
})
