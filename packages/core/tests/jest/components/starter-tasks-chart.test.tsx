/**
 * #634: the weekly chart of the starter's analytics page names the days from the `analytics` catalog, and the
 * page's chart row is one column below `lg` (a `col-span` without a base column widened the page past a 375 px screen).
 */
import React from 'react'
import { render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'

jest.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}))

import { TasksChart } from '../../../templates/projects/starter/components/analytics/TasksChart'

const days = () => [...document.querySelectorAll('[data-cy="tasks-chart"] span.text-xs')].map(el => el.textContent)

test('the days are the catalog\'s, Monday to Sunday', async () => {
  render(await TasksChart())
  expect(days()).toEqual([0, 1, 2, 3, 4, 5, 6].map(i => `chart.days.${i}`))
})

test.each(['en', 'es', 'de', 'fr', 'it', 'pt'])('%s: the starter catalog names the seven days', (locale) => {
  const file = path.join(__dirname, '../../../templates/projects/starter/messages', locale, 'analytics.json')
  const names = JSON.parse(readFileSync(file, 'utf8')).chart.days
  expect(Object.keys(names)).toEqual(['0', '1', '2', '3', '4', '5', '6'])
  expect(new Set(Object.values(names)).size).toBe(7)
})

test('the chart row has one column below lg and the spans start at lg', () => {
  const page = readFileSync(path.join(__dirname, '../../../templates/projects/starter/templates/dashboard/(main)/analytics/page.tsx'), 'utf8')
  const row = page.slice(page.indexOf('{/* Charts Row */}'))
  expect(row).toContain('grid-cols-1')
  expect(row).not.toMatch(/(^|[\s"])col-span-/)
})
