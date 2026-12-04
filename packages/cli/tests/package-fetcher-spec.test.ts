import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assertNpmSpec, fetchPackage } from '../src/lib/package-fetcher.js'

test('an npm spec is a package name with an optional version, range or tag, and nothing else', () => {
  for (const spec of ['@nextsparkjs/plugin-ai', '@nextsparkjs/plugin-ai@0.1.0-beta.207', 'left-pad@^1.3.0', 'foo@latest', 'foo@>=1.0.0']) {
    assert.doesNotThrow(() => assertNpmSpec(spec), spec)
  }
  for (const spec of ['x; touch pwned', 'x && id', '$(id)', '`id`', 'x | sh', '--foo', '-x', 'x@1 --registry=http://evil', 'git+https://h/x.git', 'http://h/x.tgz', '../x', 'x y', "x'y", 'x\ny', '']) {
    assert.throws(() => assertNpmSpec(spec), /Invalid package spec/, JSON.stringify(spec))
  }
})

test('a required plugin spec with shell characters never reaches npm or a shell', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nextspark-spec-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const marker = join(dir, 'pwned')
  await assert.rejects(() => fetchPackage(`x;touch ${marker}`), /Invalid package spec/)
  await assert.rejects(() => fetchPackage('x', `1 $(touch ${marker})`), /Invalid package spec/)
  assert.equal(existsSync(marker), false)
})
