/**
 * #595: the analytics cards of the starter say "from last period" in the interface language. The page resolves the
 * text on the server and the card only shows it, so the card loads no catalog.
 */
import React from 'react'
import { render } from '@testing-library/react'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { StatsCard } from '../../../templates/projects/starter/components/analytics/StatsCard'

const STARTER = path.join(__dirname, '../../../templates/projects/starter')
const LANGS = ['en', 'es', 'de', 'fr', 'it', 'pt']

test('the card shows the label it receives, in place of a fixed English one', () => {
  const { container } = render(<StatsCard title="Total" value="1" change="+12%" changeLabel="respecto al período anterior" trend="up" icon="CheckSquare" />)
  expect(container.textContent).toContain('+12% respecto al período anterior')
  expect(container.textContent).not.toContain('from last period')
})

test('the analytics page passes the catalog text to every card', () => {
  const page = readFileSync(path.join(STARTER, 'templates/dashboard/(main)/analytics/page.tsx'), 'utf8')
  const cards = page.match(/<StatsCard\b[^>]*>/g) ?? []
  expect(cards).toHaveLength(4)
  for (const card of cards) expect(card).toContain("changeLabel={t('stats.fromLastPeriod')}")
})

test.each(LANGS)('%s has stats.fromLastPeriod', (lang) => {
  const { stats } = JSON.parse(readFileSync(path.join(STARTER, 'messages', lang, 'analytics.json'), 'utf8'))
  expect(typeof stats.fromLastPeriod).toBe('string')
  if (lang !== 'en') expect(stats.fromLastPeriod).not.toBe('from last period')
})

// #619: the page sits in the (main) group, whose layout renders the sidebar and navbar
test('the starter analytics route is inside the (main) group', () => {
  const dir = path.join(STARTER, 'templates/dashboard')
  expect(existsSync(path.join(dir, 'analytics'))).toBe(false)
  for (const file of ['page.tsx', 'layout.tsx', 'loading.tsx']) expect(existsSync(path.join(dir, '(main)/analytics', file))).toBe(true)
})
