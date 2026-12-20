/**
 * #675: the upgrade note of #619 tells a project to copy the files of the starter's analytics route. It names the files the
 * template has, so a copy does not fail on one that #654 removed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('the #619 upgrade note copies the files the starter analytics route has', () => {
  const files = fs.readdirSync(path.join(CORE, 'templates/projects/starter/templates/dashboard/(main)/analytics')).sort()
  assert.deepEqual(files, ['loading.tsx', 'page.tsx'])

  const note = fs.readFileSync(path.join(CORE, 'CHANGELOG.md'), 'utf8').split('\n').find((line) => line.includes('(#619).**') && line.includes('moves `templates/dashboard/analytics`'))
  assert.ok(note, 'the upgrade note of #619 is in the changelog')
  assert.doesNotMatch(note, /three files/)
  assert.match(note, /copy the two files, `page\.tsx` and `loading\.tsx`, from /)
  assert.match(note, /#654/)
})
