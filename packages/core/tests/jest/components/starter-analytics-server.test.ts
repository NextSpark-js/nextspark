/**
 * #654: the analytics components of the starter have no state, handlers or effects, so they render on the server and the
 * route sends no catalog to the browser (no client boundary, no layout that wraps the page in a client provider).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const STARTER = path.join(__dirname, '../../../templates/projects/starter')
const read = (file: string) => readFileSync(path.join(STARTER, file), 'utf8')

test.each(['StatsCard', 'TasksChart', 'RecentActivity'])('%s is a server component', (name) => {
  const source = read(`components/analytics/${name}.tsx`)
  expect(source).not.toMatch(/^\s*['"]use client['"]/m)
  expect(source).not.toMatch(/from 'next-intl'/)
})

test('the analytics route has no layout that sends the catalog to the browser', () => {
  expect(existsSync(path.join(STARTER, 'templates/dashboard/(main)/analytics/layout.tsx'))).toBe(false)
})
