import { test, before, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildCli } from './built-cli.js'
import { packageText } from '../src/utils/shown-path.js'

let CLI_ENTRY = ''
before(() => { CLI_ENTRY = buildCli() })

const ERASE = '\u001b[2K\u001b[1A' // erase the line, move up: would hide the line above it

test('packageText turns every control or reordering character into ?', () => {
  assert.equal(packageText(`KEY${ERASE}`), 'KEY?[2K?[1A')
  assert.equal(packageText('a\nb\r\u009b‮c'), 'a?b???c')
  assert.equal(packageText('PLAIN_KEY'), 'PLAIN_KEY')
})

/** A plugin tarball whose package.json puts terminal escape sequences in the strings a dry run lists. */
function trickyTarball(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'nextspark-plugin-text-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'package'))
  writeFileSync(join(dir, 'package', 'plugin.config.ts'), 'export default {}\n')
  writeFileSync(join(dir, 'package', 'package.json'), JSON.stringify({
    name: '@nextsparkjs/plugin-tricky', version: '1.0.0',
    dependencies: { [`dep${ERASE}`]: '1.0.0' },
    nextspark: {
      type: `plugin${ERASE}`, displayName: 'Tricky', description: 'Tricky',
      postinstall: { envVars: [{ key: `KEY${ERASE}`, description: 'd', required: false }], requiredPlugins: [`other${ERASE}`], script: 'x.js' },
    },
  }))
  const tgz = join(dir, 'plugin-tricky.tgz')
  const packed = spawnSync('tar', ['-czf', tgz, '-C', dir, 'package'], { encoding: 'utf8' })
  assert.equal(packed.status, 0, packed.stderr)
  return tgz
}

test('add:plugin --dry-run prints the strings a package controls as plain text, and the line listing a custom script stays readable', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nextspark-add-plugin-text-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'nextspark.config.ts'), 'export default { plugins: [] }\n')
  writeFileSync(join(root, 'package.json'), '{}\n')

  const result = spawnSync(process.execPath, [CLI_ENTRY, 'add:plugin', trickyTarball(t), '--dry-run'], { cwd: root, encoding: 'utf8', timeout: 60_000, env: { ...process.env, FORCE_COLOR: '0' } })
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.doesNotMatch(output, /\u001b/)
  assert.doesNotMatch(output, /\\u001b/, 'a line was quoted whole instead of printing the package text plainly')
  assert.match(output, /Install deps: dep\?\[2K\?\[1A/)
  assert.match(output, /environment variables \(KEY\?\[2K\?\[1A\); required plugins \(other\?\[2K\?\[1A\); a custom script\./)
  assert.match(output, /nextspark\.type is "plugin\?\[2K\?\[1A", expected "plugin"/)
})
