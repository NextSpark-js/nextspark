/**
 * #712: `accessibility.keyboard` was never read (there are no keyboard shortcuts), so the shipped dashboard configs do
 * not set it. The schema and type still accept it for existing projects.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CONFIGS = [
  'src/lib/config/dashboard.config.ts',
  ...['starter', 'blog', 'crm', 'productivity'].map(name => `templates/projects/${name}/config/dashboard.config.ts`),
  '../../apps/dev/config/dashboard.config.ts',
]

test('no shipped dashboard config sets accessibility.keyboard', () => {
  for (const file of CONFIGS) assert.doesNotMatch(fs.readFileSync(path.join(CORE, file), 'utf8'), /customShortcuts|showShortcuts/, file)
})

test('the schema still accepts an existing keyboard block', () => {
  assert.match(fs.readFileSync(path.join(CORE, 'src/lib/config/dashboard-schema.ts'), 'utf8'), /keyboard: accessibilityKeyboardSchema\.optional\(\)/)
})
