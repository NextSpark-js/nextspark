/**
 * #648: the output guard escapes a newline or a tab inside one call, so the logo and `skills` print a line per call;
 * the preview lists the files the project has; a slug transliterates; the legacy AI pack is not the default.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Console } from 'node:console'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'

import { buildCli } from './built-cli.js'
import { guardConsole } from '../src/utils/shown-path.js'
import { showBanner } from '../src/wizard/banner.js'
import { generatedFiles, getPreview } from '../src/wizard/preview.js'
import { buildConfig } from '../src/wizard/defaults.js'
import { copyStarterTheme } from '../src/wizard/generators/theme-renamer.js'
import { pruneUnselectedContentFeatures } from '../src/wizard/generators/content-features-generator.js'
import { processI18n } from '../src/wizard/generators/messages-generator.js'
import { noteLegacyPackInstalled, writeAiOnboarding } from '../src/wizard/generators/ai-onboarding.js'
import { toSlug } from '../src/utils/slug.js'
import type { WizardConfig } from '../src/wizard/types.js'

const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../core/templates')

test('the logo prints as lines, not as a quoted string with escaped newlines', () => {
  const written: string[] = []
  const target = new Console({ stdout: new Writable({ write(chunk, _encoding, done) { written.push(String(chunk)); done() } }) })
  guardConsole(target)
  const log = console.log
  console.log = (...args: unknown[]) => target.log(...args)
  try {
    showBanner()
  } finally {
    console.log = log
  }
  const output = written.join('')
  assert.doesNotMatch(output, /\\n|\\t|\\u00/, 'nothing is escaped')
  assert.ok(output.split('\n').filter((line) => line.includes('/_/')).length >= 2, 'the logo is several lines')
  assert.ok(!output.split('\n').some((line) => line.trimStart().startsWith('"')), 'no line is a quoted string')
})

test('skills list and skills get print lines of text, not quoted strings with \\t and \\n', () => {
  const cli = buildCli()
  const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0' } })
  const list = run('skills', 'list')
  assert.doesNotMatch(list, /\\t|\\n|"/)
  assert.match(list, /^nextspark-auth +Implement/m)
  assert.equal(list.split('\n').filter(Boolean).length, 4, 'the heading and the three skills, a line each')
  const guide = run('skills', 'get', 'nextspark-blocks')
  assert.doesNotMatch(guide, /\\n|^"/)
  assert.ok(guide.split('\n').length > 5)
})

test('a name becomes a slug without losing its accented letters', () => {
  assert.equal(toSlug('Mi Tienda Ñandú'), 'mi-tienda-nandu')
  assert.equal(toSlug('Café Çedilla Über'), 'cafe-cedilla-uber')
  assert.equal(toSlug('Straße Ørsted Łódź'), 'strasse-orsted-lodz')
  assert.equal(toSlug('  --My   SaaS App!  '), 'my-saas-app')
  assert.equal(toSlug('日本'), '')
})

/** The files a wizard run leaves of the starter template, from the files themselves: copy, prune, keep the languages. */
async function generated(config: WizardConfig): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-preview-'))
  const previous = process.cwd()
  try {
    process.chdir(dir)
    await copyStarterTheme(config, TEMPLATES)
    await pruneUnselectedContentFeatures(config, 'starter')
    await processI18n(config)
    const files: string[] = []
    const walk = (directory: string) => {
      for (const entry of fs.readdirSync(path.join(dir, directory), { withFileTypes: true })) {
        const relative = directory ? `${directory}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(relative)
        else files.push(relative)
      }
    }
    walk('')
    return files.sort()
  } finally {
    process.chdir(previous)
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('the preview lists the files the wizard generates, and no others', async () => {
  const base = buildConfig({ projectName: 'X', projectSlug: 'x', projectDescription: 'x' })
  for (const [label, overrides] of [
    ['neither content feature, two languages', { supportedLocales: ['en', 'es'], defaultLocale: 'es', contentFeatures: { pages: false, blog: false } }],
    ['pages and blog, one language', { supportedLocales: ['en'], defaultLocale: 'en', contentFeatures: { pages: true, blog: true } }],
    ['blog only, all languages', { supportedLocales: ['en', 'es', 'fr', 'de', 'it', 'pt'], defaultLocale: 'en', contentFeatures: { pages: false, blog: true } }],
  ] as const) {
    const config = { ...base, ...overrides } as WizardConfig
    const listed = generatedFiles(config, 'starter', TEMPLATES)!.map((file) => file.relative).sort()
    assert.deepEqual(listed, await generated(config), label)
  }

  const none = getPreview({ ...base, supportedLocales: ['en'], contentFeatures: { pages: false, blog: false } } as WizardConfig, 'starter', TEMPLATES)!
  const paths = none.entries.map((entry) => entry.path)
  assert.ok(paths.includes('entities/tasks/') && !paths.includes('entities/pages/') && !paths.includes('entities/posts/'))
  assert.ok(!paths.some((entry) => /auth\.config|block\.tsx|0001_initial|theme\.css/.test(entry)), 'the invented files are gone')
  assert.equal(none.totalFiles, none.entries.reduce((n, entry) => n + entry.files, 0))
  assert.equal(getPreview(base, 'starter', path.join(os.tmpdir(), 'no-templates-here')), null)
})

test('the AGENTS.md of a project links the tutorial at the release tag of the CLI, whose version core is pinned to', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-agents-'))
  const saved = process.env.NEXTSPARK_CLI_VERSION
  try {
    process.env.NEXTSPARK_CLI_VERSION = '1.2.3-beta.4'
    writeAiOnboarding(dir)
    const text = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')
    assert.match(text, /nextspark\/v1\.2\.3-beta\.4\/packages\/core\/docs\/02-getting-started\/04-first-project\.md/)
    assert.doesNotMatch(text, /nextspark\/main\//)
  } finally {
    if (saved === undefined) delete process.env.NEXTSPARK_CLI_VERSION
    else process.env.NEXTSPARK_CLI_VERSION = saved
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the AGENTS.md of a project says the legacy pack is not installed, until the wizard installs it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-agents-'))
  try {
    writeAiOnboarding(dir)
    assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /not installed by project creation/)
    noteLegacyPackInstalled(dir)
    const text = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')
    assert.doesNotMatch(text, /not installed by project creation/)
    assert.match(text, /was installed with this project, in `\.claude\/`/)
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'my own file\n')
    noteLegacyPackInstalled(dir)
    assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), 'my own file\n', 'a file of the project is not touched')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the wizard does not ask about the legacy pack: it installs nothing, and the next steps name setup:ai', () => {
  const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/wizard/index.ts'), 'utf8')
  assert.ok(!source.includes('Install the legacy AI-assisted'))
  assert.ok(!source.includes('setupAIWorkflow'))
  assert.match(source, /nextspark setup:ai/)
})
