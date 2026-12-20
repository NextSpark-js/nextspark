/**
 * #687: a component that /devtools/* renders does not print debug output with console.log (a lazy component dumped ~40 lines
 * into the dev server log on every block page). Intentional output goes through the logger.
 */
import { describe, test, expect } from '@jest/globals'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const DEVTOOLS = path.join(__dirname, '../../../src/components/devtools')
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === '__tests__' ? [] : files(path.join(dir, e.name))) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [])

describe('devtools components print no debug logs (#687)', () => {
  test.each(files(DEVTOOLS).map(f => [path.relative(DEVTOOLS, f), f]))('%s', (_name, file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/console\.log\(/)
  })
})
