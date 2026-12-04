/**
 * #662: the starter's Cypress suite runs on a project with and without the pages and posts content, and on one
 * that never had a `customers` entity. What failed there stays out of it: a link to an entity the starter never
 * had, and specs that opened pages or posts screens a project without content does not have.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const CYPRESS = path.join(REPO_ROOT, 'packages/core/templates/projects/starter/tests/cypress')

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))
const specs = walk(path.join(CYPRESS, 'e2e')).filter((file) => file.endsWith('.cy.ts'))
const read = (relative: string) => fs.readFileSync(path.join(CYPRESS, relative), 'utf8')
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

test('no spec looks for an entity link the starter never had', () => {
  for (const file of specs) {
    assert.doesNotMatch(withoutComments(fs.readFileSync(file, 'utf8')), /\(\s*'customers'\s*\)/, `${path.relative(CYPRESS, file)} expects a customers entity, which the starter does not have`)
  }
})

test('the specs for the pages and posts links and for the page builder run only where the project has the entity', () => {
  const navigation = read('e2e/_utils/selectors/dashboard-navigation.cy.ts')
  assert.match(navigation, /itWithEntity\('posts'\)\('should find posts entity link'/)
  assert.match(navigation, /itWithEntity\('pages'\)\('should find pages entity link'/)
  assert.match(read('e2e/_utils/selectors/block-editor.cy.ts'), /if \(hasEntity\('pages'\)\) \{\n  defineBlockEditorSpecs\(\)/)
})

test('the helper reads the entity registry the build generates, and skips what the project lacks', () => {
  const helper = read('src/project-content.ts')
  assert.match(helper, /from '\.\.\/fixtures\/entities\.json'/)
  assert.match(helper, /hasEntity\(slug\) \? it : it\.skip/)
})
