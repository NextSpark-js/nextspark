/**
 * #665: a route that reads the entity registry sets it at module load, as the entity routes do. The registry starts
 * empty and only `setEntityRegistry` fills it, so a route that reads it without setting it answers with no entities
 * on a server that has not yet served a request to one that does.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROUTES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/routes')

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))

const readers = walk(ROUTES).filter((file) => /route\.tsx?$/.test(file) && /\bgetEntityRegistry\b/.test(fs.readFileSync(file, 'utf8')))

test('the sweep finds the routes that read the entity registry', () => {
  assert.ok(readers.some((file) => file.includes(path.join('devtools', 'config', 'entities'))), 'the DevTools entities route is one of them')
})

for (const file of readers) {
  test(`${path.relative(ROUTES, file)} sets the entity registry it reads`, () => {
    const text = fs.readFileSync(file, 'utf8')
    assert.match(text, /^setEntityRegistry\(ENTITY_REGISTRY, ENTITY_METADATA\);?$/m)
    assert.match(text, /@nextsparkjs\/registries\/entity-registry/)
  })
}
