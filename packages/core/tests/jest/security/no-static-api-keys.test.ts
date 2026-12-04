/**
 * API keys are only the ones stored (hashed) in the api_key table, checked by lib/api/auth. No source file of core
 * accepts a key written in the code, and the entity API generators that did so, which nothing imported, are gone.
 */
import fs from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(__dirname, '../../../src')

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

test('no source file holds a key literal such as test_key_12345', () => {
  const hits = sourceFiles(SRC).filter((file) => /['"`](test|prod|live)_key_[0-9]+['"`]/.test(fs.readFileSync(file, 'utf8')))
  expect(hits.map((file) => path.relative(SRC, file))).toEqual([])
})

test('the unused entity API generators and the static key list are removed', () => {
  for (const file of ['lib/auth/api-keys.ts', 'lib/entities/external-api-generator.ts', 'lib/entities/api-generator.ts']) {
    expect(fs.existsSync(path.join(SRC, file))).toBe(false)
  }
})
