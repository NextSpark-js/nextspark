/**
 * #747: create-nextspark-app resolves the pnpm that will install the project and checks it against the
 * documented range (10.34.6 up to 12) before it writes anything, and a failure after that point leaves
 * the filesystem as it found it: a folder this run made is removed, an empty folder that already
 * existed is left empty, and a folder with files in it is never touched.
 *
 * `pnpm` is a script on PATH: `--version` answers FAKE_PNPM_VERSION (exit 127 when FAKE_PNPM_MISSING),
 * `add` exits FAKE_PNPM_ADD_EXIT after leaving a node_modules, and `exec` (the wizard) exits FAKE_PNPM_EXEC_EXIT.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createProject } from '../src/create.js'

const FAKE_PNPM = `#!/bin/sh
case "$1" in
  --version) [ -n "$FAKE_PNPM_MISSING" ] && exit 127; echo "$FAKE_PNPM_VERSION" ;;
  add) mkdir -p node_modules/@nextsparkjs/core; exit "\${FAKE_PNPM_ADD_EXIT:-0}" ;;
  exec) exit "\${FAKE_PNPM_EXEC_EXIT:-0}" ;;
esac
`

type Existing = 'absent' | 'empty' | 'nonempty'

interface Run {
  version?: string
  missing?: boolean
  addExit?: number
  execExit?: number
  existing?: Existing
}

/** Runs createProject against a fake pnpm; returns the outcome and what is on disk afterwards. */
async function run({ version = '10.34.6', missing = false, addExit = 0, execExit = 0, existing = 'absent' }: Run) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'create-nextspark-app-rollback-')))
  const bin = path.join(root, 'bin')
  const work = path.join(root, 'work')
  const project = path.join(work, 'my-app')
  fs.mkdirSync(bin)
  fs.mkdirSync(work)
  fs.writeFileSync(path.join(bin, 'pnpm'), FAKE_PNPM, { mode: 0o755 })
  if (existing !== 'absent') fs.mkdirSync(project)
  if (existing === 'nonempty') fs.writeFileSync(path.join(project, 'keep.txt'), 'mine')

  const saved = { cwd: process.cwd(), path: process.env.PATH, log: console.log }
  console.log = () => {}
  process.chdir(work)
  process.env.PATH = `${bin}${path.delimiter}${saved.path}`
  process.env.FAKE_PNPM_VERSION = version
  if (missing) process.env.FAKE_PNPM_MISSING = '1'
  process.env.FAKE_PNPM_ADD_EXIT = String(addExit)
  process.env.FAKE_PNPM_EXEC_EXIT = String(execExit)
  try {
    let error: Error | undefined
    try {
      await createProject({ projectName: 'my-app', projectPath: project, git: false })
    } catch (e) {
      error = e as Error
    }
    return {
      error,
      exists: fs.existsSync(project),
      entries: fs.existsSync(project) ? fs.readdirSync(project).sort() : [],
      keep: fs.existsSync(path.join(project, 'keep.txt')) ? fs.readFileSync(path.join(project, 'keep.txt'), 'utf8') : null,
    }
  } finally {
    process.chdir(saved.cwd)
    process.env.PATH = saved.path
    console.log = saved.log
    for (const k of ['FAKE_PNPM_VERSION', 'FAKE_PNPM_MISSING', 'FAKE_PNPM_ADD_EXIT', 'FAKE_PNPM_EXEC_EXIT']) delete process.env[k]
    fs.rmSync(root, { recursive: true, force: true })
  }
}

test('pnpm 9, 10.34.5 and 13 are refused before anything is written, 10.34.6 is accepted', async () => {
  for (const version of ['9.0.0', '10.34.5', '13.0.0']) {
    const result = await run({ version })
    assert.match(result.error?.message ?? '', /pnpm/i, `pnpm ${version} is refused`)
    assert.match(result.error?.message ?? '', /10\.34\.6/, `pnpm ${version}: the message names the supported range`)
    assert.equal(result.exists, false, `pnpm ${version}: no folder is created`)
  }
  for (const version of ['10.34.6', '10.35.0', '11.17.0', '12.0.3']) {
    const result = await run({ version })
    assert.equal(result.error, undefined, `pnpm ${version} is accepted: ${result.error?.message}`)
  }
})

test('a missing pnpm fails before the folder is written, with an install hint', async () => {
  const result = await run({ missing: true })
  assert.match(result.error?.message ?? '', /pnpm/i)
  assert.match(result.error?.message ?? '', /install/i)
  assert.equal(result.exists, false)
})

test('a failed install removes the folder this run created', async () => {
  const result = await run({ addExit: 1 })
  assert.match(result.error?.message ?? '', /pnpm add exited with code 1/)
  assert.equal(result.exists, false)
})

test('a failed wizard removes the folder this run created', async () => {
  const result = await run({ execExit: 3 })
  assert.match(result.error?.message ?? '', /Wizard failed with exit code 3/)
  assert.equal(result.exists, false)
})

test('a failed install or wizard leaves an empty folder that already existed, empty', async () => {
  for (const options of [{ addExit: 1 }, { execExit: 3 }]) {
    const result = await run({ ...options, existing: 'empty' })
    assert.ok(result.error, JSON.stringify(options))
    assert.equal(result.exists, true, `${JSON.stringify(options)}: the folder stays`)
    assert.deepEqual(result.entries, [], `${JSON.stringify(options)}: and is empty again`)
  }
})

test('a folder with files in it is refused and never touched', async () => {
  for (const options of [{}, { version: '9.0.0' }, { addExit: 1 }]) {
    const result = await run({ ...options, existing: 'nonempty' })
    assert.ok(result.error, JSON.stringify(options))
    assert.deepEqual(result.entries, ['keep.txt'])
    assert.equal(result.keep, 'mine')
  }
})
