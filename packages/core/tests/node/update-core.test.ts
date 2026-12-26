/**
 * update-core.mjs run for real against a project on disk. A stand-in `pnpm` on
 * PATH answers the registry lookups, the install and `nextspark prepare` the
 * way the real ones touch a project, and logs every call, so each test sees
 * which steps ran and what the project looks like afterwards.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { packageManagerCommand } from '../../scripts/utils/package-manager.mjs'
import { upgradeNotes } from '../../scripts/maintenance/core-updater.mjs'

/** `pnpm` the way the code under test starts it: through cmd.exe, every argument quoted, on Windows (#450) */
function pnpmCall<T extends object>(args: string[], options: T) {
  const call = packageManagerCommand('pnpm', args)
  return [call.command, call.args, { ...options, shell: call.shell, windowsHide: call.windowsHide }] as const
}

const CORE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const UPDATE_CORE = path.join(CORE_DIR, 'scripts/maintenance/update-core.mjs')

const FROM = '0.1.0-beta.188'
const TO = '0.1.0-beta.189'
const NEWER = '0.1.0-beta.190'
const PACKAGES = ['@nextsparkjs/core', '@nextsparkjs/cli', '@nextsparkjs/testing']

const FAKE_HEADER = `const fs = require('node:fs')
const path = require('node:path')
const state = JSON.parse(fs.readFileSync(process.env.FAKE_PNPM_STATE, 'utf8'))
const args = process.argv.slice(2)
`

/** The nextspark CLI the stand-in install puts in node_modules: it logs the call and plays prepare. */
const FAKE_CLI = `${FAKE_HEADER}
fs.appendFileSync(process.env.FAKE_PNPM_LOG, ['nextspark', ...args].join(' ') + '\\n')
if (args.join(' ') !== 'prepare') {
  process.stderr.write('fake nextspark: unexpected call: ' + args.join(' ') + '\\n')
  process.exit(99)
}
if (state.syncExit) {
  fs.mkdirSync(path.join('src', 'app'), { recursive: true })
  fs.writeFileSync(path.join('src', 'app', 'synced-before-failing.txt'), 'partial\\n')
  process.stderr.write('Could not regenerate src/app/(templates)\\n')
  process.exit(state.syncExit)
}
fs.mkdirSync(path.join('src', 'app'), { recursive: true })
fs.writeFileSync(path.join('src', 'app', 'synced-with-core.txt'), 'synced\\n')
// Like prepare, it records the core it generated from
const core = JSON.parse(fs.readFileSync(path.join('node_modules', '@nextsparkjs', 'core', 'package.json'), 'utf8')).version
fs.mkdirSync('.nextspark', { recursive: true })
fs.writeFileSync(path.join('.nextspark', 'generation.json'), JSON.stringify({ versions: { core } }))
`

/**
 * The stand-in npm: `npm pack <name>@<version> --pack-destination <dir>` writes into <dir> the tarball of a package the
 * state publishes as `packs[<name>@<version>]`, and fails like npm for one it does not. An entry of a package is a
 * file's content, `{ content, mode }`, `{ link }` for a symlink or `{ dir: true }` for a directory. It logs the
 * directory it runs in.
 */
const FAKE_NPM = `#!/usr/bin/env node
${FAKE_HEADER}
fs.appendFileSync(process.env.FAKE_PNPM_LOG, ['npm', ...args].join(' ') + '\\n')
fs.appendFileSync(process.env.FAKE_PNPM_LOG + '.npm-cwd', fs.realpathSync(process.cwd()) + '\\n')
const destination = args[0] === 'pack' && args[2] === '--pack-destination' ? args[3] : null
const entries = destination ? (state.packs || {})[args[1]] : undefined
if (!entries) {
  process.stderr.write('npm error 404 Not Found - GET https://user:secret@registry.example/' + args[1] + '\\n')
  process.exit(1)
}
const root = path.join(destination, 'package')
fs.mkdirSync(root, { recursive: true })
for (const [file, entry] of Object.entries(entries)) {
  const target = path.join(root, file)
  if (typeof entry === 'object' && entry.dir) { fs.mkdirSync(target, { recursive: true }); continue }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (typeof entry === 'object' && entry.link) fs.symlinkSync(entry.link, target)
  else fs.writeFileSync(target, typeof entry === 'string' ? entry : entry.content, { mode: typeof entry === 'string' ? 0o644 : entry.mode })
}
require('node:child_process').execFileSync('tar', ['-czf', 'pkg.tgz', 'package'], { cwd: destination })
fs.rmSync(root, { recursive: true, force: true })
`

/**
 * The stand-in pnpm. Its lockfile has a line `<name>@<version> <spec>` for each
 * @nextsparkjs dependency. Its install resolves an exact spec to that version
 * and a ^ or ~ range to the newest published version from the range's own up,
 * as pnpm does for these 0.1.0-beta.N versions; writes what the state's
 * lifecycle scripts write; and can hang halfway, having linked the new versions
 * into node_modules but not written the lockfile yet, and written the pid a
 * test signals it by. Like pnpm, it finds nothing to do when the lockfile
 * already records what package.json asks for and matches its record of the
 * last install it finished, whatever node_modules holds; and with
 * --frozen-lockfile it installs what the lockfile names, or fails without
 * writing when the lockfile doesn't record what package.json asks for.
 */
const FAKE_PNPM = `#!/usr/bin/env node
${FAKE_HEADER}
fs.appendFileSync(process.env.FAKE_PNPM_LOG, args.join(' ') + '\\n')

if (args[0] === 'view') {
  const [, name, field] = args
  if (!state.published[name]) {
    process.stderr.write('404 Not Found - ' + name + '\\n')
    process.exit(1)
  }
  const value = field === 'dist-tags' ? { latest: state.latest } : state.published[name]
  process.stdout.write(JSON.stringify(value) + '\\n')
  process.exit(0)
}

if (args[0] === '--dir') {
  process.chdir(args[1])
  args.splice(0, 2)
}
const frozen = args.includes('--frozen-lockfile')
if (args.filter((arg) => arg !== '--frozen-lockfile').join(' ') !== 'install') {
  process.stderr.write('fake pnpm: unexpected call: ' + args.join(' ') + '\\n')
  process.exit(99)
}
fs.appendFileSync(process.env.FAKE_PNPM_LOG + '.cwd', fs.realpathSync(process.cwd()) + '\\n')
if (state.snapshot) fs.appendFileSync(process.env.FAKE_PNPM_LOG + '.snapshots', fs.readFileSync(path.join(process.cwd(), state.snapshot), 'utf8') + '\\n===\\n')

// Like pnpm, the nearest pnpm-workspace.yaml up from where it runs makes the workspace
const beta = (version) => Number(version.split('.').pop())
let root = process.cwd()
while (!fs.existsSync(path.join(root, 'pnpm-workspace.yaml')) && path.dirname(root) !== root) root = path.dirname(root)
if (!fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) root = process.cwd()
const lockfile = path.join(root, 'pnpm-lock.yaml')
const lastInstall = path.join(root, 'node_modules', '.fake-last-install')
const listed = fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))
  ? [...fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8').matchAll(/(?:^\\s*-\\s*|[\\[,]\\s*)(?:'([^'*]+)'|"([^"*]+)"|([\\w.\\/-]+))(?=\\s*(?:[,\\]#]|$))/gm)].map((m) => m[1] || m[2] || m[3])
  : []
const importers = [root, ...listed.map((dir) => path.join(root, dir))].filter((dir) => fs.existsSync(path.join(dir, 'package.json')))

const pins = []
for (const dir of importers) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  for (const field of ['dependencies', 'devDependencies']) {
    for (const [name, spec] of Object.entries(manifest[field] || {})) {
      if (!name.startsWith('@nextsparkjs/')) continue
      const base = spec.replace(/^[\\^~]/, '')
      const version = base === spec
        ? spec
        : (state.published[name] || []).filter((candidate) => beta(candidate) >= beta(base)).sort((a, b) => beta(b) - beta(a))[0] || base
      pins.push({ dir, name, spec, version })
    }
  }
}

const read = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
const locked = read(lockfile)
const lockedLine = ({ name, spec }) => (locked ?? '').split('\\n').find((line) => line.startsWith(name + '@') && line.endsWith(' ' + spec))
if (frozen) {
  if (!pins.every(lockedLine)) {
    process.stderr.write('ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with package.json\\n')
    process.exit(1)
  }
  for (const pin of pins) pin.version = lockedLine(pin).split(' ')[0].slice(pin.name.length + 1)
}
if (locked !== null && locked === read(lastInstall) && pins.every(lockedLine)) {
  process.stdout.write('Already up to date\\n')
  process.exit(0)
}

for (const [file, content] of Object.entries(state.installWrites || {})) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}
if (state.installShell) require('node:child_process').execFileSync('sh', ['-c', state.installShell], { stdio: 'inherit' })

const link = () => {
  for (const { dir: importer, name, version } of pins) {
    const dir = path.join(importer, 'node_modules', name)
    fs.mkdirSync(dir, { recursive: true })
    const bin = name === '@nextsparkjs/cli' ? { nextspark: 'bin/nextspark.js' } : undefined
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version, bin, ...(name === '@nextsparkjs/core' ? state.coreManifest : {}) }))
    if (bin) {
      fs.mkdirSync(path.join(dir, 'bin'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'bin', 'nextspark.js'), ${JSON.stringify(FAKE_CLI)})
    }
  }
}

const finish = () => {
  if (state.installLeavesChildMs) {
    // A lifecycle script that leaves a process of its own running in the install's process group, and writes once it is done
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'require("node:fs").writeFileSync(process.argv[2], String(process.pid)); setTimeout(() => require("node:fs").writeFileSync(process.argv[1], ""), ' + state.installLeavesChildMs + ')', process.env.FAKE_PNPM_LOG + '.leftover-finished', process.env.FAKE_PNPM_LOG + '.leftover-running'], { stdio: 'ignore' })
    child.unref()
    while (!fs.existsSync(process.env.FAKE_PNPM_LOG + '.leftover-running')) require('node:child_process').spawnSync('sleep', ['0.05'])
  }
  if (state.installExit) {
    fs.writeFileSync(lockfile, 'half-written lockfile\\n')
    process.stderr.write('ERR_PNPM_FETCH_FAIL\\n')
    process.exit(state.installExit)
  }
  link()
  // Like pnpm, it keeps the importers the workspace has
  const importersBlock = locked !== null && locked.includes('importers:') ? locked.slice(locked.indexOf('importers:')) : ''
  const content = frozen ? locked : pins.map(({ name, version, spec }) => name + '@' + version + ' ' + spec + '\\n').join('') + importersBlock
  if (!frozen) fs.writeFileSync(lockfile, content)
  fs.mkdirSync(path.dirname(lastInstall), { recursive: true })
  fs.writeFileSync(lastInstall, content)
  for (const { dir } of pins.filter(({ name }) => name === '@nextsparkjs/core')) {
    const migrations = path.join(dir, 'node_modules', '@nextsparkjs', 'core', 'migrations')
    fs.mkdirSync(migrations, { recursive: true })
    for (const file of state.newMigrations || []) fs.writeFileSync(path.join(migrations, file), '')
    if (state.changelog !== undefined) fs.writeFileSync(path.join(dir, 'node_modules', '@nextsparkjs', 'core', 'CHANGELOG.md'), state.changelog)
  }
  process.exit(0)
}

if (state.installHangMs) {
  link()
  const ignoreSignals = state.installIgnoreSignals || state.lifecycleIgnoresSignals ? 'for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {}); ' : ''
  if (state.installIgnoreSignals) for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {})
  // A lifecycle script of its own, as pnpm runs them: a child that says when it is running and would write once the install finishes
  const lifecycle = require('node:child_process').spawn(process.execPath, ['-e', ignoreSignals + 'require("node:fs").writeFileSync(process.argv[2], ""); setTimeout(() => require("node:fs").writeFileSync(process.argv[1], ""), ' + state.installHangMs + ')', process.env.FAKE_PNPM_LOG + '.lifecycle-finished', process.env.FAKE_PNPM_LOG + '.lifecycle-running'], { stdio: 'ignore' })
  fs.writeFileSync(process.env.FAKE_PNPM_LOG + '.started', process.pid + ' ' + lifecycle.pid)
  setTimeout(() => {
    fs.writeFileSync(process.env.FAKE_PNPM_LOG + '.finished', '')
    finish()
  }, state.installHangMs)
} else {
  finish()
}
`

interface ProjectOptions {
  pins?: Record<string, string>
  files?: Record<string, string>
  /** The version node_modules holds of every @nextsparkjs package package.json declares, or none */
  installed?: string | null
  /** web-mobile puts the app in web/, under the workspace root that holds the lockfile */
  webMobile?: boolean
  /** 'commit' commits the project, 'init' only runs git init, 'none' leaves it outside git */
  git?: 'commit' | 'init' | 'none'
  /** The spec the lockfile records for a package, when it isn't the one package.json declares */
  lockedSpecs?: Record<string, string>
  /** 'none' leaves the project without pnpm-lock.yaml, 'ignored' has .gitignore ignore it */
  lockfile?: 'commit' | 'none' | 'ignored'
  /** false creates a non-project directory without the root marker. */
  nextsparkConfig?: boolean
  /** The importers of the lockfile besides the root and, for web-mobile, web and mobile */
  importers?: string[]
}

type PackEntry = string | { content: string, mode: number } | { link: string } | { dir: true }

interface FakeState {
  published?: Record<string, string[]>
  latest?: string
  installExit?: number
  installWrites?: Record<string, string>
  /** A shell script the install's lifecycle runs where the install runs, after installWrites */
  installShell?: string
  installHangMs?: number
  /** The hanging install and its lifecycle script ignore SIGINT, SIGTERM and SIGHUP */
  installIgnoreSignals?: boolean
  /** Only the hanging install's lifecycle script ignores them */
  lifecycleIgnoresSignals?: boolean
  /** The install leaves a process running in its group, which writes after this many ms */
  installLeavesChildMs?: number
  syncExit?: number
  newMigrations?: string[]
  /** The CHANGELOG.md the installed core has */
  changelog?: string
  /** A file, relative to where the install runs, whose content every install records before it runs */
  snapshot?: string
  /** What the installed @nextsparkjs/core declares besides its name and version: its dependencies, say */
  coreManifest?: Record<string, unknown>
  /** The packages the stand-in `npm pack` downloads, as `<name>@<version>` -> their entries (see FAKE_NPM) */
  packs?: Record<string, Record<string, PackEntry>>
}

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

/** The `importers:` section of a lockfile with these workspace packages. */
function importersBlock(ids: string[]) {
  return `importers:\n${ids.map((id) => `\n  ${id}:\n    dependencies: {}\n`).join('')}`
}

/** The lockfile the stand-in install writes for these pins, each recorded with `spec` or else its exact version. */
function lockfileFor(pins: Array<[string, string, string?]>) {
  return pins.map(([name, version, spec = version]) => `${name}@${version} ${spec}\n`).join('')
}

/**
 * A project as `nextspark init` leaves one, committed, with the @nextsparkjs
 * packages installed at `installed`. Returns the directory update-core runs
 * in: web/ for web-mobile.
 */
function createProject(t: { after: (fn: () => void) => void }, { pins, files = {}, installed = FROM, webMobile = false, git: gitMode = 'commit', lockedSpecs = {}, lockfile = 'commit', nextsparkConfig = true, importers = [] }: ProjectOptions = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'update-core-'))
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }))
  const root = webMobile ? path.join(repo, 'web') : repo

  const manifest = {
    name: 'acme-app',
    version: '0.1.0',
    private: true,
    scripts: {
      dev: 'nextspark dev',
      build: 'nextspark build',
      'acme:seed': 'node scripts/seed.mjs',
    },
    dependencies: {
      '@nextsparkjs/core': FROM,
      '@nextsparkjs/cli': FROM,
      next: '15.5.24',
      zod: '^4.1.0',
    },
    devDependencies: {
      '@nextsparkjs/testing': FROM,
      typescript: '^5.0.0',
    },
  }
  if (pins) {
    for (const [name, spec] of Object.entries(pins)) {
      if (name in manifest.devDependencies) (manifest.devDependencies as Record<string, string>)[name] = spec
      else (manifest.dependencies as Record<string, string>)[name] = spec
    }
  }

  const declared: Record<string, string> = { ...manifest.dependencies, ...manifest.devDependencies }
  const workspace: Record<string, string> = {
    'pnpm-lock.yaml': lockfileFor(PACKAGES.map((name) => [name, installed ?? FROM, lockedSpecs[name] ?? declared[name]])) + importersBlock(['.', ...(webMobile ? ['web', 'mobile'] : []), ...importers]),
    '.gitignore': `node_modules\n.next\n${lockfile === 'ignored' ? 'pnpm-lock.yaml\n' : ''}`,
    'pnpm-workspace.yaml': webMobile ? "packages:\n  - 'web'\n  - 'mobile'\n" : 'packages: []\n',
  }
  if (lockfile === 'none') delete workspace['pnpm-lock.yaml']
  if (webMobile) {
    for (const [file, content] of Object.entries({ ...workspace, 'package.json': `${JSON.stringify({ name: 'acme', private: true }, null, 2)}\n`, 'mobile/package.json': `${JSON.stringify({ name: 'mobile', private: true }, null, 2)}\n`, 'mobile/app.json': '{ "name": "acme" }\n' })) {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
      fs.writeFileSync(path.join(repo, file), content)
    }
  }
  const tree: Record<string, string> = {
    'package.json': `${JSON.stringify(manifest, null, 2)}\n`,
    ...(webMobile ? { 'pnpm-workspace.yaml': 'packages: []\n' } : workspace),
    '.env': 'DATABASE_URL=postgres://localhost/acme\n',
    ...(nextsparkConfig ? { 'nextspark.config.ts': "export default { plugins: ['acme-billing'] }\n" } : {}),
    'src/app/page.tsx': 'export default function Page() { return null }\n',
    'next.config.mjs': 'export default {}\n',
    'tsconfig.json': '{ "compilerOptions": { "strict": true } }\n',
    'config/theme.config.ts': 'export const acmeThemeConfig = { name: "acme" }\n',
    'plugins/acme-billing/plugin.config.ts': 'export const billing = {}\n',
    ...files,
  }
  for (const [file, content] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
  if (installed) {
    const declared = JSON.parse(tree['package.json'])
    for (const name of Object.keys({ ...declared.dependencies, ...declared.devDependencies }).filter((dep) => dep.startsWith('@nextsparkjs/'))) {
      fs.mkdirSync(path.join(root, 'node_modules', name), { recursive: true })
      fs.writeFileSync(path.join(root, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: installed }))
    }
    fs.mkdirSync(path.join(repo, 'node_modules'), { recursive: true })
    if (lockfile !== 'none') fs.writeFileSync(path.join(repo, 'node_modules', '.fake-last-install'), workspace['pnpm-lock.yaml'])
  }

  if (gitMode !== 'none') git(repo, 'init', '-q', '-b', 'main')
  if (gitMode === 'commit') {
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'Generated project')
  }
  return root
}

/** A directory with the stand-in pnpm and its state, and the environment that puts it first on PATH. */
function fakePnpm(state: FakeState = {}) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'update-core-bin-'))
  fs.writeFileSync(path.join(bin, 'pnpm'), FAKE_PNPM, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'npm'), FAKE_NPM, { mode: 0o755 })
  const statePath = path.join(bin, 'state.json')
  const logPath = path.join(bin, 'calls.log')
  fs.writeFileSync(statePath, JSON.stringify({
    published: state.published ?? Object.fromEntries(PACKAGES.map((name) => [name, [FROM, TO]])),
    latest: state.latest ?? TO,
    installExit: state.installExit ?? 0,
    installWrites: state.installWrites ?? {},
    installShell: state.installShell ?? '',
    installHangMs: state.installHangMs ?? 0,
    installIgnoreSignals: state.installIgnoreSignals ?? false,
    lifecycleIgnoresSignals: state.lifecycleIgnoresSignals ?? false,
    installLeavesChildMs: state.installLeavesChildMs ?? 0,
    syncExit: state.syncExit ?? 0,
    newMigrations: state.newMigrations ?? [],
    changelog: state.changelog,
    coreManifest: state.coreManifest ?? {},
    snapshot: state.snapshot ?? '',
    packs: state.packs ?? {},
  }))
  fs.writeFileSync(logPath, '')
  return {
    bin,
    logPath,
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_PNPM_STATE: statePath, FAKE_PNPM_LOG: logPath },
    calls: () => fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean),
    /** What `snapshot` held at the start of each install */
    snapshots: () => (fs.existsSync(`${logPath}.snapshots`) ? fs.readFileSync(`${logPath}.snapshots`, 'utf8') : '').split('\n===\n').filter(Boolean),
    /** The directory each install ran in */
    installDirs: () => (fs.existsSync(`${logPath}.cwd`) ? fs.readFileSync(`${logPath}.cwd`, 'utf8') : '').split('\n').filter(Boolean),
    remove: () => fs.rmSync(bin, { recursive: true, force: true }),
  }
}

function runUpdateCore(root: string, args: string[], state: FakeState = {}) {
  const pnpm = fakePnpm(state)
  try {
    const result = spawnSync(process.execPath, [UPDATE_CORE, ...args], { cwd: root, encoding: 'utf8', timeout: 60_000, env: pnpm.env })
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      output: `${result.stdout}${result.stderr}`,
      calls: pnpm.calls(),
      installDirs: pnpm.installDirs(),
      npmDirs: fs.existsSync(`${pnpm.logPath}.npm-cwd`) ? fs.readFileSync(`${pnpm.logPath}.npm-cwd`, 'utf8').split('\n').filter(Boolean) : [],
      snapshots: pnpm.snapshots(),
    }
  } finally {
    pnpm.remove()
  }
}

/** The rollback command a report prints. */
function rollbackIn(output: string) {
  const command = output.match(/^ {4}(git reset --hard \S+ && .+)$/m)?.[1]
  assert.ok(command, `no rollback command in:\n${output}`)
  return command
}

/** The rollback printed before the first change, for a run killed before it can report. */
function earlyRollbackIn(output: string) {
  const command = output.match(/^ {5}(git reset --hard \S+ && .+)$/m)?.[1]
  assert.ok(command, `no rollback command in:\n${output}`)
  return command
}

/** Runs the rollback exactly as printed, in `cwd`, with the stand-in pnpm. */
function runRollback(cwd: string, command: string) {
  const pnpm = fakePnpm()
  try {
    const result = spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8', timeout: 60_000, env: pnpm.env })
    return { status: result.status, output: `${result.stdout}${result.stderr}` }
  } finally {
    pnpm.remove()
  }
}

/** Every file under `dir` but .git and node_modules, with its bytes. */
function snapshot(dir: string, base = dir, files = new Map<string, string>()) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) snapshot(full, base, files)
    else files.set(path.relative(base, full), fs.readFileSync(full, 'base64'))
  }
  return files
}

/** What git holds: every ref and where it points. */
function gitRefs(root: string) {
  return git(root, 'for-each-ref', '--format=%(refname) %(objectname)')
}

function installedVersions(root: string) {
  return PACKAGES.map((name) => JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version)
}

/** Where HEAD is: the branch it is on, or the commit it is detached at. */
function gitHead(repo: string) {
  return `${git(repo, 'rev-parse', '--symbolic-full-name', 'HEAD')} ${git(repo, 'rev-parse', 'HEAD')}`
}

type RepoState = ReturnType<typeof stateOf>

function stateOf(repo: string) {
  return { repo, files: snapshot(repo), refs: gitRefs(repo), head: gitHead(repo) }
}

/** Checks that the repository is as `before` had it: the same files, nothing uncommitted, the same refs and HEAD. */
function assertSameRepo(before: RepoState) {
  assert.deepEqual(snapshot(before.repo), before.files)
  assert.equal(git(before.repo, 'status', '--porcelain', '--ignore-submodules=none'), '')
  assert.equal(gitRefs(before.repo), before.refs)
  assert.equal(gitHead(before.repo), before.head)
}

/**
 * Checks that `command`, the rollback a run printed, run as printed from `cwd`,
 * succeeds and puts the repository back as `before` had it, with the packages
 * reinstalled at FROM.
 */
function assertRollbackRestores(cwd: string, output: string, before: RepoState, command = rollbackIn(output)) {
  const rollback = runRollback(cwd, command)
  assert.equal(rollback.status, 0, `${command}\n${rollback.output}`)
  assertSameRepo(before)
  assert.deepEqual(installedVersions(cwd), PACKAGES.map(() => FROM))
}

/** update-core started in the background, with its output collected as it comes. */
function startUpdateCore(root: string, args: string[], pnpm: ReturnType<typeof fakePnpm>) {
  const child = spawn(process.execPath, [UPDATE_CORE, ...args], { cwd: root, env: pnpm.env })
  const run = {
    child,
    stdout: '',
    stderr: '',
    /** Once its output is closed too, which processes it started can hold open after it is gone */
    exited: new Promise<{ status: number | null, signal: NodeJS.Signals | null }>((resolve) => child.on('close', (status, signal) => resolve({ status, signal }))),
    /** As soon as update-core itself is gone */
    gone: new Promise<NodeJS.Signals | null>((resolve) => child.on('exit', (_status, signal) => resolve(signal))),
  }
  child.stdout.on('data', (chunk) => { run.stdout += chunk })
  child.stderr.on('data', (chunk) => { run.stderr += chunk })
  return run
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function running(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/** Waits for the stand-in install to hang with its lifecycle script running, and returns both their pids. */
async function hangingInstall(t: { after: (fn: () => void) => void }, pnpm: ReturnType<typeof fakePnpm>, run: ReturnType<typeof startUpdateCore>) {
  const started = `${pnpm.logPath}.started`
  for (const deadline = Date.now() + 30_000; !fs.existsSync(started) || fs.readFileSync(started, 'utf8') === '' || !fs.existsSync(`${pnpm.logPath}.lifecycle-running`); await sleep(50)) {
    assert.ok(Date.now() < deadline, `the install never started:\n${run.stdout}${run.stderr}`)
  }
  const pids = fs.readFileSync(started, 'utf8').split(' ').map(Number)
  t.after(() => {
    for (const pid of pids) {
      try { process.kill(pid, 'SIGKILL') } catch {}
    }
  })
  return pids
}

test('updates the @nextsparkjs pins of a generated project and leaves the rest of it the project\'s own', (t) => {
  const root = createProject(t)
  const manifestBefore = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const before = snapshot(root)
  const head = git(root, 'rev-parse', 'HEAD')

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /Update Complete/)
  assert.match(result.stdout, /Commit the update, with core\.version\.json/)
  assert.match(result.stdout, new RegExp(`Starting from commit ${head.slice(0, 12)}[^\\n]*\\n {5}git reset --hard ${head.slice(0, 12)} && git clean -fd && rm -rf node_modules && pnpm install --frozen-lockfile\\n[\\s\\S]*\\[2/5\\]`))

  const manifestAfter = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.deepEqual(manifestAfter, {
    ...manifestBefore,
    dependencies: { ...manifestBefore.dependencies, '@nextsparkjs/core': TO, '@nextsparkjs/cli': TO },
    devDependencies: { ...manifestBefore.devDependencies, '@nextsparkjs/testing': TO },
  })

  const after = snapshot(root)
  for (const [file, content] of before) {
    if (file.startsWith('plugins/') || file.startsWith('config/') || file.startsWith('.env') || file === 'src/app/page.tsx') {
      assert.equal(after.get(file), content, `${file} changed`)
    }
  }
  for (const dir of ['core', 'packages', 'apps', '.rules']) {
    assert.equal(fs.existsSync(path.join(root, dir)), false, `${dir}/ was written into the project`)
  }

  assert.ok(result.calls.includes('install'), result.calls.join('\n'))
  assert.ok(result.calls.includes('nextspark prepare'), result.calls.join('\n'))
  assert.equal(fs.readFileSync(path.join(root, 'src/app/synced-with-core.txt'), 'utf8'), 'synced\n')

  const record = JSON.parse(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8'))
  assert.equal(record.version, TO)
  assert.equal(record.previousVersion, FROM)
})

test('an update that reaches 0.1.0-beta.200 points next-themes imports at core\'s theme provider; one that does not leaves them', (t) => {
  const BETA_200 = '0.1.0-beta.200'
  const files = {
    'components/Navbar.tsx': "'use client'\nimport { useTheme } from 'next-themes'\n",
    'lib/other.ts': "import NextThemes from 'next-themes'\n",
  }
  const published = Object.fromEntries(PACKAGES.map((name) => [name, [FROM, TO, BETA_200]]))

  const below = createProject(t, { files })
  const short = runUpdateCore(below, ['--version', TO], { published })
  assert.equal(short.status, 0, short.output)
  assert.doesNotMatch(short.stdout, /Rewriting project code/)
  assert.equal(fs.readFileSync(path.join(below, 'components/Navbar.tsx'), 'utf8'), files['components/Navbar.tsx'])

  const root = createProject(t, { files })
  const result = runUpdateCore(root, ['--version', BETA_200], { published, latest: BETA_200 })
  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /Rewriting project code for 0\.1\.0-beta\.200: [^\n]*\n {5}components\/Navbar\.tsx\n {5}Still loading next-themes, not rewritten [^\n]*lib\/other\.ts/)
  assert.equal(fs.readFileSync(path.join(root, 'components/Navbar.tsx'), 'utf8'), "'use client'\nimport { useTheme } from '@nextsparkjs/core/providers/theme-provider'\n")
  assert.equal(fs.readFileSync(path.join(root, 'lib/other.ts'), 'utf8'), files['lib/other.ts'])
})

test('sets a ^ or ~ range to the exact target, keeping the indentation and the key order of package.json', (t) => {
  const root = createProject(t, { pins: { '@nextsparkjs/cli': `^${FROM}`, '@nextsparkjs/testing': `~${FROM}` } })
  const text = fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/^(?: {2})+/gm, (indent) => '\t'.repeat(indent.length / 2))
  fs.writeFileSync(path.join(root, 'package.json'), text)
  git(root, 'commit', '-q', '-am', 'Tabs')

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  const expected = text
    .replace(`"@nextsparkjs/core": "${FROM}"`, `"@nextsparkjs/core": "${TO}"`)
    .replace(`"@nextsparkjs/cli": "^${FROM}"`, `"@nextsparkjs/cli": "${TO}"`)
    .replace(`"@nextsparkjs/testing": "~${FROM}"`, `"@nextsparkjs/testing": "${TO}"`)
  assert.equal(fs.readFileSync(path.join(root, 'package.json'), 'utf8'), expected)
})

test('--version installs exactly that version when package.json had ranges and a newer version is published', (t) => {
  const root = createProject(t, { pins: { '@nextsparkjs/core': `^${FROM}`, '@nextsparkjs/cli': `^${FROM}`, '@nextsparkjs/testing': `~${FROM}` } })

  const result = runUpdateCore(root, ['--version', TO], {
    published: Object.fromEntries(PACKAGES.map((name) => [name, [FROM, TO, NEWER]])),
    latest: NEWER,
  })

  assert.equal(result.status, 0, result.output)
  assert.deepEqual(installedVersions(root), PACKAGES.map(() => TO))
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.deepEqual(PACKAGES.map((name) => manifest.dependencies[name] ?? manifest.devDependencies[name]), PACKAGES.map(() => TO))
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8')).version, TO)
})

test('a project already declaring and holding the target is left alone, whether or not it has a core.version.json', (t) => {
  const root = createProject(t, { pins: Object.fromEntries(PACKAGES.map((name) => [name, TO])), installed: TO, files: { '.nextspark/generation.json': JSON.stringify({ versions: { core: TO } }) } })
  const before = stateOf(root)

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /Already on 0\.1\.0-beta\.189/)
  assert.doesNotMatch(result.output, /Update Complete|Installing|Syncing/)
  assert.deepEqual(result.calls.filter((call) => !call.startsWith('view ')), [])
  assert.deepEqual(snapshot(root), before.files)
  assert.equal(git(root, 'status', '--porcelain'), '')
})

test('a core.version.json that already names the target does not stand in for the packages being on it', (t) => {
  const root = createProject(t, { files: { 'core.version.json': `${JSON.stringify({ version: TO }, null, 2)}\n` } })

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.ok(result.calls.includes('install'), result.calls.join('\n'))
  assert.deepEqual(installedVersions(root), PACKAGES.map(() => TO))
})

const REFUSALS: Array<{
  name: string
  project?: ProjectOptions
  args?: string[]
  published?: Record<string, string[]>
  dirty?: boolean
  message: RegExp
}> = [
  {
    name: 'a @nextsparkjs package the project uses is not published at the target',
    published: { '@nextsparkjs/core': [FROM, TO], '@nextsparkjs/cli': [FROM, TO], '@nextsparkjs/testing': [FROM] },
    message: /Not published at 0\.1\.0-beta\.189: @nextsparkjs\/testing/,
  },
  {
    name: 'the target is older than the installed version',
    args: ['--version', '0.1.0-beta.187'],
    published: Object.fromEntries(PACKAGES.map((name) => [name, ['0.1.0-beta.187', FROM]])),
    message: /older than the installed 0\.1\.0-beta\.188/,
  },
  {
    name: 'package.json takes a @nextsparkjs package from a tarball',
    project: { pins: { '@nextsparkjs/cli': 'file:../nextsparkjs-cli.tgz' } },
    message: /somewhere other than the registry[\s\S]*@nextsparkjs\/cli: file:/,
  },
  {
    name: 'the project has uncommitted changes',
    dirty: true,
    message: /Uncommitted changes/,
  },
  {
    name: 'the project is not in a git repository',
    project: { git: 'none' },
    message: /needs the project in a git repository with a commit/,
  },
  {
    name: 'the git repository has no commit yet',
    project: { git: 'init' },
    message: /needs the project in a git repository with a commit/,
  },
  {
    name: 'nextspark.config.ts is missing, so nextspark prepare cannot resolve the project root',
    project: { nextsparkConfig: false },
    message: /nextspark\.config\.ts is missing/,
  },
  {
    name: 'the project has no pnpm-lock.yaml, which the rollback installs from',
    project: { lockfile: 'none' },
    message: /No pnpm-lock\.yaml here or above/,
  },
  {
    name: 'pnpm-lock.yaml is ignored instead of committed',
    project: { lockfile: 'ignored' },
    message: /pnpm-lock\.yaml isn't committed/,
  },
  {
    name: 'the project keeps core in core/ instead of installing @nextsparkjs/core',
    project: {
      installed: null,
      files: {
        'package.json': `${JSON.stringify({ name: 'legacy-app', scripts: { dev: 'next dev' }, dependencies: { next: '15.0.0' } }, null, 2)}\n`,
        'core/lib/index.ts': 'export {}\n',
      },
    },
    message: /keeps the framework in core\//,
  },
]

for (const refusal of REFUSALS) {
  test(`stops before changing anything when ${refusal.name}`, (t) => {
    const root = createProject(t, refusal.project)
    if (refusal.dirty) {
      fs.mkdirSync(path.join(root, 'components'), { recursive: true })
      fs.writeFileSync(path.join(root, 'components/wip.ts'), 'export {}\n')
    }
    const files = snapshot(root)
    const refs = refusal.project?.git === 'none' || refusal.project?.git === 'init' ? null : gitRefs(root)

    const result = runUpdateCore(root, refusal.args ?? ['--version', TO], { published: refusal.published })

    assert.notEqual(result.status, 0, result.output)
    assert.match(result.stderr, refusal.message)
    assert.match(result.stderr, /Nothing was changed/)
    assert.deepEqual(snapshot(root), files)
    if (refs !== null) assert.equal(gitRefs(root), refs)
    assert.deepEqual(result.calls.filter((call) => !call.startsWith('view ')), [])
  })
}

test('uncommitted edits alongside @nextsparkjs pins already set to the target by hand are refused, not taken for an unfinished update', (t) => {
  const root = createProject(t)
  const manifestPath = path.join(root, 'package.json')
  fs.writeFileSync(manifestPath, fs.readFileSync(manifestPath, 'utf8').replaceAll(`"${FROM}"`, `"${TO}"`))
  fs.writeFileSync(path.join(root, 'src/app/page.tsx'), 'export default function Page() { return "my own page" }\n')
  fs.writeFileSync(path.join(root, 'next.config.mjs'), 'export default { reactStrictMode: true }\n')
  fs.writeFileSync(path.join(root, 'tsconfig.json'), '{ "compilerOptions": { "strict": false } }\n')
  const files = snapshot(root)
  const refs = gitRefs(root)

  const result = runUpdateCore(root, ['--version', TO])

  assert.notEqual(result.status, 0, result.output)
  assert.match(result.stderr, /Uncommitted changes[\s\S]*Nothing was changed/)
  assert.doesNotMatch(result.output, /Resuming|Update Complete|git reset --hard/)
  assert.deepEqual(result.calls.filter((call) => !call.startsWith('view ')), [])
  assert.deepEqual(snapshot(root), files)
  assert.equal(gitRefs(root), refs)
})

test('a failed prepare exits non-zero, records no version, undoes nothing and prints a rollback that restores the project', (t) => {
  const record = `${JSON.stringify({ version: FROM }, null, 2)}\n`
  const root = createProject(t, { files: { 'core.version.json': record } })
  const before = stateOf(root)
  const head = git(root, 'rev-parse', 'HEAD')

  const result = runUpdateCore(root, ['--version', TO], { syncExit: 23 })

  assert.equal(result.status, 1, result.output)
  assert.ok(result.calls.includes('nextspark prepare'), 'the prepare step never ran')
  assert.doesNotMatch(result.output, /Update Complete|Next steps/)
  assert.equal(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8'), record)

  assert.match(result.stderr, /Update to 0\.1\.0-beta\.189 did not finish/)
  assert.match(result.stderr, /Failed during: nextspark prepare \(exit 23; what it reported is above\)/)
  assert.match(result.stderr, /Done before that:[\s\S]*package\.json: @nextsparkjs\/core 0\.1\.0-beta\.188 -> 0\.1\.0-beta\.189/)
  assert.match(result.stderr, /Done before that:[\s\S]*pnpm install: every @nextsparkjs package installed at 0\.1\.0-beta\.189/)
  assert.match(result.stderr, /Not reached:\n {4}- write core\.version\.json\n/)
  assert.match(result.stderr, /git status now[^\n]*\n(?: {4}.+\n)*? {4}\?\? src\/app\/synced-before-failing\.txt\n/)
  assert.match(result.stderr, /git status now[^\n]*\n(?: {4}.+\n)*? {4} M package\.json\n/)
  assert.equal(rollbackIn(result.stderr), `git reset --hard ${head.slice(0, 12)} && git clean -fd && rm -rf node_modules && pnpm install --frozen-lockfile`)
  assert.doesNotMatch(result.output, /picks up|put back as they were|leaving these changes uncommitted/)

  assertRollbackRestores(root, result.stderr, before)
})

test('after a failed prepare, running update-core again without rolling back is refused', (t) => {
  const root = createProject(t)
  assert.notEqual(runUpdateCore(root, ['--version', TO], { syncExit: 1 }).status, 0)
  const files = snapshot(root)

  const result = runUpdateCore(root, ['--version', TO])

  assert.notEqual(result.status, 0, result.output)
  assert.match(result.stderr, /Uncommitted changes[\s\S]*Nothing was changed/)
  assert.doesNotMatch(result.output, /Resuming|Update Complete/)
  assert.deepEqual(snapshot(root), files)
  assert.deepEqual(result.calls.filter((call) => !call.startsWith('view ')), [])
})

test('a failed install whose lifecycle scripts wrote src/app is left as it failed, and its rollback restores everything', (t) => {
  const root = createProject(t)
  const before = stateOf(root)

  const result = runUpdateCore(root, ['--version', TO], {
    installExit: 1,
    installWrites: {
      'src/app/page.tsx': 'export default function Page() { return "synced by postinstall" }\n',
      'src/app/(templates)/from-postinstall.tsx': 'export {}\n',
    },
  })

  assert.equal(result.status, 1, result.output)
  assert.equal(result.calls.includes('nextspark prepare'), false)
  assert.equal(fs.existsSync(path.join(root, 'core.version.json')), false)
  assert.match(result.stderr, /Failed during: pnpm install \(exit 1\)/)
  assert.match(result.stderr, /Not reached:\n {4}- nextspark prepare\n {4}- write core\.version\.json\n/)
  assert.match(result.stderr, /git status now[^\n]*\n(?: {4}.+\n)*? {4} M src\/app\/page\.tsx\n/)
  assert.match(result.stderr, /git status now[^\n]*\n(?: {4}.+\n)*? {4} M pnpm-lock\.yaml\n/)
  assert.doesNotMatch(result.output, /put back as they were|picks up/)
  // Nothing is undone by the run: the pins it set stay, next to what the scripts wrote
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.dependencies['@nextsparkjs/core'], TO)

  assertRollbackRestores(root, result.stderr, before)
  const again = runUpdateCore(root, ['--version', TO])
  assert.equal(again.status, 0, again.output)
})

test('in a web-mobile project the rollback run from web/ also restores and cleans the workspace root', (t) => {
  const web = createProject(t, { webMobile: true })
  const repo = path.dirname(web)
  const before = stateOf(repo)

  const result = runUpdateCore(web, ['--version', TO], {
    installExit: 1,
    // Relative to the workspace root, where the install runs
    installWrites: { 'mobile/app.json': '{ "name": "rewritten" }\n', 'stray-from-postinstall.txt': 'x\n' },
  })

  assert.equal(result.status, 1, result.output)
  assert.match(result.stderr, /git status now[^\n]*\n(?: {4}.+\n)*? {4}\?\? \.\.\/stray-from-postinstall\.txt\n/)
  assert.deepEqual(result.installDirs, [fs.realpathSync(repo)])
  assert.equal(rollbackIn(result.stderr).replace(/^git reset --hard \S+ && /, ''), 'git clean -fd :/ && rm -rf ../node_modules node_modules && pnpm --dir .. install --frozen-lockfile')
  assertRollbackRestores(web, result.stderr, before)
  assert.equal(fs.existsSync(path.join(repo, 'web/pnpm-lock.yaml')), false)
})

test('in a web-mobile project the install runs where pnpm-lock.yaml is, not in web/, which has a pnpm-workspace.yaml of its own', (t) => {
  const web = createProject(t, { webMobile: true })
  const repo = path.dirname(web)

  const result = runUpdateCore(web, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.deepEqual(result.installDirs, [fs.realpathSync(repo)])
  assert.equal(fs.existsSync(path.join(web, 'pnpm-lock.yaml')), false)
  assert.deepEqual(installedVersions(web), PACKAGES.map(() => TO))
  assert.equal(fs.readFileSync(path.join(repo, 'pnpm-lock.yaml'), 'utf8'), lockfileFor(PACKAGES.map((name) => [name, TO])) + importersBlock(['.', 'web', 'mobile']))
  assert.match(result.stdout, /Roll back: git reset --hard \S+ && git clean -fd :\/ && rm -rf \.\.\/node_modules node_modules && pnpm --dir \.\. install --frozen-lockfile\n/)
})

test('in a web-mobile project it lists the @nextsparkjs pins in mobile/ and the workspace root it did not move, with the install to run', (t) => {
  const web = createProject(t, { webMobile: true })
  const repo = path.dirname(web)
  fs.writeFileSync(path.join(repo, 'mobile/package.json'), `${JSON.stringify({ name: 'mobile', private: true, dependencies: { '@nextsparkjs/mobile': FROM } }, null, 2)}\n`)
  fs.writeFileSync(path.join(repo, 'package.json'), `${JSON.stringify({ name: 'acme', private: true, devDependencies: { '@nextsparkjs/ai-workflow': FROM, '@nextsparkjs/local': 'workspace:*' } }, null, 2)}\n`)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'Mobile and ai-workflow')

  const result = runUpdateCore(web, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /Not moved: [^\n]*other packages of the workspace[^\n]*\n {4}\.\.\/package\.json: @nextsparkjs\/ai-workflow 0\.1\.0-beta\.188\n {4}\.\.\/mobile\/package\.json: @nextsparkjs\/mobile 0\.1\.0-beta\.188\n {2}Set each to 0\.1\.0-beta\.189, then run: pnpm --dir \.\. install\n/)
  assert.doesNotMatch(result.stdout, /workspace:\*/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'mobile/package.json'), 'utf8')).dependencies['@nextsparkjs/mobile'], FROM)
})

/** A web-mobile project whose workspace yaml is `yaml`, with a directory per name in `dirs` pinning @nextsparkjs/mobile at FROM. */
function webMobileWith(t: Parameters<typeof createProject>[0], yaml: string, dirs: string[], unlisted: string[] = []) {
  const web = createProject(t, { webMobile: true })
  const repo = path.dirname(web)
  fs.writeFileSync(path.join(repo, 'pnpm-workspace.yaml'), yaml)
  for (const dir of dirs) {
    fs.mkdirSync(path.join(repo, dir), { recursive: true })
    fs.writeFileSync(path.join(repo, dir, 'package.json'), JSON.stringify({ name: dir, dependencies: { '@nextsparkjs/mobile': FROM } }))
  }
  // pnpm lists the workspace's packages in the lockfile; a directory the yaml does not name is not one
  const lock = fs.readFileSync(path.join(repo, 'pnpm-lock.yaml'), 'utf8')
  fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), lock.slice(0, lock.indexOf('importers:')) + importersBlock(['.', 'web', ...dirs.filter((dir) => !unlisted.includes(dir)).map((dir) => (dir.includes(' ') ? `'${dir}'` : dir))]))
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'Workspace')
  return web
}

test('only the packages: list of the workspace yaml names directories; onlyBuiltDependencies and the like do not', (t) => {
  const web = webMobileWith(t, [
    'allowBuilds:',
    "  esbuild: true",
    'onlyBuiltDependencies:',
    "  - 'esbuild'",
    'packages:',
    "  - 'web'",
    "  - 'mobile'",
    'minimumReleaseAgeExclude:',
    "  - '@nextsparkjs/*'",
    "  - esbuild",
    '',
  ].join('\n'), ['mobile', 'esbuild'], ['esbuild'])

  const result = runUpdateCore(web, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /\.\.\/mobile\/package\.json: @nextsparkjs\/mobile 0\.1\.0-beta\.188/)
  assert.doesNotMatch(result.stdout, /esbuild\/package\.json/)
})

test('a trailing comment, a quoted name with a space, the inline form and unindented items of packages: are read', (t) => {
  const web = webMobileWith(t, 'packages:\n  - web\n  - mobile   # the app\n  - "my app"\n', ['mobile', 'my app'])
  const inline = webMobileWith(t, "packages: ['web', 'mobile']  # all\n", ['mobile'])

  const result = runUpdateCore(web, ['--version', TO])
  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /\.\.\/mobile\/package\.json: @nextsparkjs\/mobile/)
  assert.match(result.stdout, /\.\.\/my app\/package\.json: @nextsparkjs\/mobile/)

  const second = runUpdateCore(inline, ['--version', TO])
  assert.equal(second.status, 0, second.output)
  assert.match(second.stdout, /\.\.\/mobile\/package\.json: @nextsparkjs\/mobile/)

  // YAML allows the items at the same column as their key
  const flush = webMobileWith(t, 'packages:\n- web\n- mobile\n', ['mobile'])
  const third = runUpdateCore(flush, ['--version', TO])
  assert.equal(third.status, 0, third.output)
  assert.match(third.stdout, /\.\.\/mobile\/package\.json: @nextsparkjs\/mobile/)
})

test('when web/ is already on the target it still lists the pins left in mobile/', (t) => {
  const web = webMobileWith(t, "packages:\n  - 'web'\n  - 'mobile'\n", ['mobile'])
  assert.equal(runUpdateCore(web, ['--version', TO]).status, 0)
  git(path.dirname(web), 'add', '-A')
  git(path.dirname(web), 'commit', '-q', '-m', 'Updated web')

  const again = runUpdateCore(web, ['--version', TO])

  assert.equal(again.status, 0, again.output)
  assert.match(again.stdout, /Already on 0\.1\.0-beta\.189/)
  assert.match(again.stdout, /Not moved:[^\n]*\n {4}\.\.\/mobile\/package\.json: @nextsparkjs\/mobile 0\.1\.0-beta\.188/)
})

test('a project outside a workspace with @nextsparkjs pins at the old version lists nothing', (t) => {
  const root = createProject(t)

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.doesNotMatch(result.output, /Not moved/)
})

test('it lists nothing when no other package of the workspace pins a @nextsparkjs package off the target', (t) => {
  const web = createProject(t, { webMobile: true })

  const result = runUpdateCore(web, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.doesNotMatch(result.output, /Not moved/)
})

test('a core.version.json that can\'t be written fails through the same report and rollback', (t) => {
  const root = createProject(t, { files: { 'core.version.json/keep': '' } })
  const before = stateOf(root)

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 1, result.output)
  assert.match(result.stderr, /Update to 0\.1\.0-beta\.189 did not finish/)
  assert.match(result.stderr, /Failed during: write core\.version\.json \(EISDIR/)
  assert.match(result.stderr, /Done before that:[\s\S]*app\/ generated and registries rebuilt/)
  assert.doesNotMatch(result.output, /Update Complete|Update failed:/)
  assertRollbackRestores(root, result.stderr, before)
})

test('with --branch, the rollback also returns to the branch the update started on and deletes the update branch', (t) => {
  const root = createProject(t)
  const branch = git(root, 'symbolic-ref', '--short', 'HEAD')
  const before = stateOf(root)

  const result = runUpdateCore(root, ['--version', TO, '--branch'], { syncExit: 1 })

  assert.equal(result.status, 1, result.output)
  assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD'), 'update/0-1-0-beta-189')
  assert.match(result.stderr, /Done before that:\n {4}- created and switched to branch update\/0-1-0-beta-189\n/)
  assert.match(rollbackIn(result.stderr), new RegExp(`git checkout ${branch} && git update-ref -d refs/heads/update/0-1-0-beta-189 && rm -rf node_modules && pnpm install --frozen-lockfile$`))
  assertRollbackRestores(root, result.stderr, before)
  assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD'), branch)
})

/** A directory with a `git` that runs `script` for `git checkout -b` and the real git for everything else. */
function gitWithCheckout(t: { after: (fn: () => void) => void }, script: string) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'update-core-git-'))
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }))
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nREAL_GIT='${real}'\nif [ "$1" = checkout ] && [ "$2" = -b ]; then\n${script}\nfi\nexec "$REAL_GIT" "$@"\n`, { mode: 0o755 })
  return bin
}

const PARTIAL_CHECKOUTS = [
  { name: 'creates and switches to the branch, then fails', script: '  "$REAL_GIT" "$@" >/dev/null 2>&1 || exit $?\n  echo "error: could not write the index" >&2\n  exit 42' },
  { name: 'fails without creating the branch', script: '  echo "fatal: cannot lock ref" >&2\n  exit 128' },
]

for (const checkout of PARTIAL_CHECKOUTS) {
  test(`with --branch, a git checkout -b that ${checkout.name} ends in the report and a rollback that restores the project`, (t) => {
    const root = createProject(t)
    const before = stateOf(root)
    const bin = gitWithCheckout(t, checkout.script)
    const pnpm = fakePnpm()
    t.after(() => pnpm.remove())

    const result = spawnSync(process.execPath, [UPDATE_CORE, '--version', TO, '--branch'], { cwd: root, encoding: 'utf8', timeout: 60_000, env: { ...pnpm.env, PATH: `${bin}${path.delimiter}${pnpm.env.PATH}` } })
    const output = `${result.stdout}${result.stderr}`

    assert.equal(result.status, 1, output)
    assert.match(result.stderr, /Update to 0\.1\.0-beta\.189 did not finish/)
    assert.match(result.stderr, /Failed during: create and switch to branch update\/0-1-0-beta-189 \(git checkout -b exited (?:42|128): /)
    assert.doesNotMatch(output, /Nothing was changed/)
    assert.deepEqual(pnpm.calls().filter((call) => !call.startsWith('view ')), [])
    assertRollbackRestores(root, result.stderr, before)
  })
}

test('a ^ or ~ range that starts at the installed target is set to the exact target, not taken for it', (t) => {
  const root = createProject(t, { pins: { '@nextsparkjs/core': `^${TO}`, '@nextsparkjs/cli': `^${TO}`, '@nextsparkjs/testing': `~${TO}` }, installed: TO })

  const result = runUpdateCore(root, ['--version', TO], {
    published: Object.fromEntries(PACKAGES.map((name) => [name, [FROM, TO, NEWER]])),
    latest: NEWER,
  })

  assert.equal(result.status, 0, result.output)
  assert.doesNotMatch(result.output, /Already on/)
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.deepEqual(PACKAGES.map((name) => manifest.dependencies[name] ?? manifest.devDependencies[name]), PACKAGES.map(() => TO))
  assert.deepEqual(installedVersions(root), PACKAGES.map(() => TO))
  assert.equal(fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8'), lockfileFor(PACKAGES.map((name) => [name, TO])) + importersBlock(['.']))
})

test('the rollback installs what the commit\'s lockfile names, and fails without rewriting it when it doesn\'t match the commit\'s package.json', (t) => {
  // Ranges in package.json, exact specs in the lockfile: pnpm install would rewrite the lockfile
  const root = createProject(t, {
    pins: { '@nextsparkjs/core': `^${FROM}`, '@nextsparkjs/cli': `^${FROM}`, '@nextsparkjs/testing': `~${FROM}` },
    lockedSpecs: Object.fromEntries(PACKAGES.map((name) => [name, FROM])),
  })
  const before = stateOf(root)

  const result = runUpdateCore(root, ['--version', TO], { installExit: 1 })
  assert.equal(result.status, 1, result.output)

  const rollback = runRollback(root, rollbackIn(result.stderr))
  assert.notEqual(rollback.status, 0, rollback.output)
  assert.match(rollback.output, /ERR_PNPM_OUTDATED_LOCKFILE/)
  assertSameRepo(before)
})

/** Adds a repository of its own as the submodule vendor/sub of `root` (a directory of the project's repository), on its branch main, and commits it, with `ignore` and `update` set in .gitmodules when given. */
function addSubmodule(t: { after: (fn: () => void) => void }, root: string, gitmodulesIgnore?: string, gitmodulesUpdate?: string) {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'update-core-submodule-'))
  t.after(() => fs.rmSync(source, { recursive: true, force: true }))
  git(source, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(source, 'value.txt'), 'from the submodule\n')
  git(source, 'add', 'value.txt')
  git(source, 'commit', '-q', '-m', 'Submodule')
  git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', '-b', 'main', source, 'vendor/sub')
  if (gitmodulesIgnore) git(root, 'config', '-f', '.gitmodules', 'submodule.vendor/sub.ignore', gitmodulesIgnore)
  if (gitmodulesUpdate) git(root, 'config', '-f', '.gitmodules', 'submodule.vendor/sub.update', gitmodulesUpdate)
  git(root, 'add', '.gitmodules')
  git(root, 'commit', '-q', '-m', 'Add vendor/sub')
  return path.join(root, 'vendor/sub')
}

test('the rollback also restores what lifecycle scripts wrote inside a submodule', (t) => {
  const root = createProject(t)
  const sub = addSubmodule(t, root)
  const before = stateOf(root)
  const subBefore = stateOf(sub)

  const result = runUpdateCore(root, ['--version', TO], {
    installExit: 1,
    installWrites: { 'vendor/sub/value.txt': 'written by postinstall\n', 'vendor/sub/stray.txt': 'x\n' },
  })

  assert.equal(result.status, 1, result.output)
  assert.match(result.stderr, /git status now[^\n]*\n(?: {4}.+\n)*? {4} [mM] vendor\/sub\n/)
  assertRollbackRestores(root, result.stderr, before)
  assertSameRepo(subBefore)
})

for (const webMobile of [false, true]) {
  test(`${webMobile ? 'in a web-mobile project, ' : ''}a submodule on a branch whose worktree a lifecycle script deleted is back on that branch after the rollback`, (t) => {
    const root = createProject(t, { webMobile })
    // In web-mobile the submodule sits at the top of the repository, above web/ where update-core and its rollback run
    const sub = addSubmodule(t, webMobile ? path.dirname(root) : root)
    const before = stateOf(webMobile ? path.dirname(root) : root)
    const subBefore = stateOf(sub)
    assert.equal(git(sub, 'symbolic-ref', '--short', 'HEAD'), 'main')

    const result = runUpdateCore(root, ['--version', TO], { installExit: 1, installShell: `rm -rf ${JSON.stringify(sub)}` })

    assert.equal(result.status, 1, result.output)
    assert.equal(fs.existsSync(path.join(sub, 'value.txt')), false, 'the lifecycle script did not delete the submodule\'s worktree')
    const rollback = runRollback(root, rollbackIn(result.stderr))
    assert.equal(rollback.status, 0, rollback.output)
    const branch = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: sub, encoding: 'utf8' })
    assert.equal(branch.stdout.trim(), 'main', `the submodule came back detached at ${git(sub, 'rev-parse', 'HEAD')}`)
    assertSameRepo(before)
    assertSameRepo(subBefore)
  })
}

for (const update of [undefined, 'merge']) {
  test(`a submodule whose branch a lifecycle script moved with a commit returns to the commit the project records, and its branch is left where the script put it${update ? `, with update = ${update} in .gitmodules` : ''}`, (t) => {
    const root = createProject(t)
    const sub = addSubmodule(t, root, undefined, update)
    const recorded = git(sub, 'rev-parse', 'HEAD')

    const result = runUpdateCore(root, ['--version', TO], {
      installExit: 1,
      installShell: `cd ${JSON.stringify(sub)} && echo moved > value.txt && git -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -qam 'Made by a script'`,
    })
    assert.equal(result.status, 1, result.output)
    const moved = git(sub, 'rev-parse', 'refs/heads/main')
    assert.notEqual(moved, recorded, 'the lifecycle script did not commit inside the submodule')

    const rollback = runRollback(root, rollbackIn(result.stderr))
    assert.equal(rollback.status, 0, rollback.output)
    assert.equal(git(root, 'status', '--porcelain', '--ignore-submodules=none'), '')
    assert.equal(git(sub, 'rev-parse', 'HEAD'), recorded)
    assert.equal(spawnSync('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: sub, encoding: 'utf8' }).status, 1, 'the submodule was put back on a branch that no longer points at the commit the project records')
    assert.equal(git(sub, 'rev-parse', 'refs/heads/main'), moved)
  })
}

test('the rollback leaves the project\'s HEAD alone when a script deinitialized a submodule that is a checkout of the project\'s own repository', (t) => {
  const root = createProject(t)
  // A branch of the project's own repository checked out as its submodule, on the branch of the same name
  git(root, 'checkout', '-q', '--orphan', 'pages')
  git(root, 'rm', '-q', '-r', '--cached', '.')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'Pages')
  git(root, 'checkout', '-q', '-f', 'main')
  git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', '-b', 'pages', root, 'vendor/sub')
  git(root, 'commit', '-q', '-m', 'Add vendor/sub')
  const sub = path.join(root, 'vendor/sub')
  git(sub, 'checkout', '-q', 'pages')
  assert.equal(git(sub, 'rev-parse', 'HEAD'), git(root, 'rev-parse', 'refs/heads/pages'))
  const head = gitHead(root)

  const result = runUpdateCore(root, ['--version', TO], { installExit: 1, installShell: 'git submodule deinit -q -f vendor/sub' })

  assert.equal(result.status, 1, result.output)
  const rollback = runRollback(root, rollbackIn(result.stderr))
  assert.equal(rollback.status, 0, rollback.output)
  assert.equal(gitHead(root), head)
})

test('stops before changing anything when git can\'t list the branches the submodules are on', (t) => {
  const root = createProject(t)
  addSubmodule(t, root)
  const files = snapshot(root)
  const pnpm = fakePnpm()
  t.after(() => pnpm.remove())
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  fs.writeFileSync(path.join(pnpm.bin, 'git'), `#!/bin/sh\nif [ "$1" = submodule ] && [ "$2" = foreach ] && [ "$3" = --quiet ]; then echo 'fatal: simulated failure' >&2; exit 42; fi\nexec ${realGit} "$@"\n`, { mode: 0o755 })

  const result = spawnSync(process.execPath, [UPDATE_CORE, '--version', TO], { cwd: root, encoding: 'utf8', timeout: 60_000, env: pnpm.env })

  assert.equal(result.status, 1, `${result.stdout}${result.stderr}`)
  assert.match(result.stderr, /Could not list the branches the submodules are on, which the rollback needs to put them back on: git submodule foreach exited 42: fatal: simulated failure\. Nothing was changed\./)
  assert.deepEqual(snapshot(root), files)
  assert.deepEqual(pnpm.calls().filter((call) => call.startsWith('install')), [])
})

test('stops before changing anything when a submodule has changes its .gitmodules entry hides from git status', (t) => {
  const root = createProject(t)
  const sub = addSubmodule(t, root, 'all')
  fs.writeFileSync(path.join(sub, 'value.txt'), 'uncommitted work\n')
  const files = snapshot(root)

  const result = runUpdateCore(root, ['--version', TO])

  assert.notEqual(result.status, 0, result.output)
  assert.match(result.stderr, /Uncommitted changes[\s\S]*Nothing was changed/)
  assert.deepEqual(snapshot(root), files)
  assert.deepEqual(result.calls, [])
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  test(`${signal} during pnpm install stops the install and ends in the report and a rollback that restores the project`, async (t) => {
    const root = createProject(t)
    const before = stateOf(root)
    const pnpm = fakePnpm({ installHangMs: 20_000, installWrites: { 'src/app/page.tsx': 'export default function Page() { return "half synced" }\n' } })
    t.after(() => pnpm.remove())

    const run = startUpdateCore(root, ['--version', TO], pnpm)
    const [installPid, lifecyclePid] = await hangingInstall(t, pnpm, run)

    // Only update-core gets the signal, as from kill or a process manager
    const signalled = Date.now()
    run.child.kill(signal)
    await run.gone
    const elapsed = Date.now() - signalled
    const { status, signal: exitSignal } = await run.exited
    const { stdout, stderr } = run

    // The install exits on the signal, so nothing is left to wait the 5 s for
    assert.ok(elapsed < 2500, `update-core exited ${elapsed} ms after the signal`)
    assert.equal(exitSignal, null, `update-core died of ${exitSignal} without reporting:\n${stdout}${stderr}`)
    assert.equal(status, 128 + os.constants.signals[signal], `${stdout}${stderr}`)
    assert.match(stderr, new RegExp(`Interrupted by ${signal} during: pnpm install\n {2}No process in the process group of pnpm install was left running after the signal\\.\n`))
    assert.match(stderr, /Done before that:\n {4}- package\.json: /)
    assert.match(stderr, /git status now[^\n]*\n(?: {4}.+\n)*? {4} M src\/app\/page\.tsx\n/)
    assert.doesNotMatch(`${stdout}${stderr}`, /Update Complete/)
    assert.equal(pnpm.calls().includes('nextspark prepare'), false)

    assert.equal(running(installPid), false, 'the install was still running after update-core exited')
    assert.equal(running(lifecyclePid), false, 'the install\'s lifecycle script was still running after update-core exited')
    assert.equal(fs.existsSync(`${pnpm.logPath}.finished`), false)
    assert.equal(fs.existsSync(`${pnpm.logPath}.lifecycle-finished`), false)

    assertRollbackRestores(root, stderr, before)
  })
}

test('an install that ignores the signal, and a second signal, are killed 5 s after the first signal, and the report says so', async (t) => {
  const root = createProject(t)
  const before = stateOf(root)
  const pnpm = fakePnpm({ installHangMs: 30_000, installIgnoreSignals: true })
  t.after(() => pnpm.remove())

  const run = startUpdateCore(root, ['--version', TO], pnpm)
  const [installPid, lifecyclePid] = await hangingInstall(t, pnpm, run)

  const signalled = Date.now()
  run.child.kill('SIGTERM')
  await sleep(300)
  run.child.kill('SIGTERM')
  const { status, signal } = await run.exited
  const elapsed = Date.now() - signalled
  const { stdout, stderr } = run

  assert.equal(signal, null, `${stdout}${stderr}`)
  assert.equal(status, 143, `${stdout}${stderr}`)
  assert.ok(elapsed >= 4500 && elapsed < 9000, `the report came ${elapsed} ms after the first signal:\n${stdout}${stderr}`)
  assert.match(stderr, /Interrupted by SIGTERM during: pnpm install\n {2}Processes in the process group of pnpm install were still running 5 s after the signal, and were killed with SIGKILL\.\n/)
  assert.doesNotMatch(stderr, /may still write to the project/)
  assert.equal(running(installPid), false, 'the install was still running after update-core exited')
  assert.equal(running(lifecyclePid), false, 'the install\'s lifecycle script was still running after update-core exited')
  assert.equal(fs.existsSync(`${pnpm.logPath}.lifecycle-finished`), false)

  assertRollbackRestores(root, stderr, before)
})

test('SIGKILL to update-core during pnpm install kills the install as well, so it can\'t write over the rollback run after it', async (t) => {
  const root = createProject(t)
  const before = stateOf(root)
  const hangMs = 6000
  const pnpm = fakePnpm({ installHangMs: hangMs })
  t.after(() => pnpm.remove())

  const run = startUpdateCore(root, ['--version', TO], pnpm)
  const [installPid, lifecyclePid] = await hangingInstall(t, pnpm, run)
  const startedAt = Date.now()

  run.child.kill('SIGKILL')
  assert.equal(await run.gone, 'SIGKILL')
  for (const deadline = Date.now() + 2000; running(installPid) || running(lifecyclePid); await sleep(20)) {
    assert.ok(Date.now() < deadline, `the install (${running(installPid)}) or its lifecycle script (${running(lifecyclePid)}) was still running 2 s after update-core was killed`)
  }

  assertRollbackRestores(root, run.stdout, before, earlyRollbackIn(run.stdout))
  await sleep(Math.max(0, startedAt + hangMs + 1000 - Date.now()))
  assert.equal(fs.existsSync(`${pnpm.logPath}.finished`), false)
  assert.equal(fs.existsSync(`${pnpm.logPath}.lifecycle-finished`), false)
  assertSameRepo(before)
})

test('SIGKILL to update-core while it waits for a lifecycle script that outlived the stopped install still kills that script', async (t) => {
  const root = createProject(t)
  const hangMs = 8000
  const pnpm = fakePnpm({ installHangMs: hangMs, lifecycleIgnoresSignals: true })
  t.after(() => pnpm.remove())

  const run = startUpdateCore(root, ['--version', TO], pnpm)
  const [installPid, lifecyclePid] = await hangingInstall(t, pnpm, run)

  run.child.kill('SIGINT')
  for (const deadline = Date.now() + 2000; running(installPid); await sleep(20)) {
    assert.ok(Date.now() < deadline, 'the install did not exit on SIGINT')
  }
  assert.equal(running(lifecyclePid), true, 'the lifecycle script exited on SIGINT, so this does not test what it means to')
  run.child.kill('SIGKILL')
  assert.equal(await run.gone, 'SIGKILL')
  for (const deadline = Date.now() + 2000; running(lifecyclePid); await sleep(20)) {
    assert.ok(Date.now() < deadline, 'the lifecycle script was still running 2 s after update-core was killed')
  }
  await sleep(hangMs)
  assert.equal(fs.existsSync(`${pnpm.logPath}.lifecycle-finished`), false)
})

/**
 * Preloaded into step-guard.mjs, it holds back the guard's message with the
 * step's pid: it writes the guard's pid and the step's to GUARD_HELD_PID and
 * sends the message GUARD_HOLD_MS later, which widens the time between the
 * guard starting a step and update-core learning its pid.
 */
const GUARD_HOLDS_PID = `import fs from 'node:fs'
import path from 'node:path'
if (process.send && path.basename(process.argv[1] ?? '') === 'step-guard.mjs') {
  const send = process.send.bind(process)
  process.send = (message, ...rest) => {
    if (!message?.pid) return send(message, ...rest)
    fs.writeFileSync(process.env.GUARD_HELD_PID, process.pid + ' ' + message.pid)
    setTimeout(() => send(message, ...rest), Number(process.env.GUARD_HOLD_MS))
    return true
  }
}
`

test('a guard killed after starting a step but before reporting its pid leaves nothing of the step running, and the step\'s command never starts', async (t) => {
  const root = createProject(t)
  const before = stateOf(root)
  const base = fakePnpm({ installHangMs: 20_000 })
  t.after(() => base.remove())
  const preload = path.join(base.bin, 'guard-holds-pid.mjs')
  fs.writeFileSync(preload, GUARD_HOLDS_PID)
  const held = path.join(base.bin, 'held-pid')
  const pnpm = { ...base, env: { ...base.env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`, GUARD_HELD_PID: held, GUARD_HOLD_MS: '5000' } }
  t.after(() => {
    const started = `${pnpm.logPath}.started`
    const pids = fs.existsSync(started) ? fs.readFileSync(started, 'utf8').split(' ').map(Number) : []
    for (const pid of pids) {
      try { process.kill(pid, 'SIGKILL') } catch {}
    }
  })

  const run = startUpdateCore(root, ['--version', TO], pnpm)
  for (const deadline = Date.now() + 30_000; !fs.existsSync(held) || fs.readFileSync(held, 'utf8') === ''; await sleep(20)) {
    assert.ok(Date.now() < deadline, `the guard never started a step:\n${run.stdout}${run.stderr}`)
  }
  const [guardPid, stepPid] = fs.readFileSync(held, 'utf8').split(' ').map(Number)
  t.after(() => {
    try { process.kill(-stepPid, 'SIGKILL') } catch {}
  })
  // Long enough for a step that doesn't wait for update-core to be running its command
  await sleep(300)

  process.kill(guardPid, 'SIGKILL')
  await run.gone
  for (const deadline = Date.now() + 2000; running(stepPid); await sleep(20)) {
    assert.ok(Date.now() < deadline, `step ${stepPid} was still running 2 s after update-core exited, with its guard killed before it reported the pid`)
  }
  const { status } = await run.exited

  assert.equal(status, 1, `${run.stdout}${run.stderr}`)
  assert.match(run.stderr, /Failed before: pnpm install \(its guard process exited \(SIGKILL\)\)\n/)
  assert.deepEqual(pnpm.calls().filter((call) => call.startsWith('install')), [], 'the install ran')
  await sleep(500)
  assert.equal(fs.existsSync(`${pnpm.logPath}.started`), false, 'the install started')
  assertRollbackRestores(root, run.stderr, before)
})

test('update-core exits as soon as the update is complete', async (t) => {
  const root = createProject(t)
  const pnpm = fakePnpm()
  t.after(() => pnpm.remove())

  const run = startUpdateCore(root, ['--version', TO], pnpm)
  let completed = 0
  run.child.stdout.on('data', () => {
    if (!completed && /Update Complete/.test(run.stdout)) completed = Date.now()
  })
  await run.gone
  const elapsed = Date.now() - completed

  assert.ok(completed, `${run.stdout}${run.stderr}`)
  assert.ok(elapsed < 1000, `update-core exited ${elapsed} ms after reporting the update complete`)
})

test('a process an install leaves running in its group is stopped before the update goes on, so it can\'t write later', async (t) => {
  const root = createProject(t)
  const leftoverMs = 3000
  const pnpm = fakePnpm({ installLeavesChildMs: leftoverMs })
  t.after(() => pnpm.remove())

  const run = startUpdateCore(root, ['--version', TO], pnpm)
  const { status } = await run.exited
  const leftover = Number(fs.readFileSync(`${pnpm.logPath}.leftover-running`, 'utf8'))
  t.after(() => {
    try { process.kill(leftover, 'SIGKILL') } catch {}
  })

  assert.equal(status, 0, `${run.stdout}${run.stderr}`)
  assert.match(run.stdout, /Processes pnpm install started were still running after it exited, and were stopped with SIGTERM\./)
  assert.equal(running(leftover), false, 'the process the install left was still running after update-core exited')
  await sleep(leftoverMs + 500)
  assert.equal(fs.existsSync(`${pnpm.logPath}.leftover-finished`), false)
})

test('a project with a packages/core of its own is not taken for the NextSpark monorepo', (t) => {
  const root = createProject(t, { files: { 'packages/core/package.json': `${JSON.stringify({ name: '@acme/core' })}\n` } })

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.doesNotMatch(result.output, /NextSpark monorepo/)
})

test('reports the new core migrations and names db:migrate among the next steps', (t) => {
  const root = createProject(t)

  const result = runUpdateCore(root, ['--version', TO], { newMigrations: ['0042_new_table.sql'] })

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /New core migrations: 1/)
  assert.match(result.stdout, /Migrate: pnpm db:migrate/)
})

test('names the upgrade notes of the versions it moves over, first among the next steps, only the ones the changelog has', (t) => {
  const root = createProject(t)
  const changelog = [
    '# Changelog', '', '## [Unreleased]', '', '### Upgrading from 0.1.0-beta.189', '', '- not for this update', '',
    '## [0.1.0-beta.189] - 2026-01-02', '', '### Upgrading from 0.1.0-beta.188', '', '- do this', '',
    '## [0.1.0-beta.187] - 2026-01-01', '', '### Upgrading from 0.1.0-beta.186', '', '- older than the project', '',
  ].join('\n')

  const result = runUpdateCore(root, ['--version', TO], { changelog })

  assert.equal(result.status, 0, result.output)
  const steps = result.stdout.slice(result.stdout.indexOf('Next steps:')).split('\n').filter((line) => /^ {4}\d\. /.test(line))
  assert.equal(steps[0], `    1. Read the upgrade notes before db:migrate and the build: node_modules/@nextsparkjs/core/CHANGELOG.md, "Upgrading from ${FROM}"`)
  assert.match(steps[1], /Review: git status/)
})

test('names no upgrade notes when the changelog is missing, has none for the versions it moves over, or is not in the format', (t) => {
  for (const changelog of [undefined, '# Changelog\n\n## [0.1.0-beta.189]\n\n- nothing to do\n', 'Upgrading from the old way\n### Upgrading from soon\n']) {
    const result = runUpdateCore(createProject(t), ['--version', TO], { changelog })
    assert.equal(result.status, 0, result.output)
    assert.doesNotMatch(result.stdout, /upgrade notes/)
    assert.match(result.stdout, /1\. Review: git status/)
  }
})

test('a run that finishes an interrupted update names the notes from the version the record names', (t) => {
  const pins = Object.fromEntries(PACKAGES.map((name) => [name, TO]))
  const root = createProject(t, {
    pins,
    installed: TO,
    files: {
      '.nextspark/generation.json': JSON.stringify({ versions: { core: FROM } }),
      'core.version.json': `${JSON.stringify({ version: FROM, previousVersion: '0.1.0-beta.187' }, null, 2)}\n`,
    },
  })
  fs.rmSync(path.join(root, 'node_modules', '.fake-last-install'))

  const result = runUpdateCore(root, ['--version', TO], { changelog: `## [${TO}]\n\n### Upgrading from ${FROM}\n\n- do this\n` })

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /1\. Read the upgrade notes before db:migrate and the build: .*"Upgrading from 0\.1\.0-beta\.188"/)
})

// node_modules already holds the new core when the rerun starts, so it cannot tell which migrations are new
test('a run that finishes an interrupted update names db:migrate among the next steps', (t) => {
  const root = createProject(t)
  const failed = runUpdateCore(root, ['--version', TO], { syncExit: 1, newMigrations: ['0042_new_table.sql'] })
  assert.equal(failed.status, 1, failed.output)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Partial update')

  const rerun = runUpdateCore(root, ['--version', TO])

  assert.equal(rerun.status, 0, rerun.output)
  assert.match(rerun.stdout, /finishing the update/)
  assert.match(rerun.stdout, /Migrate: pnpm db:migrate/)
})

// The release that failed at prepare may be fixed by the next one: what the first run left is still to be done
test('an interrupted update finished on a newer version keeps the version it started from', (t) => {
  const newer = '0.1.0-beta.190'
  const published = Object.fromEntries(PACKAGES.map((name) => [name, [FROM, TO, newer]]))
  const changelog = [`## [${newer}]`, `### Upgrading from ${TO}`, `## [${TO}]`, `### Upgrading from ${FROM}`].join('\n')
  const root = createProject(t)
  const failed = runUpdateCore(root, ['--version', TO], { published, syncExit: 1, newMigrations: ['0042_new_table.sql'] })
  assert.equal(failed.status, 1, failed.output)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Partial update')

  const rerun = runUpdateCore(root, ['--version', newer], { published, changelog })

  assert.equal(rerun.status, 0, rerun.output)
  assert.match(rerun.stdout, /Migrate: pnpm db:migrate/)
  assert.match(rerun.stdout, /"Upgrading from 0\.1\.0-beta\.188", "Upgrading from 0\.1\.0-beta\.189"/)
  const record = JSON.parse(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8'))
  assert.deepEqual([record.version, record.previousVersion], [newer, FROM])
})

test('the next steps put db:migrate before the build, as the guide does', (t) => {
  const result = runUpdateCore(createProject(t), ['--version', TO], { newMigrations: ['0042_new_table.sql'], changelog: `### Upgrading from ${FROM}\n` })
  const steps = result.stdout.slice(result.stdout.indexOf('Next steps:')).split('\n').filter((line) => /^ {4}\d\. /.test(line)).map((line) => line.replace(/^ {4}\d\. /, '').split(':')[0])
  assert.deepEqual(steps.slice(0, 4), ['Read the upgrade notes before db', 'Review', 'Migrate', 'Test'])
})

test('a project that skips versions is told every "Upgrading from" in between, oldest first', () => {
  const changelog = ['## [0.1.0-beta.207]', '### Upgrading from 0.1.0-beta.206', '## [0.1.0-beta.206]', '### Upgrading from 0.1.0-beta.205', '## [0.1.0-beta.205]', '### Upgrading from 0.1.0-beta.204'].join('\n')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-notes-'))
  try {
    fs.mkdirSync(path.join(root, 'node_modules/@nextsparkjs/core'), { recursive: true })
    fs.writeFileSync(path.join(root, 'node_modules/@nextsparkjs/core/CHANGELOG.md'), changelog)
    assert.deepEqual(upgradeNotes(root, '0.1.0-beta.205', '0.1.0-beta.207'), ['0.1.0-beta.205', '0.1.0-beta.206'])
    assert.deepEqual(upgradeNotes(root, '0.1.0-beta.207', '0.1.0-beta.207'), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a project created without an update-core script runs it through the bin core declares', (t) => {
  const manifest = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'package.json'), 'utf8'))
  const binPath = manifest.bin?.['update-core']
  assert.ok(binPath, '@nextsparkjs/core declares no update-core bin')

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'update-core-bin-project-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  // The core package as far as the bin needs it: its manifest, the bin's directory and scripts/utils
  const core = path.join(root, 'core-package')
  const binDir = path.dirname(binPath)
  fs.mkdirSync(path.join(core, binDir), { recursive: true })
  fs.cpSync(path.join(CORE_DIR, binDir), path.join(core, binDir), { recursive: true })
  fs.cpSync(path.join(CORE_DIR, 'scripts/utils'), path.join(core, 'scripts/utils'), { recursive: true })
  fs.writeFileSync(path.join(core, 'package.json'), JSON.stringify({
    name: manifest.name,
    version: manifest.version,
    type: manifest.type,
    bin: manifest.bin,
  }))

  const project = path.join(root, 'project')
  fs.mkdirSync(project)
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({
    name: 'existing-app',
    private: true,
    scripts: { dev: 'nextspark dev', build: 'nextspark build' },
    dependencies: { '@nextsparkjs/core': 'file:../core-package' },
  }, null, 2))

  const install = spawnSync(...pnpmCall(['install', '--offline', '--ignore-scripts'], { cwd: project, encoding: 'utf8', timeout: 120_000 }))
  assert.equal(install.status, 0, `${install.stdout}${install.stderr}`)

  const help = spawnSync(...pnpmCall(['update-core', '--help'], { cwd: project, encoding: 'utf8', timeout: 60_000 }))
  assert.equal(help.status, 0, `${help.stdout}${help.stderr}`)
  assert.match(help.stdout, /NextSpark Core Updater/)

  const current = spawnSync(...pnpmCall(['update-core', '--current'], { cwd: project, encoding: 'utf8', timeout: 60_000 }))
  assert.equal(current.status, 0, `${current.stdout}${current.stderr}`)
  assert.match(current.stdout, new RegExp(`@nextsparkjs/core ${manifest.version.replace(/\./g, '\\.')}`))
})

// #254, #305: the dependencies a project declares below what the new core needs are raised before prepare runs; with --no-dependency-floors they are listed, never written

/** The semver package the installed CLI resolves; the stand-in install links it into the CLI it installs. */
const SEMVER_DIR = path.dirname(createRequire(path.join(CORE_DIR, '../cli/package.json')).resolve('semver/package.json'))
const WITH_SEMVER = `mkdir -p node_modules/@nextsparkjs/cli/node_modules && ln -sfn '${SEMVER_DIR}' node_modules/@nextsparkjs/cli/node_modules/semver`
const CORE_NEEDS = { dependencies: { 'better-auth': '~1.7.7', zod: '^4.5.4', next: '15.5.24' }, peerDependencies: { react: '>=18' } }
const BEHIND = { 'better-auth': '~1.6.33', zod: '^4.1.5' }
const ALIGNED = { 'better-auth': '~1.7.7', zod: '^4.5.4' }

test('--no-dependency-floors lists the dependencies left below what the new core needs, with one pnpm add, and writes none of them', (t) => {
  const root = createProject(t, { pins: BEHIND })
  const before = fs.readFileSync(path.join(root, 'package.json'), 'utf8')

  const result = runUpdateCore(root, ['--version', TO, '--no-dependency-floors'], { coreManifest: CORE_NEEDS, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /Not moved: these dependencies in package.json are below what @nextsparkjs\/core 0\.1\.0-beta\.189 needs/)
  assert.match(result.stdout, /^ {4}better-auth ~1\.6\.33 \(core needs ~1\.7\.7\)$/m)
  assert.match(result.stdout, /^ {4}zod \^4\.1\.5 \(core needs \^4\.5\.4\)$/m)
  assert.equal(result.stdout.match(/^ {4}pnpm add .*$/gm)?.length, 1, result.stdout)
  assert.match(result.stdout, /^ {4}pnpm add 'better-auth@~1\.7\.7' 'zod@\^4\.5\.4'$/m)
  // Only the @nextsparkjs pins moved
  const after = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.deepEqual({ ...after.dependencies, ...after.devDependencies }, { ...JSON.parse(before).dependencies, ...JSON.parse(before).devDependencies, '@nextsparkjs/core': TO, '@nextsparkjs/cli': TO, '@nextsparkjs/testing': TO })
})

test('raises the dependencies below what the new core needs, then installs again before prepare', (t) => {
  const root = createProject(t, { pins: BEHIND })

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_NEEDS, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /Raising the dependencies below what @nextsparkjs\/core 0\.1\.0-beta\.189 needs:\n {5}better-auth ~1\.6\.33 -> ~1\.7\.7\n {5}zod \^4\.1\.5 -> \^4\.5\.4\n/)
  assert.doesNotMatch(result.stdout, /Not moved/)
  const after = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.deepEqual({ ...after.dependencies, ...after.devDependencies }, { ...ALIGNED, ...Object.fromEntries(Object.entries({ ...after.dependencies, ...after.devDependencies }).filter(([name]) => !(name in ALIGNED))) })
  const installs = result.calls.filter((call) => call === 'install')
  assert.equal(installs.length, 2, result.calls.join('\n'))
  assert.ok(result.calls.lastIndexOf('install') < result.calls.indexOf('nextspark prepare'), result.calls.join('\n'))
})

test('raises only core\'s peer dependencies and better-auth and zod; every other dependency below core is listed, not written', (t) => {
  const pins = { ...BEHIND, '@better-fetch/fetch': '1.3.1', next: '~16.3.0', react: '19.1.0', stripe: '^17.0.0', 'lucide-react': '^0.400.0', sonner: '^1.7.0', 'tailwind-merge': '^2.5.0' }
  const root = createProject(t, { pins })
  const coreManifest = {
    dependencies: { ...CORE_NEEDS.dependencies, stripe: '^18.5.0', 'lucide-react': '^0.539.0', sonner: '^2.0.0', 'tailwind-merge': '^3.0.0' },
    peerDependencies: { next: '~16.4.5', react: '^19.2.0' },
  }
  delete (coreManifest.dependencies as Record<string, string>).next

  const result = runUpdateCore(root, ['--version', TO], { coreManifest, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  const after = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const declared = { ...after.dependencies, ...after.devDependencies }
  assert.deepEqual(
    ['next', 'react', 'better-auth', 'zod'].map((name) => declared[name]),
    ['~16.4.5', '^19.2.0', '~1.7.7', '^4.5.4'],
  )
  assert.deepEqual(
    ['stripe', 'lucide-react', 'sonner', 'tailwind-merge'].map((name) => declared[name]),
    ['^17.0.0', '^0.400.0', '^1.7.0', '^2.5.0'],
  )
  assert.match(result.stdout, /Not moved: these dependencies[^\n]*\n {4}lucide-react \^0\.400\.0 \(core needs \^0\.539\.0\)\n {4}sonner \^1\.7\.0 \(core needs \^2\.0\.0\)\n {4}stripe \^17\.0\.0 \(core needs \^18\.5\.0\)\n {4}tailwind-merge \^2\.5\.0 \(core needs \^3\.0\.0\)\n/)
  // core declares it in no dependency field, so it is neither raised nor listed
  assert.equal(declared['@better-fetch/fetch'], '1.3.1')
  assert.doesNotMatch(result.stdout, /^ {4}(next|react|zod|better-auth|@better-fetch\/fetch) /m)
})

test('prints nothing about dependencies when the project is aligned with the new core', (t) => {
  const root = createProject(t, { pins: ALIGNED })

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_NEEDS, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.doesNotMatch(result.stdout, /below what|pnpm add|Could not compare/)
})

// #374: the floors are raised in the packages of the project's workspace too, before the install, so the lockfile keeps one copy

const CORE_WITH_NEXT_PEER = { dependencies: { 'better-auth': '~1.7.7', zod: '^4.5.4' }, peerDependencies: { next: '~16.4.5', react: '>=18', nodemailer: '^7.0.0' } }
const PLUGIN_FILE = 'plugins/foo/package.json'
const PLUGIN = {
  name: 'acme-foo',
  dependencies: { zod: '4.3.6', 'better-auth': 'workspace:^' },
  peerDependencies: { '@nextsparkjs/core': '*', next: '~16.3.8', react: '>=16', nodemailer: '^6.0.0' },
}
// Four-space indent and no final newline: the format the file had is the one it keeps
const PLUGIN_TEXT = JSON.stringify(PLUGIN, null, 4)
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const MEMBERS: Record<string, string> = {
  [PLUGIN_FILE]: PLUGIN_TEXT,
  // above the floors, with core as a peer: stays
  'plugins/bar/package.json': json({ name: 'acme-bar', peerDependencies: { '@nextsparkjs/core': '*', next: '^16.5.0', zod: '^4.7.0' } }),
  // reached from the project through workspace:*
  'libs/shared/package.json': json({ name: 'acme-shared', dependencies: { zod: '4.3.6' } }),
  // another app of the monorepo: not the project's
  'apps/other/package.json': json({ name: 'acme-other', dependencies: { next: '15.5.0', react: '19.1.0' } }),
  // depends on @nextsparkjs/mobile, not on core
  'mobile/package.json': json({ name: 'acme-mobile', dependencies: { '@nextsparkjs/mobile': FROM, react: '19.1.0', expo: '~54.0.0' } }),
  // not a package of the workspace (pnpm excluded it): it is not in the lockfile
  'plugins/fixtures/package.json': json({ name: 'acme-fixture', peerDependencies: { '@nextsparkjs/core': '*', next: '~16.3.8' } }),
}

function workspaceWithMembers(t: Parameters<typeof createProject>[0]) {
  return createProject(t, {
    pins: { ...ALIGNED, next: '~16.4.5', 'acme-shared': 'workspace:*' },
    files: MEMBERS,
    importers: ['plugins/foo', 'plugins/bar', 'libs/shared', 'apps/other', 'mobile'],
  })
}

const read = (root: string, file: string) => fs.readFileSync(path.join(root, file), 'utf8')

test('raises next and zod in the packages of the project\'s workspace, keeping their format, before the install, and writes no other package', (t) => {
  const root = workspaceWithMembers(t)

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER, snapshot: PLUGIN_FILE })

  assert.equal(result.status, 0, result.output)
  const raised = { ...PLUGIN, dependencies: { ...PLUGIN.dependencies, zod: '^4.5.4' }, peerDependencies: { ...PLUGIN.peerDependencies, next: '~16.4.5' } }
  // zod in dependencies is raised, next as a peer moves to core's range; a broad peer, an optional peer of core and a workspace: spec stay
  assert.equal(read(root, PLUGIN_FILE), JSON.stringify(raised, null, 4))
  assert.equal(read(root, 'libs/shared/package.json'), json({ name: 'acme-shared', dependencies: { zod: '^4.5.4' } }))
  for (const file of ['plugins/bar/package.json', 'apps/other/package.json', 'mobile/package.json', 'plugins/fixtures/package.json']) assert.equal(read(root, file), MEMBERS[file], file)
  assert.match(result.stdout, /Raising the dependencies below[^\n]*\n(?:.*\n)*? {3}plugins\/foo\/package\.json:\n {5}next ~16\.3\.8 -> ~16\.4\.5 \(peerDependencies\)\n {5}zod 4\.3\.6 -> \^4\.5\.4 \(dependencies\)\n/)
  // The second install sees the new ranges; the first one, the old ones
  assert.deepEqual(result.snapshots, [PLUGIN_TEXT, JSON.stringify(raised, null, 4)])
  assert.ok(result.calls.lastIndexOf('install') < result.calls.indexOf('nextspark prepare'), result.calls.join('\n'))
  // the workspace: spec is listed with its explanation; the app that is not the project's is listed, without react
  assert.match(result.stdout, /not a semver range[^\n]*\n {4}plugins\/foo\/package\.json: better-auth workspace:\^ in dependencies\n/)
  assert.match(result.stdout, /never writes[^\n]*\n {4}apps\/other\/package\.json: next 15\.5\.0 in dependencies \(core needs ~16\.4\.5\)\n {2}Move them[^\n]*\n {4}pnpm add --filter acme-other 'next@~16\.4\.5'\n/)
  assert.doesNotMatch(result.stdout, /nodemailer|react 19|mobile\/package\.json: react/)
})

test('follows workspace: and link: along the whole chain from the project to a package that does not declare core', (t) => {
  const root = createProject(t, {
    pins: { ...ALIGNED, next: '~16.4.5', 'acme-a': 'workspace:*' },
    files: {
      'libs/a/package.json': json({ name: 'acme-a', dependencies: { 'acme-b': 'link:../b' } }),
      'libs/b/package.json': json({ name: 'acme-b', dependencies: { zod: '4.3.6' } }),
      'libs/c/package.json': json({ name: 'acme-c', dependencies: { zod: '4.3.6' } }),
    },
    importers: ['libs/a', 'libs/b', 'libs/c'],
  })

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  // root -> libs/a (workspace:*) -> libs/b (link:../b); libs/c is reached by nothing
  assert.equal(read(root, 'libs/b/package.json'), json({ name: 'acme-b', dependencies: { zod: '^4.5.4' } }))
  assert.equal(read(root, 'libs/c/package.json'), json({ name: 'acme-c', dependencies: { zod: '4.3.6' } }))
})

test('--no-dependency-floors writes no workspace manifest and lists the pnpm add per package', (t) => {
  const root = workspaceWithMembers(t)

  const result = runUpdateCore(root, ['--version', TO, '--no-dependency-floors'], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  for (const [file, text] of Object.entries(MEMBERS)) assert.equal(read(root, file), text, file)
  assert.match(result.stdout, /^ {4}plugins\/foo\/package\.json: zod 4\.3\.6 in dependencies \(core needs \^4\.5\.4\)$/m)
  assert.match(result.stdout, /^ {4}plugins\/foo\/package\.json: next ~16\.3\.8 in peerDependencies \(core needs ~16\.4\.5\)$/m)
  assert.match(result.stdout, /^ {4}pnpm add --filter acme-foo 'zod@\^4\.5\.4'$/m)
  assert.match(result.stdout, /^ {4}pnpm add --filter acme-foo --save-peer 'next@~16\.4\.5'$/m)
  assert.match(result.stdout, /^ {4}pnpm add --filter acme-shared 'zod@\^4\.5\.4'$/m)
  assert.match(result.stdout, /^ {4}pnpm add --filter acme-other 'next@~16\.4\.5'$/m)
  assert.doesNotMatch(result.stdout, /acme-bar|acme-fixture|acme-mobile|react/)
  assert.equal(result.calls.filter((call) => call === 'install').length, 1)
})

test('a package without a name is listed with the --filter path from where the command runs', (t) => {
  const root = createProject(t, {
    pins: { ...ALIGNED, next: '~16.4.5' },
    files: { 'libs/anon/package.json': json({ peerDependencies: { '@nextsparkjs/core': '*', next: '~16.3.8' } }) },
    importers: ['libs/anon'],
  })

  const result = runUpdateCore(root, ['--version', TO, '--no-dependency-floors'], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /^ {4}pnpm add --filter \.\/libs\/anon --save-peer 'next@~16\.4\.5'$/m)
})

test('a package of the workspace outside the git repository is listed, not written', (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'update-core-outside-'))
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }))
  const file = path.join(outside, 'package.json')
  const text = json({ name: 'acme-outside', peerDependencies: { '@nextsparkjs/core': '*', next: '~16.3.8' } })
  fs.writeFileSync(file, text)
  const root = createProject(t, { pins: { ...ALIGNED, next: '~16.4.5' } })
  const id = path.relative(root, outside)
  const lock = path.join(root, 'pnpm-lock.yaml')
  fs.writeFileSync(lock, `${fs.readFileSync(lock, 'utf8')}\n  ${id}:\n    dependencies: {}\n`)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Outside member')

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.match(result.stdout, /pnpm add --filter acme-outside --save-peer 'next@~16\.4\.5'/)
})

test('a package of the project that is aligned, with a peer range above the floor or broad, is not touched and not listed', (t) => {
  const root = createProject(t, {
    pins: { ...ALIGNED, next: '~16.4.5' },
    files: { [PLUGIN_FILE]: json({ name: 'acme-foo', dependencies: { zod: '^4.6.0' }, peerDependencies: { '@nextsparkjs/core': '*', next: '>=16', zod: '^4.7.0', 'react-dom': '*' } }) },
    importers: ['plugins/foo'],
  })
  const before = read(root, PLUGIN_FILE)

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.equal(read(root, PLUGIN_FILE), before)
  assert.doesNotMatch(result.stdout, /plugins\/foo|below what/)
  assert.equal(result.calls.filter((call) => call === 'install').length, 1)
})


const FIRST_PARTY_PLUGIN = '@nextsparkjs/plugin-social'
const ADD_PLUGIN = `pnpm exec nextspark add:plugin ${FIRST_PARTY_PLUGIN} -v ${TO} --force`

/** The files of the first-party plugin as published at `version`: TO adds a dependency and a migration and drops a file. */
function pluginFiles(version: string): Record<string, string> {
  return {
    'package.json': `${JSON.stringify({ name: FIRST_PARTY_PLUGIN, version, dependencies: version === TO ? { 'social-sdk': '^2.0.0' } : {} }, null, 2)}\n`,
    'plugin.config.ts': `export const socialPlugin = { version: '${version}' }\n`,
    'migrations/001_social.sql': 'create table social_accounts ();\n',
    ...(version === TO ? { 'migrations/002_social.sql': 'create table social_posts ();\n' } : { 'lib/legacy.ts': 'export {}\n' }),
  }
}

/** `files` as they sit in the project's copy of the plugin. */
function pluginCopy(files: Record<string, string>) {
  return Object.fromEntries(Object.entries(files).map(([file, content]) => [`plugins/social/${file}`, content]))
}

const FIRST_PARTY_STATE: FakeState = {
  published: Object.fromEntries([...PACKAGES, FIRST_PARTY_PLUGIN].map((name) => [name, [FROM, TO]])),
  packs: { [`${FIRST_PARTY_PLUGIN}@${FROM}`]: pluginFiles(FROM), [`${FIRST_PARTY_PLUGIN}@${TO}`]: pluginFiles(TO) },
}

/** Every file of the project's copy of the plugin, with its content. */
function copyFiles(root: string) {
  return Object.fromEntries([...snapshot(path.join(root, 'plugins/social'))].map(([file, content]) => [file.split(path.sep).join('/'), Buffer.from(content, 'base64').toString('utf8')]))
}

/** How many times `text` holds `part`. */
const occurrences = (text: string, part: string) => text.split(part).length - 1

test('a first-party plugin copy older than the target is replaced with the target version before the install, and its dependencies set in package.json (#473)', (t) => {
  const root = createProject(t, { files: pluginCopy(pluginFiles(FROM)) })

  const result = runUpdateCore(root, ['--version', TO], FIRST_PARTY_STATE)

  assert.equal(result.status, 0, result.output)
  assert.deepEqual(copyFiles(root), pluginFiles(TO))
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies['social-sdk'], '^2.0.0')
  assert.match(result.stdout, /plugins\/social: @nextsparkjs\/plugin-social 0\.1\.0-beta\.188 -> 0\.1\.0-beta\.189/)
  assert.match(result.stdout, /New migrations in plugins\/social: 1[\s\S]*Migrate: pnpm db:migrate/)
  assert.doesNotMatch(result.output, /Not replaced/)
  const calls = result.calls
  assert.ok(calls.findIndex((call) => call.startsWith(`npm pack ${FIRST_PARTY_PLUGIN}@${TO} --pack-destination `)) < calls.indexOf('install'), calls.join('\n'))
  assert.ok(calls.includes('nextspark prepare'), calls.join('\n'))
})

// npm reads the .npmrc of the directory it runs in: a registry mirror configured in the project has to apply (#473)
test('npm pack runs in the project, so the project\'s .npmrc applies, and writes the tarball into a directory of its own (#473)', (t) => {
  const root = createProject(t, { files: { ...pluginCopy(pluginFiles(FROM)), '.npmrc': 'registry=https://mirror.example/\n' } })

  const result = runUpdateCore(root, ['--version', TO], FIRST_PARTY_STATE)

  assert.equal(result.status, 0, result.output)
  assert.deepEqual(result.npmDirs, [fs.realpathSync(root), fs.realpathSync(root)])
  for (const call of result.calls.filter((item) => item.startsWith('npm '))) {
    const destination = call.split(' --pack-destination ')[1]
    assert.ok(path.isAbsolute(destination) && !fs.realpathSync(path.dirname(destination)).startsWith(fs.realpathSync(root)), call)
  }
})

test('a plugin copy with changes is left as it is and reported with the add:plugin command, the update of core goes on, and a rerun answers Already on (#473)', (t) => {
  const edited: Record<string, string> = { ...pluginFiles(FROM), 'plugin.config.ts': 'export const socialPlugin = { mine: true }\n', 'lib/mine.ts': 'export const mine = 1\n' }
  delete edited['lib/legacy.ts']
  const root = createProject(t, { files: pluginCopy(edited) })

  const result = runUpdateCore(root, ['--version', TO], FIRST_PARTY_STATE)

  assert.equal(result.status, 0, result.output)
  assert.deepEqual(copyFiles(root), edited)
  assert.deepEqual(installedVersions(root), PACKAGES.map(() => TO))
  assert.ok(result.calls.includes('nextspark prepare'), result.calls.join('\n'))
  assert.match(result.stdout, /plugins\/social \(@nextsparkjs\/plugin-social 0\.1\.0-beta\.188\): it differs from @nextsparkjs\/plugin-social 0\.1\.0-beta\.188 as published\n {6}removed {2}lib\/legacy\.ts\n {6}added {4}lib\/mine\.ts\n {6}changed {2}plugin\.config\.ts\n/)
  // Once while checking and again in the final report
  assert.equal(occurrences(result.stdout, ADD_PLUGIN), 2, result.stdout)
  assert.match(result.stdout, /Update Complete[\s\S]*Not replaced[\s\S]*Next steps/)

  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Update with an edited plugin copy')
  const rerun = runUpdateCore(root, ['--version', TO], FIRST_PARTY_STATE)
  assert.equal(rerun.status, 0, rerun.output)
  assert.match(rerun.stdout, /Already on 0\.1\.0-beta\.189/)
  assert.ok(rerun.stdout.indexOf(ADD_PLUGIN, rerun.stdout.indexOf('Already on')) > 0, rerun.stdout)
  assert.ok(!rerun.calls.includes('install') && !rerun.calls.includes('nextspark prepare'), rerun.calls.join('\n'))
  assert.deepEqual(copyFiles(root), edited)
})

test('a plugin copy update-core cannot download, whose version is no longer published, or whose plugin is not published at the target, is reported with the add:plugin command and the update goes on, without npm\'s output (#473)', (t) => {
  const cases: Array<[string, FakeState, RegExp]> = [
    ['not at the target', { ...FIRST_PARTY_STATE, published: { ...FIRST_PARTY_STATE.published, [FIRST_PARTY_PLUGIN]: [FROM] } }, /plugins\/social \(@nextsparkjs\/plugin-social 0\.1\.0-beta\.188\): @nextsparkjs\/plugin-social is not published at 0\.1\.0-beta\.189/],
    ['offline', { ...FIRST_PARTY_STATE, packs: {} }, /could not download it to compare and replace: npm pack @nextsparkjs\/plugin-social@0\.1\.0-beta\.188 exited 1; run it yourself to see npm's output/],
    ['old version gone', { ...FIRST_PARTY_STATE, packs: { [`${FIRST_PARTY_PLUGIN}@${TO}`]: pluginFiles(TO) } }, /could not download it to compare and replace: npm pack @nextsparkjs\/plugin-social@0\.1\.0-beta\.188 exited 1/],
  ]
  for (const [name, state, reason] of cases) {
    const root = createProject(t, { files: pluginCopy(pluginFiles(FROM)) })
    const result = runUpdateCore(root, ['--version', TO], state)
    assert.equal(result.status, 0, `${name}\n${result.output}`)
    assert.match(result.stdout, reason, name)
    assert.equal(occurrences(result.stdout, ADD_PLUGIN), 2, `${name}\n${result.stdout}`)
    assert.doesNotMatch(result.output, /secret/, name)
    assert.deepEqual(copyFiles(root), pluginFiles(FROM), name)
    assert.deepEqual(installedVersions(root), PACKAGES.map(() => TO), name)
  }
})

test('a plugins/<name>/package.json that is not valid JSON is reported, not skipped in silence, and the update goes on (#473)', (t) => {
  const root = createProject(t, { files: { 'plugins/broken/package.json': '{ "name": "@nextsparkjs/plugin-broken", }\n' } })

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /plugins\/broken: plugins\/broken\/package\.json is not valid JSON \(.+\), so update-core can't tell whether it is a first-party plugin copy/)
  assert.match(result.stdout, /pnpm exec nextspark add:plugin @nextsparkjs\/plugin-broken -v 0\.1\.0-beta\.189 --force {3}\(only if plugins\/broken is that plugin\)/)
})

test('symlinks, empty directories and file modes count: a copy matching them is replaced with them, one missing them is reported (#473)', (t) => {
  const tree = (version: string): Record<string, PackEntry> => ({
    ...pluginFiles(version),
    'bin/run.sh': { content: `#!/bin/sh\necho ${version}\n`, mode: 0o755 },
    'docs/latest.md': { link: '../plugin.config.ts' },
    'templates/empty': { dir: true },
  })
  const state: FakeState = { ...FIRST_PARTY_STATE, packs: { [`${FIRST_PARTY_PLUGIN}@${FROM}`]: tree(FROM), [`${FIRST_PARTY_PLUGIN}@${TO}`]: tree(TO) } }
  const copyOf = (root: string, { withEmpty }: { withEmpty: boolean }) => {
    const dir = path.join(root, 'plugins/social')
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'bin/run.sh'), `#!/bin/sh\necho ${FROM}\n`, { mode: 0o755 })
    fs.symlinkSync('../plugin.config.ts', path.join(dir, 'docs/latest.md'))
    if (withEmpty) fs.mkdirSync(path.join(dir, 'templates/empty'), { recursive: true })
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'Plugin copy')
  }

  const same = createProject(t, { files: pluginCopy(pluginFiles(FROM)) })
  copyOf(same, { withEmpty: true })
  const replaced = runUpdateCore(same, ['--version', TO], state)
  assert.equal(replaced.status, 0, replaced.output)
  assert.doesNotMatch(replaced.output, /Not replaced/)
  const dir = path.join(same, 'plugins/social')
  assert.equal(fs.readlinkSync(path.join(dir, 'docs/latest.md')), '../plugin.config.ts')
  assert.equal(fs.statSync(path.join(dir, 'bin/run.sh')).mode & 0o777, 0o755)
  assert.equal(fs.readFileSync(path.join(dir, 'bin/run.sh'), 'utf8'), `#!/bin/sh\necho ${TO}\n`)
  assert.ok(fs.statSync(path.join(dir, 'templates/empty')).isDirectory())

  // git does not keep an empty directory: a checkout of the copy lacks it, and that is a difference
  const missing = createProject(t, { files: pluginCopy(pluginFiles(FROM)) })
  copyOf(missing, { withEmpty: false })
  const reported = runUpdateCore(missing, ['--version', TO], state)
  assert.equal(reported.status, 0, reported.output)
  assert.match(reported.stdout, /removed {2}templates\n {6}removed {2}templates\/empty\n/)
})

test('after a failed prepare is committed, running update-core again runs prepare and records the version before it, not the target (#473)', (t) => {
  const root = createProject(t, { files: { 'core.version.json': `${JSON.stringify({ version: FROM, previousVersion: '0.1.0-beta.187' }, null, 2)}\n` } })
  const failed = runUpdateCore(root, ['--version', TO], { syncExit: 1 })
  assert.equal(failed.status, 1, failed.output)
  assert.match(failed.stderr, /fix what failed, commit, and run update-core --version 0\.1\.0-beta\.189 again: it runs the steps it did not get through/)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Partial update')

  const rerun = runUpdateCore(root, ['--version', TO])

  assert.equal(rerun.status, 0, rerun.output)
  assert.match(rerun.stdout, /already on 0\.1\.0-beta\.189, but an earlier update to 0\.1\.0-beta\.189 stopped at nextspark prepare or after it: finishing the update/)
  assert.ok(rerun.calls.includes('nextspark prepare'), rerun.calls.join('\n'))
  const record = JSON.parse(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8'))
  assert.deepEqual([record.version, record.previousVersion], [TO, FROM])
  assert.match(rerun.stdout, /@nextsparkjs\/core 0\.1\.0-beta\.188 -> 0\.1\.0-beta\.189/)

  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Update finished')
  const third = runUpdateCore(root, ['--version', TO])
  assert.equal(third.status, 0, third.output)
  assert.match(third.stdout, /Already on 0\.1\.0-beta\.189/)
  assert.deepEqual(third.calls.filter((call) => !call.startsWith('view ')), [])

  // A fresh clone has no .nextspark/: the run regenerates and keeps the committed record as it is
  const committed = fs.readFileSync(path.join(root, 'core.version.json'), 'utf8')
  fs.rmSync(path.join(root, '.nextspark'), { recursive: true, force: true })
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'As a clone has it')
  const clone = runUpdateCore(root, ['--version', TO])
  assert.equal(clone.status, 0, clone.output)
  assert.ok(clone.calls.includes('nextspark prepare'), clone.calls.join('\n'))
  assert.equal(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8'), committed)
  assert.match(clone.stdout, /core\.version\.json already records 0\.1\.0-beta\.189; left as it is/)
})

test('src/app generated from an older core, or an older plugin copy, with the packages already on the target, finishes the update (#473)', (t) => {
  const pins = Object.fromEntries(PACKAGES.map((name) => [name, TO]))
  // The fixture's node_modules has no nextspark CLI: without a record of the last install the stand-in install links one
  const project = (options: ProjectOptions) => {
    const root = createProject(t, options)
    fs.rmSync(path.join(root, 'node_modules', '.fake-last-install'))
    return root
  }
  const stale = project({ pins, installed: TO, files: { '.nextspark/generation.json': JSON.stringify({ versions: { core: FROM } }) } })
  const regenerated = runUpdateCore(stale, ['--version', TO])
  assert.equal(regenerated.status, 0, regenerated.output)
  assert.match(regenerated.stdout, /but src\/app\/ was generated from 0\.1\.0-beta\.188: finishing the update/)
  assert.ok(regenerated.calls.includes('nextspark prepare'), regenerated.calls.join('\n'))

  const withPlugin = project({ pins, installed: TO, files: { '.nextspark/generation.json': JSON.stringify({ versions: { core: TO } }), ...pluginCopy(pluginFiles(FROM)) } })
  const refreshed = runUpdateCore(withPlugin, ['--version', TO], FIRST_PARTY_STATE)
  assert.equal(refreshed.status, 0, refreshed.output)
  assert.match(refreshed.stdout, /but plugin copies are older: finishing the update/)
  assert.deepEqual(copyFiles(withPlugin), pluginFiles(TO))
  assert.ok(refreshed.calls.includes('install') && refreshed.calls.includes('nextspark prepare'), refreshed.calls.join('\n'))
})

// The summary's "from" is where this run started, not the previous update the record (core.version.json) remembers (#487)
test('a run that only finishes work on packages already on the target does not report an upgrade from the record\'s previous version (#487)', (t) => {
  const pins = Object.fromEntries(PACKAGES.map((name) => [name, TO]))
  const root = createProject(t, {
    pins,
    installed: TO,
    files: {
      '.nextspark/generation.json': JSON.stringify({ versions: { core: FROM } }),
      'core.version.json': `${JSON.stringify({ version: TO, previousVersion: FROM }, null, 2)}\n`,
    },
  })
  fs.rmSync(path.join(root, 'node_modules', '.fake-last-install'))

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /but src\/app\/ was generated from 0\.1\.0-beta\.188: finishing the update/)
  assert.doesNotMatch(result.stdout, /0\.1\.0-beta\.188 -> 0\.1\.0-beta\.189/)
  assert.match(result.stdout, /@nextsparkjs\/core 0\.1\.0-beta\.189: already installed, no version to update/)
  // the record is left as it was
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8')), { version: TO, previousVersion: FROM })
})

// The run that installed died before it wrote the record: the next one records FROM -> TO and says so, without also
// saying that nothing was updated (#487)
test('a run that records an upgrade an earlier run left unrecorded does not say that no version was updated (#487)', (t) => {
  const pins = Object.fromEntries(PACKAGES.map((name) => [name, TO]))
  const root = createProject(t, {
    pins,
    installed: TO,
    files: {
      '.nextspark/generation.json': JSON.stringify({ versions: { core: FROM } }),
      'core.version.json': `${JSON.stringify({ version: FROM, previousVersion: '0.1.0-beta.187' }, null, 2)}\n`,
    },
  })
  fs.rmSync(path.join(root, 'node_modules', '.fake-last-install'))

  const result = runUpdateCore(root, ['--version', TO])

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /core\.version\.json: 0\.1\.0-beta\.188 -> 0\.1\.0-beta\.189/)
  assert.match(result.stdout, /@nextsparkjs\/core 0\.1\.0-beta\.188 -> 0\.1\.0-beta\.189: this run finished what an earlier run left of the upgrade/)
  assert.doesNotMatch(result.stdout, /no version to update/)
})

// The rollback leaves ignored files: a .nextspark/ generated from the target by a run that was rolled back stays (#473)
test('a generation record that already names the target does not hide an update whose prepare failed: the rerun finishes it (#473)', (t) => {
  const root = createProject(t, { files: { '.gitignore': 'node_modules\n.next\n.nextspark\n' } })
  fs.mkdirSync(path.join(root, '.nextspark'), { recursive: true })
  fs.writeFileSync(path.join(root, '.nextspark/generation.json'), JSON.stringify({ versions: { core: TO } }))
  const failed = runUpdateCore(root, ['--version', TO], { syncExit: 1 })
  assert.equal(failed.status, 1, failed.output)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Partial update')

  const rerun = runUpdateCore(root, ['--version', TO])

  assert.equal(rerun.status, 0, rerun.output)
  assert.match(rerun.stdout, /but an earlier update to 0\.1\.0-beta\.189 stopped at nextspark prepare or after it: finishing the update/)
  assert.ok(rerun.calls.includes('nextspark prepare'), rerun.calls.join('\n'))
  const record = JSON.parse(fs.readFileSync(path.join(root, 'core.version.json'), 'utf8'))
  assert.deepEqual([record.version, record.previousVersion], [TO, FROM])

  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Update finished')
  const third = runUpdateCore(root, ['--version', TO])
  assert.match(third.stdout, /Already on 0\.1\.0-beta\.189/)
})

test('a copy whose symlink points elsewhere, or whose entry changed type, is reported as changed and not replaced (#473)', async (t) => {
  const published = (version: string): Record<string, PackEntry> => ({
    ...pluginFiles(version),
    'docs/latest.md': { link: '../plugin.config.ts' },
    'docs/guide.md': '# Guide\n',
    'templates/empty': { dir: true },
  })
  const state: FakeState = { ...FIRST_PARTY_STATE, packs: { [`${FIRST_PARTY_PLUGIN}@${FROM}`]: published(FROM), [`${FIRST_PARTY_PLUGIN}@${TO}`]: published(TO) } }
  /** A copy as published at FROM but for `change`, committed */
  const copyWith = (change: (dir: string) => void) => {
    const root = createProject(t, { files: pluginCopy(pluginFiles(FROM)) })
    const dir = path.join(root, 'plugins/social')
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
    fs.symlinkSync('../plugin.config.ts', path.join(dir, 'docs/latest.md'))
    fs.writeFileSync(path.join(dir, 'docs/guide.md'), '# Guide\n')
    fs.mkdirSync(path.join(dir, 'templates/empty'), { recursive: true })
    change(dir)
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'Plugin copy')
    return root
  }
  const cases: Array<[string, (dir: string) => void, RegExp]> = [
    ['link target', (dir) => {
      fs.rmSync(path.join(dir, 'docs/latest.md'))
      fs.symlinkSync('../README.md', path.join(dir, 'docs/latest.md'))
    }, /changed {2}docs\/latest\.md\n/],
    ['file to link', (dir) => {
      fs.rmSync(path.join(dir, 'docs/guide.md'))
      fs.symlinkSync('latest.md', path.join(dir, 'docs/guide.md'))
    }, /changed {2}docs\/guide\.md\n/],
    ['directory to file', (dir) => {
      fs.rmSync(path.join(dir, 'templates/empty'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'templates/empty'), '')
    }, /changed {2}templates\/empty\n/],
  ]
  /** Every entry under `dir`, a symlink as its target and a directory as such, without following links */
  const entries = (dir: string, base = dir): string[] => fs.readdirSync(dir).sort().flatMap((file) => {
    const full = path.join(dir, file)
    const stat = fs.lstatSync(full)
    const key = path.relative(base, full)
    if (stat.isSymbolicLink()) return [`${key} -> ${fs.readlinkSync(full)}`]
    if (stat.isDirectory()) return [`${key}/`, ...entries(full, base)]
    return [`${key} ${fs.readFileSync(full, 'base64')}`]
  })
  for (const [name, change, line] of cases) {
    await t.test(name, () => {
      const root = copyWith(change)
      const copy = path.join(root, 'plugins/social')
      const before = entries(copy)
      const result = runUpdateCore(root, ['--version', TO], state)
      assert.equal(result.status, 0, result.output)
      assert.match(result.stdout, /Not replaced/)
      assert.match(result.stdout, line, result.stdout)
      assert.deepEqual(entries(copy), before)
    })
  }
})

// #490: an exact next inside the range core supports (a project created with 0.1.0-beta.204) gets a tilde

test('puts a tilde on an exact next of the project and of a workspace package, installs again, and a second run does nothing', (t) => {
  const root = createProject(t, {
    pins: { ...ALIGNED, next: '16.4.5' },
    files: { 'plugins/foo/package.json': json({ name: 'acme-foo', dependencies: { next: '16.4.7' }, peerDependencies: { '@nextsparkjs/core': '*' } }), 'apps/other/package.json': json({ name: 'acme-other', dependencies: { next: '16.4.5' } }) },
    importers: ['plugins/foo', 'apps/other'],
  })

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.equal(JSON.parse(read(root, 'package.json')).dependencies.next, '~16.4.5')
  assert.match(result.stdout, /Putting a tilde on an exact next:\n {5}next 16\.4\.5 -> ~16\.4\.5\n/)
  // an exact next is not below anything: the header does not say so
  assert.doesNotMatch(result.stdout, /Raising the dependencies below/)
  assert.equal(JSON.parse(read(root, 'plugins/foo/package.json')).dependencies.next, '~16.4.7')
  assert.match(result.stdout, /plugins\/foo\/package\.json:\n {5}next 16\.4\.7 -> ~16\.4\.7 \(dependencies\)/)
  // not the project's: left as it is
  assert.equal(JSON.parse(read(root, 'apps/other/package.json')).dependencies.next, '16.4.5')
  assert.equal(result.calls.filter((call) => call === 'install').length, 2, result.calls.join('\n'))

  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'Updated')
  const again = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })
  assert.equal(again.status, 0, again.output)
  assert.doesNotMatch(again.stdout, /Raising the dependencies/)
})

test('--no-dependency-floors leaves an exact next as it is', (t) => {
  const root = createProject(t, { pins: { ...ALIGNED, next: '16.4.5' } })

  const result = runUpdateCore(root, ['--version', TO, '--no-dependency-floors'], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.equal(JSON.parse(read(root, 'package.json')).dependencies.next, '16.4.5')
})

test('an exact next in a package of the workspace is never reported as below what core needs', (t) => {
  const root = createProject(t, {
    pins: { ...ALIGNED, next: '~16.4.5' },
    files: { 'plugins/foo/package.json': json({ name: 'acme-foo', dependencies: { next: '16.4.7' }, peerDependencies: { '@nextsparkjs/core': '*' } }) },
    importers: ['plugins/foo'],
  })

  // --no-dependency-floors writes nothing, and says nothing false about it
  const result = runUpdateCore(root, ['--version', TO, '--no-dependency-floors'], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })
  assert.equal(result.status, 0, result.output)
  assert.equal(JSON.parse(read(root, 'plugins/foo/package.json')).dependencies.next, '16.4.7')
  assert.doesNotMatch(result.stdout, /Not moved|core needs ~16\.4\.7/)
})

test('the header names both when a dependency below core is raised and an exact next gets a tilde', (t) => {
  const root = createProject(t, { pins: { ...BEHIND, next: '16.4.5' } })

  const result = runUpdateCore(root, ['--version', TO], { coreManifest: CORE_WITH_NEXT_PEER, installShell: WITH_SEMVER })

  assert.equal(result.status, 0, result.output)
  assert.match(result.stdout, /Raising the dependencies below what @nextsparkjs\/core 0\.1\.0-beta\.189 needs, and putting a tilde on an exact next:\n {5}better-auth ~1\.6\.33 -> ~1\.7\.7\n {5}zod \^4\.1\.5 -> \^4\.5\.4\n {5}next 16\.4\.5 -> ~16\.4\.5\n/)
})
