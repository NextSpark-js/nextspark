/**
 * The part of the project's app config that reaches the client bundle (#723).
 *
 * `app-config.client.ts` used to import the whole `APP_CONFIG_OVERRIDES` of config/app.config.ts, so every key (the
 * CORS origins, the session lifetimes, the scheduled actions, ...) cost bytes on every route. It now holds only the
 * paths below, evaluated here when the registries are generated: a bundler cannot drop a key from an imported object.
 * Server code keeps the whole config (`config-sync`).
 *
 * A path picks its whole subtree. Add a path when client code (a `'use client'` module or anything it imports) reads
 * another key of the merged config through `config-client`, `public-config-client` or `i18n-config-client`;
 * a project lists the extra keys its own client code reads in `clientKeys` of app.config. The test
 * `client-app-config.test.mjs` fails when core reads a key that is not here.
 *
 * @module core/scripts/build/registry/generators/client-app-config
 */

import { createRequire } from 'module'
import { isDeepStrictEqual } from 'util'
import { join } from 'path'
import { existsSync, readFileSync, readdirSync } from 'fs'
import { log } from '../../../utils/index.mjs'

const require = createRequire(import.meta.url)

export const CLIENT_APP_CONFIG_PATHS = [
  'app', // name, version, description: the sign-in pages and the dashboard
  'i18n', // locales, cookie, detection
  'userRoles', // role names, hierarchy
  'teams', // mode and options: team switcher, invitations
  'mobileNav', // the dashboard's bottom bar and "more" sheet
  'docs', // /docs
  'dashboard', // homeRoute
  'consent', // cookie banner
  'providers', // scope
  'customSidebarSections',
  'api.scopes', // the scopes the API key dialog lists
  'auth.registration.mode', // the sign-in page shows or hides the sign-up link
  'auth.providers.google.enabled',
  'auth.methods',
  'auth.otp', // the sign-in form's code length and countdown
]

const own = (value, key) => value !== null && typeof value === 'object' && Object.hasOwn(value, key)

/** `source` reduced to the dotted `paths`: each path keeps its whole subtree, a path the source lacks is left out. */
export function pickPaths(source, paths) {
  const picked = {}
  for (const path of paths) {
    const keys = path.split('.')
    let from = source
    for (const key of keys) {
      if (!own(from, key)) { from = undefined; break }
      from = from[key]
    }
    if (from === undefined) continue
    let into = picked
    keys.slice(0, -1).forEach((key) => { into = (into[key] ??= {}) })
    into[keys.at(-1)] = from
  }
  return picked
}

/** What each export of config-client is a piece of: a name here reads that top-level key of the merged config. */
const ALIASES = { TEAMS_CONFIG: 'teams', API_CONFIG: 'api', MOBILE_NAV_CONFIG: 'mobileNav', I18N_CONFIG: 'i18n', AUTH_CONFIG: 'auth' }

/**
 * The top-level keys of the merged config a file reads through config-client (`APP_CONFIG_MERGED.key` or one of its
 * aliases such as `TEAMS_CONFIG`). The same scan checks core in the test and the project's code at generation.
 */
export function clientConfigReads(source) {
  const code = source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  const names = new Set()
  for (const [, list, from] of code.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    if (/\/config-client$/.test(from)) list.split(',').forEach(name => names.add(name.trim().split(/\s+as\s+/)[0]))
  }
  const keys = []
  if (names.has('APP_CONFIG_MERGED')) for (const [, key] of code.matchAll(/\bAPP_CONFIG_MERGED\)?\??\.(\w+)/g)) keys.push(key)
  for (const name of Object.keys(ALIASES)) if (names.has(name)) keys.push(ALIASES[name])
  return keys
}

const SKIP_DIRS = new Set(['node_modules', '.next', '.nextspark', '.git', 'src', 'tests', 'cypress', 'config', 'public', 'docs'])

/** The project's own files that read a config key that is neither carried nor listed in `clientKeys`: [{ file, key }]. */
export function unlistedClientReads(projectRoot, carried) {
  const tops = new Set(carried.map(path => path.split('.')[0]))
  const found = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full) }
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        for (const key of new Set(clientConfigReads(readFileSync(full, 'utf8')))) if (!tops.has(key)) found.push({ file: full.slice(projectRoot.length + 1), key })
      }
    }
  }
  walk(projectRoot)
  return found
}

/** `value` without the object properties that are undefined (JSON has no undefined; the default then applies). */
function withoutUndefined(value) {
  if (Array.isArray(value)) return value.map(withoutUndefined)
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, withoutUndefined(v)]))
}

/**
 * The picked config as plain data, or null when it cannot be evaluated here (the file does not load, or a picked value
 * is not plain data such as a function): the caller then keeps importing the whole config, as before.
 * The file is evaluated with only the NEXT_PUBLIC_ variables and NODE_ENV, the ones Next inlines in client code, so a
 * server variable read inside a client key never reaches the bundle.
 */
export async function loadClientAppConfig(themes, config) {
  const project = themes.find(theme => theme.hasAppConfig)
  const root = config.projectSourceDir || config.projectRoot
  const file = join(root, 'config', 'app.config.ts')
  if (!project || !existsSync(file)) return null
  const env = process.env
  try {
    const { createJiti } = require('jiti')
    process.env = Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith('NEXT_PUBLIC_') || key === 'NODE_ENV'))
    let loaded
    try {
      loaded = await createJiti(import.meta.url, { interopDefault: true, fsCache: false }).import(file)
    } finally {
      process.env = env
    }
    const overrides = loaded[project.appConfigExportName || 'APP_CONFIG_OVERRIDES'] ?? loaded.default
    if (!overrides || typeof overrides !== 'object') throw new Error('it does not export APP_CONFIG_OVERRIDES')
    const extra = Array.isArray(overrides.clientKeys) ? overrides.clientKeys.filter(key => typeof key === 'string') : []
    const paths = [...CLIENT_APP_CONFIG_PATHS, ...extra]
    const picked = withoutUndefined(pickPaths(overrides, paths))
    if (!isDeepStrictEqual(JSON.parse(JSON.stringify(picked)), picked)) throw new Error('a client key holds a value that is not plain data (a function, a Date, a class)')
    // The project's own code that reads a key nobody carries: it gets core's default, or undefined for a key of its own
    for (const { file: where, key } of unlistedClientReads(root, paths)) {
      log(`WARNING: ${where} reads "${key}" of the app config through config-client, which the client bundle does not carry: list it in clientKeys of config/app.config.ts, or read it on the server`, 'warning')
    }
    return picked
  } catch (error) {
    process.env = env
    log(`WARNING: config/app.config.ts is bundled whole into the client, because its client keys could not be read when the registries were generated: ${error.message}`, 'warning')
    return null
  }
}
