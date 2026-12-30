/**
 * A selector path that is not in the registry answers `INVALID_SELECTOR_…` only when the spec runs, and the specs of
 * apps/dev are not run in CI. This looks every path up. Run it with core built:
 *
 *   pnpm exec tsx --test apps/dev/tests/cypress-selectors.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cySelector } from '../lib/selectors'

const CYPRESS = path.join(import.meta.dirname, 'cypress')

test('every selector path the Cypress tests use exists', () => {
  const files = ['e2e', 'src', 'support'].flatMap((dir) =>
    fs.readdirSync(path.join(CYPRESS, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => path.join(CYPRESS, dir, file)))
  let used = 0
  const dead: string[] = []
  for (const file of files) {
    const code = fs.readFileSync(file, 'utf8').replace(/^\s*(\*|\/\/).*$/gm, '')
    for (const [, selector] of code.matchAll(/\b(?:cySelector|this\.cy|sel|selDev)\('([^']+)'/g)) {
      used++
      if (cySelector(selector).includes('INVALID_SELECTOR')) dead.push(`${path.relative(CYPRESS, file)}: ${selector}`)
    }
  }
  assert.ok(used > 500, `only ${used} paths found: the pattern above no longer matches how the tests name them`)
  assert.deepEqual(dead, [])
})
