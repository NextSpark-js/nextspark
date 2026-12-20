import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { EXPERIMENTAL_TEMPLATES, experimentalNotice } from '../src/utils/experimental.js'
import { addThemeCommand } from '../src/commands/add-theme.js'

const src = (file: string) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src', file), 'utf8')

test('the notice is one line and names its surface', () => {
  const line = experimentalNotice('add:mobile')
  assert.match(line, /^Experimental: add:mobile — not part of the stable 1.0 surface/)
  assert.equal(line.includes('\n'), false)
})

test('blog, crm and productivity are experimental, starter is not', () => {
  assert.deepEqual([...EXPERIMENTAL_TEMPLATES], ['blog', 'crm', 'productivity'])
})

test('the prompts do not offer the experimental templates or plugins; the flags and the billing options say so', () => {
  assert.ok(!fs.existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/wizard/prompts/theme-selection.ts')))
  assert.ok(!fs.existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/wizard/prompts/plugins-selection.ts')))
  const cli = src('cli.ts')
  assert.match(cli, /blog, crm and productivity are experimental/)
  assert.match(cli, /Experimental: install first-party plugins/)
  const billing = src('wizard/prompts/billing-config.ts')
  for (const name of ['Freemium (Free + Paid tiers)', 'Paid (Subscription required)']) assert.ok(billing.includes(`name: '${name} (experimental)'`), name)
  assert.ok(!billing.includes("name: 'Free (No payments) (experimental)'"))
})

test('every experimental helper command prints the notice', () => {
  for (const file of ['add-plugin', 'add-mobile', 'setup-ai', 'sync-ai']) {
    assert.match(src(`commands/${file}.ts`), /printExperimentalNotice\('/, file)
  }
})

test('the generator writes Next ~16.4.5 and React ^19.2', () => {
  const generator = src('wizard/generators/index.ts')
  assert.match(generator, /'next': '~16\.4\.5'/)
  assert.match(generator, /'react': '\^19\.2\.0'/)
  assert.match(generator, /'react-dom': '\^19\.2\.0'/)
})

test('add:theme explains the create --theme path and fails without fetching a package', async () => {
  const previous = process.exitCode
  const messages: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => { messages.push(args.join(' ')) }
  try {
    await addThemeCommand('@nextsparkjs/theme-blog', {})
    assert.equal(process.exitCode, 1)
  } finally {
    console.error = original
    process.exitCode = previous
  }
  assert.match(messages.join('\n'), /create-nextspark-app --theme/)
  assert.match(messages.join('\n'), /blog, crm and productivity are experimental/)
})
