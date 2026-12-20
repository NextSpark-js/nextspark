import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildCli } from './built-cli.js'

let CLI_ENTRY = ''
before(() => { CLI_ENTRY = buildCli() })

function run(command: string, editor: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'nextspark-ai-editor-'))
  try {
    const r = spawnSync(process.execPath, [CLI_ENTRY, command, '--editor', editor], { cwd, encoding: 'utf8', timeout: 60_000, env: { ...process.env, FORCE_COLOR: '0' } })
    return { status: r.status, output: `${r.stdout}${r.stderr}` }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

for (const command of ['setup:ai', 'sync:ai']) {
  for (const editor of ['cursor', 'antigravity']) {
    test(`${command} --editor ${editor} exits 1 and says what to run`, () => {
      const r = run(command, editor)
      assert.equal(r.status, 1)
      assert.match(r.output, /not supported yet/)
      assert.match(r.output, new RegExp(`Run: nextspark ${command} --editor claude`))
    })
  }

  test(`${command} --editor all passes the editor validation`, () => {
    const r = run(command, 'all')
    assert.doesNotMatch(r.output, /Unknown editor|not supported yet/)
  })
}
