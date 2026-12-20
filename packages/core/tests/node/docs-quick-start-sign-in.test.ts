import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')

function quickStart(): string {
  const readme = read('README.md')
  const start = readme.indexOf('## Quick Start')
  assert.ok(start >= 0, 'README has a Quick Start section')
  const next = readme.indexOf('\n## ', start + 1)
  return readme.slice(start, next < 0 ? undefined : next)
}

test('README Quick Start seeds the development users', () => {
  assert.match(quickStart(), /pnpm db:seed/)
})

test('README Quick Start explains both sign-in paths', () => {
  const qs = quickStart()
  assert.match(qs, /Dev Keyring/)
  assert.match(qs, /printed in the (terminal|`pnpm dev`)/i)
  assert.match(qs, /\/login/)
})

test('README Quick Start says what invitation-only templates need', () => {
  const qs = quickStart()
  assert.match(qs, /invitation-only/)
  assert.match(qs, /--theme blog/)
  assert.match(qs, /first user/i)
  assert.match(qs, /bootstrap/i)
  assert.doesNotMatch(qs, /nobody can sign in/i)
})

test('README Quick Start links the canonical quick-start guide', () => {
  const qs = quickStart()
  assert.match(qs, /packages\/core\/docs\/02-getting-started\/00-quick-start\.md/)
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'packages/core/docs/02-getting-started/00-quick-start.md')))
})

test('wizard page describes only what the wizard does', () => {
  const doc = read('packages/core/docs/02-getting-started/03-project-wizard.md')
  assert.doesNotMatch(doc, /Configure database URL/)
  assert.match(doc, /--no-git/)
  assert.match(doc, /tries to/)
  assert.doesNotMatch(doc, /Pending Improvements/)
})
