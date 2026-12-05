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

// #662, round two: the specs do not decide what to test from the element they test, or from what data happens to exist
test("the auth specs skip by the server's readiness answer and the kind of build, not by the selector under test", () => {
  const auth = withoutComments(read('e2e/_utils/selectors/auth.cy.ts'))
  assert.doesNotMatch(auth, /skipUnless|\$body\.find\(selector\)/, 'a test that skips when its own selector is missing hides a renamed data-cy')
  assert.match(auth, /cy\.request\('\/api\/auth\/readiness'\)/)
  assert.match(auth, /Cypress\.env\('PRODUCTION_BUILD'\)/)
})

test('the patterns spec makes its own pattern and opens the usages quick action, not a menu item', () => {
  const patterns = read('e2e/_utils/selectors/patterns.cy.ts')
  assert.doesNotMatch(patterns, /data-dependent|No patterns found/, 'a branch that returns when there are no rows passes without testing')
  assert.match(patterns, /method: 'POST',\n\s+url: '\/api\/v1\/patterns'/)
  assert.doesNotMatch(patterns, /rowMenu\(patternId\)\)\.click\(\)\n\s+cy\.get\(patterns\.selectors\.rowAction\('usages'/)
})

test('the DevTools config spec does not warm the entity registry by hand: the route sets it (#665)', () => {
  assert.doesNotMatch(read('e2e/_utils/devtools/pages.cy.ts'), /api\/v1\/patterns/)
})

// #668: the wizard leaves Global Search and Notifications off unless they are ticked, and lets you untick the help button, the theme
// toggle and the devtools link, so their specs run only where the project has them on
test('the topbar specs run only where config/dashboard.config.ts enables the feature', () => {
  const helper = read('src/project-content.ts')
  assert.match(helper, /from '\.\.\/\.\.\/\.\.\/config\/dashboard\.config'/)
  assert.match(helper, /\[feature\]\?\.enabled \?\? TOPBAR_DEFAULTS\[feature\]\) \? it : it\.skip/)
  const topnav = read('e2e/_utils/selectors/dashboard-topnav.cy.ts')
  assert.match(topnav, /itWithTopbar\('search'\)\('should find topnav search container'/)
  assert.match(topnav, /itWithTopbar\('notifications'\)\('should find notifications trigger'/)
  assert.match(topnav, /itWithTopbar\('support'\)\('should find help button'/)
  assert.match(topnav, /itWithTopbar\('themeToggle'\)\('should find theme toggle button'/)
  assert.match(topnav, /itWithTopbar\('superadminAccess'\)\('should find superadmin link/)
  assert.match(topnav, /itWithTopbar\('devtoolsAccess'\)\('should find devtools link/)
  assert.match(read('e2e/_utils/selectors/global-search.cy.ts'), /itWithTopbar\('search'\)\('should find search input'/)
})

test('cy:run:prod tells the specs it runs against a production build', () => {
  const script = fs.readFileSync(path.join(REPO_ROOT, 'packages/core/templates/scripts/cy-run-prod.cjs'), 'utf8')
  assert.match(script, /CYPRESS_PRODUCTION_BUILD: 'true'/)
})
