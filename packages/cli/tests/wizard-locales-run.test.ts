/**
 * #443 / #710 through the wizard itself: `init --yes --locales en,es --teams ... --billing ...` (flags -> wizard options ->
 * runWizard) hands the generator a config with those answers, and a run with flags and --yes asks nothing.
 * The generator, install and registry steps are stubs: nothing is installed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runWizard } from '../src/wizard/index.js'
import { wizardOptionsFrom } from '../src/commands/init.js'
import { selectTheme } from '../src/wizard/generators/theme-plugins-installer.js'
import type { WizardConfig } from '../src/wizard/types.js'

async function run(flags: Parameters<typeof wizardOptionsFrom>[0]): Promise<{ config: WizardConfig; output: string }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-locales-run-'))
  fs.mkdirSync(path.join(root, 'node_modules/@nextsparkjs/core'), { recursive: true })
  const previousCwd = process.cwd()
  const previousLog = console.log
  const lines: string[] = []
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(' ')) }
  let config: WizardConfig | undefined
  process.chdir(root)
  try {
    await runWizard(wizardOptionsFrom({ yes: true, name: 'App', slug: 'app', description: 'd', ...flags }), {
      async generateProject(generated) {
        config = generated
        fs.mkdirSync(path.join(root, 'config'), { recursive: true })
      },
      installProjectDependencies() {},
      buildRegistries() {},
    })
  } finally {
    console.log = previousLog
    process.chdir(previousCwd)
    fs.rmSync(root, { recursive: true, force: true })
  }
  assert.ok(config, 'the generator was not called')
  return { config, output: lines.join('\n') }
}

test('--yes --locales en,es: the generator gets both languages and en as default', async () => {
  const { config } = await run({ theme: 'starter', locales: 'en,es' })
  assert.deepEqual(config.supportedLocales, ['en', 'es'])
  assert.equal(config.defaultLocale, 'en')
})

test('--yes --locales es,fr --default-locale fr: the generator gets that default', async () => {
  const { config } = await run({ theme: 'starter', locales: 'es,fr', defaultLocale: 'fr' })
  assert.deepEqual(config.supportedLocales, ['es', 'fr'])
  assert.equal(config.defaultLocale, 'fr')
})

test('--yes without --locales keeps en only', async () => {
  const { config } = await run({ theme: 'starter' })
  assert.deepEqual(config.supportedLocales, ['en'])
})

test('--teams and --billing reach the generator, with the roles and the billing feature that follow', async () => {
  const single = await run({ theme: 'starter', teams: 'single-user', billing: 'paid' })
  assert.equal(single.config.teamMode, 'single-user')
  assert.deepEqual(single.config.teamRoles, ['owner'])
  assert.equal(single.config.billingModel, 'paid')
  assert.equal(single.config.features.billing, true)
  const tenant = await run({ theme: 'starter', teams: 'single-tenant' })
  assert.equal(tenant.config.teamMode, 'single-tenant')
  assert.deepEqual(tenant.config.teamRoles, ['owner', 'admin', 'member', 'viewer'])
  assert.equal(tenant.config.features.billing, false)
})

test('--yes without flags takes the defaults: multi-tenant, free, en, web, the directory as the name', async () => {
  const { config } = await run({ theme: 'starter', name: undefined, slug: undefined, description: undefined })
  assert.equal(config.teamMode, 'multi-tenant')
  assert.equal(config.billingModel, 'free')
  assert.deepEqual(config.supportedLocales, ['en'])
  assert.equal(config.projectType, 'web')
  assert.match(config.projectName, /^wizard-locales-run-/)
})

test('an invalid --teams, --billing or --type is an error that lists the valid values; --preset says what replaced it', () => {
  assert.throws(() => wizardOptionsFrom({ teams: 'solo' }), /Unknown value "solo" for --teams. Valid values: multi-tenant, single-tenant, single-user/)
  assert.throws(() => wizardOptionsFrom({ billing: 'gold' }), /Unknown value "gold" for --billing. Valid values: free, freemium, paid/)
  assert.throws(() => wizardOptionsFrom({ type: 'mobile' }), /for --type. Valid values: web, web-mobile/)
  assert.throws(() => wizardOptionsFrom({ preset: 'saas' }), /--preset was replaced by --teams .* and --billing/)
  assert.deepEqual(
    [wizardOptionsFrom({ teams: ' Single-User ' }).teams, wizardOptionsFrom({ billing: 'FREE' }).billing],
    ['single-user', 'free'],
  )
})

test('--theme none is no longer a template', () => {
  assert.throws(() => selectTheme('none'), /Unknown project template "none". Valid options: starter, blog, crm, productivity/)
})

test('without --teams the team mode is the template\'s own, with --yes: blog single-user, crm single-tenant, starter and productivity multi-tenant', async () => {
  for (const [theme, mode] of [['blog', 'single-user'], ['crm', 'single-tenant'], ['productivity', 'multi-tenant'], ['starter', 'multi-tenant'], [undefined, 'multi-tenant']] as const) {
    const { config } = await run({ theme, yes: true })
    assert.equal(config.teamMode, mode, String(theme))
  }
  // an answer wins over the template's default
  assert.equal((await run({ theme: 'blog', teams: 'multi-tenant' })).config.teamMode, 'multi-tenant')
})

test('--theme and --plugins are checked with the other flags, before any question', () => {
  assert.throws(() => wizardOptionsFrom({ theme: 'none' }), /Unknown project template "none"/)
  assert.throws(() => wizardOptionsFrom({ plugins: 'starter' }), /Unknown plugin "starter". Valid options: ai, langchain, social-media-publisher/)
  assert.throws(() => wizardOptionsFrom({ plugins: 'ai,typo' }), /Unknown plugin "typo"/)
  assert.deepEqual(wizardOptionsFrom({ theme: 'crm', plugins: 'ai' }).plugins, ['ai'])
})
