/**
 * The core pages an anonymous visitor can reach (/403, the default public page) follow the
 * dark theme: a fixed `bg-gray-*`, `text-gray-*` or `bg-white` stays light in dark mode and
 * leaves the card unreadable. They use the theme tokens instead.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

const routes = join(__dirname, '../../../src/routes')

describe.each(['403/page.tsx', 'public/page.tsx'])('%s', (file) => {
  const source = readFileSync(join(routes, file), 'utf8')

  it('has no fixed gray or white surface or text', () => {
    expect(source.match(/\b(?:bg|text|border)-(?:gray|slate|zinc|neutral|stone|white|black)\b(?!\/)(?:-\d+)?/g)).toBeNull()
  })

  it('every fixed tinted color has a dark variant', () => {
    for (const [, cls] of source.matchAll(/\b((?:bg|text|border)-(?:blue|yellow)-\d+(?:\/\d+)?)\b/g)) {
      expect(source).toContain(`dark:${cls.replace(/-\d+(\/\d+)?$/, '')}`)
    }
  })
})
