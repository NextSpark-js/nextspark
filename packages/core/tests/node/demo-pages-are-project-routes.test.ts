/**
 * #712: the plan-gated demo pages under /dashboard/features are project routes of apps/dev, not core routes, and core
 * no longer ships their `features` messages to every dashboard.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DEV = path.resolve(CORE, '../../apps/dev')

test('core serves no /dashboard/features route and no `features` namespace', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(CORE, 'src/routes/manifest.json'), 'utf8')) as Array<{ target: string }>
  assert.deepEqual(manifest.filter(route => route.target.startsWith('dashboard/features/')), [])
  assert.equal(fs.existsSync(path.join(CORE, 'src/routes/dashboard/features')), false)
  for (const locale of fs.readdirSync(path.join(CORE, 'src/messages'), { withFileTypes: true }).filter(entry => entry.isDirectory())) {
    assert.equal(fs.existsSync(path.join(CORE, 'src/messages', locale.name, 'features.json')), false, `${locale.name}/features.json is back`)
    assert.equal(fs.existsSync(path.join(CORE, 'templates/projects/starter/messages', locale.name, 'features.json')), false, `the starter's ${locale.name}/features.json is back`)
  }
})

test('apps/dev keeps the three demo pages, with demo wording and its own messages', () => {
  for (const page of ['analytics', 'webhooks', 'automation']) {
    const source = fs.readFileSync(path.join(DEV, 'templates/dashboard/features', page, 'page.tsx'), 'utf8')
    assert.match(source, new RegExp(`t\\('${page}\\.demo'\\)`))
    assert.doesNotMatch(source, /comingSoon/)
    for (const locale of ['en', 'es']) {
      const messages = JSON.parse(fs.readFileSync(path.join(DEV, 'messages', locale, 'features.json'), 'utf8'))
      assert.match(messages[page].demo, /\S/)
    }
  }
})
