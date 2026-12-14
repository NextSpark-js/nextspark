/**
 * Tests for the client app config (#723): app-config.client.ts carries the keys client code reads and no server-only key.
 *
 * Run: node --test packages/core/scripts/build/registry/__tests__/client-app-config.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { CLIENT_APP_CONFIG_PATHS, pickPaths, loadClientAppConfig, clientConfigReads } from '../generators/client-app-config.mjs'
import { generateAppConfigClient } from '../generators/theme-registry.mjs'

const here = dirname(fileURLToPath(import.meta.url))

const SERVER_ONLY = `
  api: { cors: { additionalOrigins: { production: ['https://a.example'] } }, scopes: { 'reports:read': 'Read reports' } },
  auth: {
    registration: { mode: 'invitation-only', allowedDomains: ['corp.example'] },
    providers: { google: { enabled: false } },
    methods: ['email-password'],
    otp: { otpLength: 8 },
    session: { expiresIn: 60 },
    sendVerificationEmailOnSignup: false,
  },
  scheduledActions: { enabled: true },
  media: { maxSizeMB: 5 },
  rateLimit: { tiers: { api: { limit: 5 } } },
`
const CLIENT = `
  app: { name: 'X', version: '1' },
  i18n: { supportedLocales: ['en'], defaultLocale: 'en' },
  teams: { mode: 'single-user' },
  mobileNav: { items: [] },
  dashboard: { homeRoute: '/dashboard' },
`

function project(body) {
  const root = mkdtempSync(join(tmpdir(), 'nextspark-client-config-'))
  mkdirSync(join(root, 'config'))
  writeFileSync(join(root, 'config', 'app.config.ts'), `export const APP_CONFIG_OVERRIDES = {${CLIENT}${body}}\n`)
  return root
}
const themes = [{ hasAppConfig: true, appConfigPath: '@/config/app.config', appConfigExportName: 'APP_CONFIG_OVERRIDES' }]
async function load(body) {
  const root = project(body)
  try {
    return await loadClientAppConfig(themes, { projectRoot: root })
  } finally {
    rmSync(root, { recursive: true })
  }
}

test('a server-only key does not reach the client config, and the keys client code reads do', async () => {
  const picked = await load(SERVER_ONLY)
  assert.equal(picked.auth.registration.mode, 'invitation-only')
  assert.deepEqual(picked.auth.methods, ['email-password'])
  assert.equal(picked.auth.otp.otpLength, 8)
  assert.deepEqual(picked.api, { scopes: { 'reports:read': 'Read reports' } })
  for (const key of ['app', 'i18n', 'teams', 'mobileNav', 'dashboard']) assert.ok(picked[key], `${key} is missing`)
  assert.equal(picked.auth.registration.allowedDomains, undefined)
  assert.equal(picked.auth.session, undefined)
  assert.equal(picked.auth.sendVerificationEmailOnSignup, undefined)
  for (const key of ['scheduledActions', 'media', 'rateLimit']) assert.equal(picked[key], undefined, `${key} reached the client`)
  assert.equal(picked.api.cors, undefined)
})

test('the generated module has the picked data and does not import the project config', async () => {
  const picked = await load(SERVER_ONLY)
  const out = generateAppConfigClient(themes, { outputDir: '/x/.nextspark/registries', projectRoot: '/x' }, picked)
  assert.doesNotMatch(out, /@\/config\/app\.config/)
  assert.doesNotMatch(out, /allowedDomains|corp\.example|scheduledActions/)
  assert.match(out, /invitation-only/)
})

test('clientKeys adds the project\'s own keys, and is not sent to the client', async () => {
  const picked = await load(`clientKeys: ['brand.tagline', 'missing.key'], brand: { tagline: 'hi', secret: 's' }, other: 1,`)
  assert.deepEqual(picked.brand, { tagline: 'hi' })
  assert.equal(picked.other, undefined)
  assert.equal(picked.clientKeys, undefined)
})

test('a config that cannot be evaluated or holds a function keeps the whole import', async () => {
  const silent = console.warn
  const log = console.log
  const lines = []
  console.warn = console.log = (...args) => lines.push(args.join(' '))
  try {
    assert.equal(await load(`docs: { fn: () => 1 },`), null)
    assert.equal(await load(`docs: { when: new Date() },`), null)
    assert.equal(await load(`broken: (() => { throw new Error('x') })(),`), null)
  } finally {
    console.warn = silent
    console.log = log
  }
  // stagedRegistryBuild shows only the lines of a successful build that contain WARNING or ERROR
  const bundled = lines.filter(line => line.includes('is bundled whole into the client'))
  assert.equal(bundled.length, 3)
  for (const line of bundled) assert.match(line, /WARNING: config\/app\.config\.ts is bundled whole/)
  const out = generateAppConfigClient(themes, { outputDir: '/x/.nextspark/registries', projectRoot: '/x' }, null)
  assert.match(out, /import \{ APP_CONFIG_OVERRIDES as projectAppConfigOverrides \} from '@\/config\/app\.config'/)
})

test('pickPaths copies a subtree and skips what the source lacks', () => {
  assert.deepEqual(pickPaths({ a: { b: 1, c: 2 }, d: 3 }, ['a.b', 'd', 'x.y']), { a: { b: 1 }, d: 3 })
  assert.deepEqual(pickPaths({ a: { b: 1, c: 2 } }, ['a']), { a: { b: 1, c: 2 } })
})

// Core code that reads the merged config on the client side must read only keys that are in CLIENT_APP_CONFIG_PATHS.
test('every key core\'s client config readers use is carried to the client', () => {
  const src = join(here, '../../../../src')
  const files = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(name)) files.push(full)
    }
  }
  walk(src)
  const tops = new Set(CLIENT_APP_CONFIG_PATHS.map(path => path.split('.')[0]))
  const missing = []
  for (const file of files) {
    const code = readFileSync(file, 'utf8')
    const isClientModule = /lib\/config\/(config-client|public-config-client|i18n-config-client)\.ts$/.test(file)
    const keys = isClientModule
      ? [...code.replace(/\/\/.*$/gm, '').matchAll(/\b(?:APP_CONFIG_OVERRIDES|appConfig|mergedConfig)\??\.(\w+)/g)].map(match => match[1])
      : clientConfigReads(code)
    for (const key of keys) if (!tops.has(key)) missing.push({ file: file.slice(src.length + 1), key })
  }
  assert.deepEqual(missing, [], 'add the key to CLIENT_APP_CONFIG_PATHS, or read it from config-sync if only server code reads it')
})

test('clientConfigReads sees single and double quoted imports, aliases, and ignores other sources', () => {
  assert.deepEqual(clientConfigReads(`import { APP_CONFIG_MERGED } from "@x/core/lib/config/config-client"\nAPP_CONFIG_MERGED.security?.a; APP_CONFIG_MERGED?.teams`), ['security', 'teams'])
  assert.deepEqual(clientConfigReads(`import { TEAMS_CONFIG as t } from '../config/config-client'`), ['teams'])
  assert.deepEqual(clientConfigReads(`import { APP_CONFIG_MERGED } from './config-sync'\nAPP_CONFIG_MERGED.security`), [])
  assert.deepEqual(clientConfigReads(`import { APP_CONFIG_MERGED } from './config-client'\n// APP_CONFIG_MERGED.security`), [])
})

test('a variable that is not NEXT_PUBLIC_ never reaches the client config, and process.env is restored', async () => {
  process.env.SECRET_THING = 's3cr3t'
  process.env.NEXT_PUBLIC_THING = 'visible'
  const root = mkdtempSync(join(tmpdir(), 'nextspark-client-config-'))
  mkdirSync(join(root, 'config'))
  writeFileSync(join(root, 'config', 'app.config.ts'), `export const APP_CONFIG_OVERRIDES = { app: { name: process.env.SECRET_THING ?? 'dflt', version: process.env.NEXT_PUBLIC_THING } }\n`)
  try {
    const picked = await loadClientAppConfig(themes, { projectRoot: root })
    assert.equal(picked.app.name, 'dflt')
    assert.equal(picked.app.version, 'visible')
    assert.equal(process.env.SECRET_THING, 's3cr3t')
  } finally {
    delete process.env.SECRET_THING
    delete process.env.NEXT_PUBLIC_THING
    rmSync(root, { recursive: true })
  }
})

test('a key whose value is undefined is dropped, not a reason to bundle the whole config', async () => {
  const picked = await load(`docs: { label: undefined, enabled: true },`)
  assert.deepEqual(picked.docs, { enabled: true })
})

test('the generation warns about project code that reads a key nobody carries', async () => {
  const lines = []
  const log = console.log
  console.log = (...args) => lines.push(args.join(' '))
  const root = project(`clientKeys: ['brand'],`)
  mkdirSync(join(root, 'components'))
  writeFileSync(join(root, 'components', 'Banner.tsx'), `import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config/config-client'\nexport const a = APP_CONFIG_MERGED.brand; export const b = APP_CONFIG_MERGED.pricing; export const c = APP_CONFIG_MERGED.teams\n`)
  try {
    await loadClientAppConfig(themes, { projectRoot: root })
  } finally {
    console.log = log
    rmSync(root, { recursive: true })
  }
  const warnings = lines.filter(line => line.includes('WARNING'))
  assert.equal(warnings.length, 1, warnings.join('\n'))
  assert.match(warnings[0], /components\/Banner\.tsx reads "pricing"/)
})
