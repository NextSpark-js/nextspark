import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildCli } from './built-cli.js'

const STARTER = join(dirname(fileURLToPath(import.meta.url)), '../../core/templates/projects/starter/config')
let CLI_ENTRY = ''
before(() => { CLI_ENTRY = buildCli() })

// #645: a plugin's entity listed in the menu answered 403 to every role, because nothing gave it a permission
test('add:plugin gives the entities of the plugin an entry in the permissions config (#645)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nextspark-plugin-src-'))
  const root = mkdtempSync(join(tmpdir(), 'nextspark-add-plugin-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }) })

  mkdirSync(join(dir, 'package/entities/demo-notes'), { recursive: true })
  writeFileSync(join(dir, 'package/plugin.config.ts'), 'export default {}\n')
  writeFileSync(join(dir, 'package/entities/demo-notes/demo-notes.config.ts'), "export const config = {\n  slug: 'demo-notes',\n  ui: { dashboard: { showInMenu: true } },\n}\n")
  writeFileSync(join(dir, 'package/package.json'), JSON.stringify({ name: '@nextsparkjs/plugin-demo', version: '1.0.0', nextspark: { type: 'plugin', displayName: 'Demo', description: 'Demo' } }))
  const tgz = join(dir, 'plugin-demo.tgz')
  assert.equal(spawnSync('tar', ['-czf', tgz, '-C', dir, 'package'], { encoding: 'utf8' }).status, 0)

  mkdirSync(join(root, 'config'))
  copyFileSync(join(STARTER, 'permissions.config.ts'), join(root, 'config/permissions.config.ts'))
  writeFileSync(join(root, 'nextspark.config.ts'), 'export default { plugins: [] }\n')
  writeFileSync(join(root, 'package.json'), '{}\n')

  const result = spawnSync(process.execPath, [CLI_ENTRY, 'add:plugin', tgz, '--no-deps'], { cwd: root, encoding: 'utf8', timeout: 60_000, env: { ...process.env, FORCE_COLOR: '0' } })
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /Permissions added to config\/permissions\.config\.ts for: demo-notes/)
  const config = readFileSync(join(root, 'config/permissions.config.ts'), 'utf8')
  assert.match(config, /'demo-notes': \[/)
  assert.match(config, /action: 'list', roles: \['owner', 'admin', 'member', 'viewer'\]/)
})
