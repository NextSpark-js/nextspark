/**
 * #634: the weekly chart of the starter's analytics page names the days in the language of the interface, and the
 * page's chart row is one column below `lg` (a `col-span` without a base column widened the page past a 375 px screen).
 */
import React from 'react'
import { render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'

let mockLocale = 'en'
jest.mock('next-intl', () => ({
  useLocale: () => mockLocale,
  useTranslations: () => (key: string) => key,
}))

import { TasksChart } from '../../../templates/projects/starter/components/analytics/TasksChart'

const days = () => [...document.querySelectorAll('[data-cy="tasks-chart"] span.text-xs')].map(el => el.textContent)

test.each([
  ['en', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']],
  ['es', ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']],
  ['de', ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']],
])('%s: the days run Monday to Sunday in that language', (locale, expected) => {
  mockLocale = locale
  render(<TasksChart />)
  expect(days()).toEqual(expected)
})

test('the chart row has one column below lg and the spans start at lg', () => {
  const page = readFileSync(path.join(__dirname, '../../../templates/projects/starter/templates/dashboard/(main)/analytics/page.tsx'), 'utf8')
  const row = page.slice(page.indexOf('{/* Charts Row */}'))
  expect(row).toContain('grid-cols-1')
  expect(row).not.toMatch(/(^|[\s"])col-span-/)
})
