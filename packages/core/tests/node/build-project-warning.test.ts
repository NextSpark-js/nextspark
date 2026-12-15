/**
 * The jobs that build a project WITH a database fail if the build log has the warning of a read left for request time
 * (#724): otherwise a bug in a read would pass unnoticed. The text lives in lib/build-phase-read.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../..')

test('the build-project action fails on the warning of build-phase-read', () => {
  const helper = fs.readFileSync(path.join(ROOT, 'packages/core/src/lib/build-phase-read.ts'), 'utf8')
  const text = helper.match(/DEFERRED_READ_WARNING = '([^']+)'/)?.[1]
  assert.ok(text, 'the helper names the text of its warning')
  const action = fs.readFileSync(path.join(ROOT, '.github/actions/build-project/action.yml'), 'utf8')
  assert.ok(action.includes(`grep -q '${text}'`), 'the action greps the build log for the text of the warning')
  assert.match(action, /tee "\$RUNNER_TEMP\/build\.log"/)
})
