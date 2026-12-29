/**
 * The installs `nextspark init` runs once the project is generated.
 *
 * The project install runs the real pnpm on a project whose dependencies are local directories so
 * nothing is fetched. Each project is first installed as it was, leaving a lockfile and a
 * node_modules behind, and then gets the dependency generation adds to package.json.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { installProjectDependencies } from '../src/wizard/install-dependencies.js'
import { silenceConsoleOutput } from './quiet-console.js'
import { packageManagerCommand } from '../src/utils/package-manager.js'

/** `pnpm` the way the code under test starts it: through cmd.exe, every argument quoted, on Windows (#450) */
function pnpmCall<T extends object>(args: string[], options: T) {
  const call = packageManagerCommand('pnpm', args)
  return [call.command, call.args, { ...options, shell: call.shell, windowsHide: call.windowsHide }] as const
}

silenceConsoleOutput()
// The install runs pnpm with inherited stdio: pnpm 12 prints "✓ Lockfile passes supply-chain policies" on the test child's stdout
process.env.pnpm_config_reporter = 'silent'

const pnpmAvailable = spawnSync(...pnpmCall(['--version'], { stdio: 'ignore' })).status === 0

/** A project installed with `first` as its only dependency, then `added` written into package.json. */
function installedProject(added: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'ns-install-'))
  for (const name of ['first', 'second']) {
    mkdirSync(join(root, 'deps', name), { recursive: true })
    writeFileSync(join(root, 'deps', name, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
  }

  const manifest = { name: 'app', version: '0.1.0', private: true, dependencies: { first: 'file:./deps/first' } }
  writeFileSync(join(root, 'package.json'), JSON.stringify(manifest))
  const { CI: _ci, ...withoutCi } = process.env
  execSync('pnpm install', { cwd: root, stdio: 'ignore', env: withoutCi })
  assert.ok(existsSync(join(root, 'pnpm-lock.yaml')) && existsSync(join(root, 'node_modules', 'first')))

  manifest.dependencies = { ...manifest.dependencies, ...added }
  writeFileSync(join(root, 'package.json'), JSON.stringify(manifest))
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

/** Runs `fn` with CI set, as a CI job runs create-nextspark-app. */
function inCi(fn: () => void): void {
  const previous = process.env.CI
  process.env.CI = '1'
  try {
    fn()
  } finally {
    if (previous === undefined) delete process.env.CI
    else process.env.CI = previous
  }
}

test('with CI set, the install takes in what generation added to package.json', { skip: !pnpmAvailable }, () => {
  const { root, cleanup } = installedProject({ second: 'file:./deps/second' })
  try {
    inCi(() => installProjectDependencies(root))

    assert.ok(existsSync(join(root, 'node_modules', 'second')), 'expected the dependency generation added to be installed')
    assert.match(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'), /second/)
  } finally {
    cleanup()
  }
})

test('an install pnpm fails is reported as failed, though node_modules is already there', { skip: !pnpmAvailable }, () => {
  const { root, cleanup } = installedProject({ second: 'file:./deps/missing' })
  try {
    assert.ok(existsSync(join(root, 'node_modules')))
    assert.throws(() => installProjectDependencies(root), /pnpm install exited with code [1-9]/)
  } finally {
    cleanup()
  }
})
