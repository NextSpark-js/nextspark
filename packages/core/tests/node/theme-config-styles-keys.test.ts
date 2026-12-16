/**
 * `styles.components` and `styles.variables` in theme.config.ts do nothing: the root layout imports only
 * styles/globals.css and no code reads either key. A template that declares them (or ships the stylesheet the key names)
 * tells a project owner that rules written there apply, and they never do. The templates and apps/dev declare `globals` only.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const PROJECTS = ['packages/core/templates/projects/starter', 'packages/core/templates/projects/blog', 'packages/core/templates/projects/crm', 'packages/core/templates/projects/productivity', 'apps/dev']

for (const project of PROJECTS) {
  test(`${project} declares no styles key that has no effect`, () => {
    const config = fs.readFileSync(path.join(REPO_ROOT, project, 'config/theme.config.ts'), 'utf8')
    const block = config.match(/\n\s*styles:\s*\{([\s\S]*?)\n\s*\},/)
    assert.ok(block, 'theme.config.ts has a styles block')
    const keys = [...block[1].replace(/\/\/.*$/gm, '').matchAll(/^\s*(\w+):/gm)].map((m) => m[1])
    assert.deepEqual(keys, ['globals'])
  })

  test(`${project} ships no styles/components.css that nothing imports`, () => {
    const file = path.join(REPO_ROOT, project, 'styles/components.css')
    if (!fs.existsSync(file)) return
    const globals = fs.readFileSync(path.join(REPO_ROOT, project, 'styles/globals.css'), 'utf8')
    assert.match(globals, /@import\s+["']\.\/components\.css["']/)
  })
}
