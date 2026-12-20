/**
 * #443: `--locales` / `--default-locale` of create-nextspark-app. A bad value fails before the install; a good one
 * reaches the wizard. `pnpm` is replaced by a script on PATH that records what `pnpm exec` (the wizard) is given.
 * #710: --teams and --billing replace --preset, and every flag value is checked before the install.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { LOCALES } from '../src/utils/locales.js'
import { TEAM_MODES, BILLING_MODELS, PROJECT_TYPES, THEMES, PLUGINS } from '../src/utils/choices.js'
import { AVAILABLE_LOCALES } from '../../cli/src/wizard/types.js'
import { TEAM_MODES as WIZARD_TEAM_MODES, BILLING_MODELS as WIZARD_BILLING_MODELS, PROJECT_TYPES as WIZARD_PROJECT_TYPES } from '../../cli/src/wizard/defaults.js'
import { PROJECT_TEMPLATE_NAMES, PLUGIN_PACKAGES } from '../../cli/src/wizard/generators/theme-plugins-installer.js'

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..')

const FAKE_PNPM = `#!/bin/sh
case "$1" in
  --version) echo 10.34.6 ;;
  add) echo "$@" >> "$FAKE_LOG.add"; mkdir -p node_modules/@nextsparkjs/core ;;
  exec) echo "$@" > "$FAKE_LOG.exec" ;;
esac
exit 0
`

function run(...args: string[]) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'create-locales-')))
  fs.mkdirSync(path.join(root, 'bin'))
  fs.writeFileSync(path.join(root, 'bin', 'pnpm'), FAKE_PNPM, { mode: 0o755 })
  const tsx = path.join(PACKAGE_ROOT, 'node_modules/.bin/tsx')
  const result = spawnSync(tsx, [path.join(PACKAGE_ROOT, 'src/index.ts'), 'app', '-y', '--no-git', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`, FAKE_LOG: path.join(root, 'log') },
  })
  const read = (name: string) => (fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), 'utf8') : null)
  const out = { status: result.status, output: `${result.stdout}${result.stderr}`, exec: read('log.exec'), installed: read('log.add') !== null, projectCreated: fs.existsSync(path.join(root, 'app')) }
  fs.rmSync(root, { recursive: true, force: true })
  return out
}

test('the locales checked before the install are the wizard\'s', () => {
  assert.deepEqual(LOCALES, Object.keys(AVAILABLE_LOCALES))
})

test('an unknown locale fails with the valid ones, before any install or directory', () => {
  const r = run('--locales', 'en,xx')
  assert.equal(r.status, 1)
  assert.match(r.output, /Unknown locale "xx".*en, es, fr, de, it, pt/)
  assert.equal(r.installed, false)
  assert.equal(r.projectCreated, false)
})

test('an empty list, a default outside the list and a default alone fail the same way', () => {
  for (const args of [['--locales', ','], ['--locales', 'en,es', '--default-locale', 'fr'], ['--default-locale', 'es']]) {
    const r = run(...args)
    assert.equal(r.status, 1, args.join(' '))
    assert.equal(r.installed, false, args.join(' '))
  }
})

test('--locales and --default-locale reach the wizard', () => {
  const r = run('--locales', 'en,es', '--default-locale', 'es')
  assert.equal(r.status, 0, r.output)
  assert.match(r.exec ?? '', /nextspark init .*--locales en,es --default-locale es --yes/)
})

test('no --locales passes nothing to the wizard', () => {
  const r = run()
  assert.equal(r.status, 0, r.output)
  assert.doesNotMatch(r.exec ?? '', /locale/)
})

test('the values checked before the install are the wizard\'s', () => {
  assert.deepEqual(TEAM_MODES, [...WIZARD_TEAM_MODES])
  assert.deepEqual(BILLING_MODELS, [...WIZARD_BILLING_MODELS])
  assert.deepEqual(PROJECT_TYPES, [...WIZARD_PROJECT_TYPES])
  assert.deepEqual(THEMES, [...PROJECT_TEMPLATE_NAMES])
  assert.deepEqual(PLUGINS, Object.keys(PLUGIN_PACKAGES))
})

test('--teams and --billing reach the wizard; without them nothing is passed', () => {
  const r = run('--teams', 'single-user', '--billing', 'paid')
  assert.equal(r.status, 0, r.output)
  assert.match(r.exec ?? '', /nextspark init .*--teams single-user --billing paid --yes/)
  assert.doesNotMatch(run().exec ?? '', /--teams|--billing|--preset/)
})

test('a bad --teams, --billing, --type, --plugins or --theme fails with the valid values, before any install or directory', () => {
  for (const [args, valid] of [
    [['--teams', 'solo'], /for --teams. Valid values: multi-tenant, single-tenant, single-user/],
    [['--billing', 'gold'], /for --billing. Valid values: free, freemium, paid/],
    [['--type', 'mobile'], /for --type. Valid values: web, web-mobile/],
    [['--plugins', 'starter'], /Unknown plugin "starter". Valid options: ai, langchain, social-media-publisher/],
    [['--plugins', 'ai,typo'], /Unknown plugin "typo"/],
    [['--theme', 'none'], /Unknown project template "none". Valid options: starter, blog, crm, productivity/],
  ] as const) {
    const r = run(...args)
    assert.equal(r.status, 1, args.join(' '))
    assert.match(r.output, valid)
    assert.equal(r.installed, false, args.join(' '))
    assert.equal(r.projectCreated, false, args.join(' '))
  }
})

test('--preset is gone, and says what replaced it', () => {
  const r = run('--preset', 'saas')
  assert.equal(r.status, 1)
  assert.match(r.output, /--preset was replaced by --teams .* and --billing/)
  assert.equal(r.installed, false)
})

test('--yes without a project name asks nothing and uses the default name', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'create-noname-')))
  fs.mkdirSync(path.join(root, 'bin'))
  fs.writeFileSync(path.join(root, 'bin', 'pnpm'), FAKE_PNPM, { mode: 0o755 })
  const result = spawnSync(path.join(PACKAGE_ROOT, 'node_modules/.bin/tsx'), [path.join(PACKAGE_ROOT, 'src/index.ts'), '-y', '--no-git'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`, FAKE_LOG: path.join(root, 'log') },
  })
  const created = fs.existsSync(path.join(root, 'my-nextspark-app'))
  fs.rmSync(root, { recursive: true, force: true })
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
  assert.ok(created)
})

test('--help documents --teams and --billing, and no longer --preset', () => {
  const r = spawnSync(path.join(PACKAGE_ROOT, 'node_modules/.bin/tsx'), [path.join(PACKAGE_ROOT, 'src/index.ts'), '--help'], { encoding: 'utf8' })
  const help = r.stdout.replace(/\s+/g, ' ') // commander wraps the lines
  assert.match(help, /--locales <list> Languages of the project, comma-separated \(en, es, fr, de, it, pt\)/)
  assert.match(help, /--default-locale <locale> Default language/)
  assert.match(help, /--teams <mode> Team mode \(multi-tenant, single-tenant, single-user\)/)
  assert.match(help, /--billing <model> Billing model \(free, freemium, paid\).*experimental/)
  assert.doesNotMatch(help, /--preset/)
})
