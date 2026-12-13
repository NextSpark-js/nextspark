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

import { CLIENT_APP_CONFIG_PATHS, pickPaths, loadClientAppConfig } from '../generators/client-app-config.mjs'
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
  console.warn = console.log = () => {}
  try {
    assert.equal(await load(`docs: { fn: () => 1 },`), null)
    assert.equal(await load(`broken: (() => { throw new Error('x') })(),`), null)
  } finally {
    console.warn = silent
    console.log = log
  }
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
  // What each export of config-client is a piece of: a name here reads that top-level key of the merged config
  const ALIASES = { TEAMS_CONFIG: 'teams', API_CONFIG: 'api', MOBILE_NAV_CONFIG: 'mobileNav', I18N_CONFIG: 'i18n', AUTH_CONFIG: 'auth' }
  const missing = []
  for (const file of files) {
    const code = readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    const isClientModule = /lib\/config\/(config-client|public-config-client|i18n-config-client)\.ts$/.test(file)
    if (!isClientModule && !/config\/(config-client|public-config-client|i18n-config-client)'/.test(code)) continue
    const keys = [...code.matchAll(isClientModule
      ? /\b(?:APP_CONFIG_OVERRIDES|appConfig|mergedConfig)\??\.(\w+)/g
      : /\bAPP_CONFIG_MERGED\)?\??\.(\w+)/g)].map(match => match[1])
    if (!isClientModule) for (const [, name] of code.matchAll(/\b(TEAMS_CONFIG|API_CONFIG|MOBILE_NAV_CONFIG|AUTH_CONFIG)\b/g)) keys.push(ALIASES[name])
    for (const key of keys) if (!tops.has(key)) missing.push({ file: file.slice(src.length + 1), key })
  }
  assert.deepEqual(missing, [], 'add the key to CLIENT_APP_CONFIG_PATHS, or read it from config-sync if only server code reads it')
})
