/**
 * #646: what the wizard asks is what the project has. The authentication answer decides `auth.methods` of the
 * project's app.config.ts, and the content answer decides whether the starter's pages and posts (with their
 * permissions, migrations and blocks) are generated.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { authMethods } from '../src/wizard/auth-methods.js'
import { buildConfig, defaultRegistrationModeFor } from '../src/wizard/defaults.js'
import { updateAuthConfig, updateEntityPermissions } from '../src/wizard/generators/config-generator.js'
import { pruneUnselectedContentFeatures } from '../src/wizard/generators/content-features-generator.js'
import type { AuthConfig, WizardConfig } from '../src/wizard/types.js'

const STARTER = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../core/templates/projects/starter')

/** A copy of the starter in a temporary directory, as the wizard leaves it before the steps under test. */
async function inProject<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-auth-content-'))
  const previous = process.cwd()
  try {
    fs.cpSync(STARTER, dir, { recursive: true })
    process.chdir(dir)
    return await run(dir)
  } finally {
    process.chdir(previous)
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** What a config file exports, once parsed and run. */
function evaluate(text: string): Record<string, any> {
  const { outputText, diagnostics } = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  })
  assert.deepEqual(diagnostics?.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [], 'the file must parse')
  const exports: Record<string, any> = {}
  new Function('exports', outputText)(exports)
  return exports
}

const auth = (overrides: Partial<AuthConfig>): AuthConfig => ({
  registrationMode: 'open',
  emailOtp: true,
  emailPassword: false,
  googleOAuth: false,
  emailVerification: true,
  ...overrides,
})

async function methodsFor(answer: AuthConfig): Promise<string[] | undefined> {
  return inProject(async dir => {
    await updateAuthConfig({ auth: answer } as WizardConfig)
    return evaluate(fs.readFileSync(path.join(dir, 'config/app.config.ts'), 'utf8')).APP_CONFIG_OVERRIDES.auth.methods
  })
}

test('each authentication answer is the list of methods the project signs in with', async () => {
  assert.equal(await methodsFor(auth({})), undefined, 'the default answer keeps the passwordless default of core')
  assert.equal(await methodsFor(auth({ googleOAuth: true })), undefined, 'a code and Google is the default too')
  assert.deepEqual(await methodsFor(auth({ emailOtp: false, emailPassword: true })), ['email-password'])
  assert.deepEqual(await methodsFor(auth({ emailOtp: false, emailPassword: true, googleOAuth: true })), ['email-password', 'google'])
  assert.deepEqual(await methodsFor(auth({ emailPassword: true })), ['email-otp', 'email-password'])
  assert.deepEqual(await methodsFor(auth({ emailOtp: false, googleOAuth: true, registrationMode: 'domain-restricted', allowedDomains: ['acme.test'] })), ['google'])
})

const INFO = { projectName: 'a', projectSlug: 'a', projectDescription: 'a' }

test('the fixed answers list their sign-in methods: an email code and Google, passwordless (#202)', () => {
  assert.deepEqual(authMethods(buildConfig(INFO).auth), ['email-otp', 'google'])
})

const entitiesOf = (dir: string) => fs.readdirSync(path.join(dir, 'entities')).sort()

async function generate(contentFeatures: { pages: boolean; blog: boolean }) {
  return inProject(async dir => {
    const config = { teamRoles: ['owner', 'admin', 'member', 'viewer'], contentFeatures } as WizardConfig
    await pruneUnselectedContentFeatures(config, 'starter')
    await updateEntityPermissions(config)
    const permissions = evaluate(fs.readFileSync(path.join(dir, 'config/permissions.config.ts'), 'utf8')).PERMISSIONS_CONFIG_OVERRIDES
    return {
      entities: entitiesOf(dir),
      blocks: fs.readdirSync(path.join(dir, 'blocks')).filter(name => name !== '.gitkeep').sort(),
      permissions: Object.keys(permissions.entities).sort(),
      text: fs.readFileSync(path.join(dir, 'config/permissions.config.ts'), 'utf8'),
    }
  })
}

test('neither content feature: no pages, no posts, no blocks, and their permissions are gone', async () => {
  const { entities, blocks, permissions, text } = await generate({ pages: false, blog: false })
  assert.deepEqual(entities, ['tasks'])
  assert.deepEqual(blocks, [])
  assert.deepEqual(permissions, ['patterns', 'tasks'])
  assert.doesNotMatch(text, /PAGES|POSTS/, 'the comments of the removed blocks go with them')
})

test('pages only and blog only each keep their entity, its permissions and the blocks', async () => {
  const pages = await generate({ pages: true, blog: false })
  assert.deepEqual(pages.entities, ['pages', 'tasks'])
  assert.deepEqual(pages.permissions, ['pages', 'patterns', 'tasks'])
  assert.ok(pages.blocks.includes('hero'))
  const blog = await generate({ pages: false, blog: true })
  assert.deepEqual(blog.entities, ['posts', 'tasks'])
  assert.deepEqual(blog.permissions, ['patterns', 'posts', 'tasks'])
  assert.ok(blog.blocks.includes('hero'))
})

test('both content features leave the starter as it is', async () => {
  const both = await generate({ pages: true, blog: true })
  assert.deepEqual(both.entities, ['pages', 'posts', 'tasks'])
  assert.deepEqual(both.permissions, ['pages', 'patterns', 'posts', 'tasks'])
  assert.equal(both.text, fs.readFileSync(path.join(STARTER, 'config/permissions.config.ts'), 'utf8'))
})

test('a template other than the starter is left alone by the pruning', async () => {
  await inProject(async dir => {
    await pruneUnselectedContentFeatures({ contentFeatures: { pages: false, blog: false } } as WizardConfig, 'blog')
    assert.deepEqual(entitiesOf(dir), ['pages', 'posts', 'tasks'])
  })
})

test('a template without an auth block keeps its app config and the wizard says the sign-in answers were not applied', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-auth-blog-'))
  const previous = process.cwd()
  const printed: string[] = []
  const log = console.log
  try {
    fs.mkdirSync(path.join(dir, 'config'))
    const appConfig = path.join(STARTER, '../crm/config/app.config.ts')
    fs.copyFileSync(appConfig, path.join(dir, 'config/app.config.ts'))
    process.chdir(dir)
    console.log = (...args: unknown[]) => { printed.push(args.join(' ')) }
    await updateAuthConfig({ auth: auth({ emailOtp: false, emailPassword: true }) } as WizardConfig)
    console.log = log
    assert.equal(fs.readFileSync(path.join(dir, 'config/app.config.ts'), 'utf8'), fs.readFileSync(appConfig, 'utf8'))
    assert.match(printed.join('\n'), /no `auth` block, so the registration and sign-in answers were not applied/)
  } finally {
    console.log = log
    process.chdir(previous)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the fixed answers choose both content features, so the starter keeps pages and posts (#646)', async () => {
  const both = { pages: true, blog: true }
  assert.deepEqual(buildConfig(INFO).contentFeatures, both)
  const kept = await generate(buildConfig(INFO).contentFeatures)
  assert.deepEqual(kept.entities, ['pages', 'posts', 'tasks'])
  assert.ok(kept.blocks.includes('hero'))
})

test('the blog template ships invitation-only, the wizard shows it, and the default answers leave the file as it is (#721)', async () => {
  assert.equal(defaultRegistrationModeFor('blog'), 'invitation-only')
  for (const theme of [undefined, null, 'starter', 'crm', 'productivity']) assert.equal(defaultRegistrationModeFor(theme), 'open')
  const info = { projectName: 'x', projectSlug: 'x', projectDescription: 'x' }
  const config = buildConfig(info, { theme: 'blog' })
  assert.equal(config.auth.registrationMode, 'invitation-only', 'the summary prints this value')
  assert.equal(buildConfig(info).auth.registrationMode, 'open')
  assert.deepEqual(authMethods(config.auth), ['email-otp', 'google'], 'sign-in is the core default: an email code plus Google')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-auth-blog-'))
  const previous = process.cwd()
  try {
    fs.mkdirSync(path.join(dir, 'config'))
    const appConfig = path.join(STARTER, '../blog/config/app.config.ts')
    fs.copyFileSync(appConfig, path.join(dir, 'config/app.config.ts'))
    process.chdir(dir)
    await updateAuthConfig(config)
    const written = fs.readFileSync(path.join(dir, 'config/app.config.ts'), 'utf8')
    assert.match(written, /registration:\s*\{\s*mode:\s*'invitation-only'/)
    assert.doesNotMatch(written, /^\s*methods:/m, 'no methods line: core\'s default stays')
  } finally {
    process.chdir(previous)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the wizard hands the selected template to buildConfig, or the summary shows the wrong registration (#721)', () => {
  const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/wizard/index.ts'), 'utf8')
  assert.match(source, /buildConfig\(projectInfo,\s*\{[^}]*theme:\s*selectedTheme/)
})
