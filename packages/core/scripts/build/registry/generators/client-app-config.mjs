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
import { existsSync } from 'fs'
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

/**
 * The picked config as plain data, or null when it cannot be evaluated here (the file does not load, or a picked value
 * is not plain data such as a function): the caller then keeps importing the whole config, as before.
 */
export async function loadClientAppConfig(themes, config) {
  const project = themes.find(theme => theme.hasAppConfig)
  const file = join(config.projectSourceDir || config.projectRoot, 'config', 'app.config.ts')
  if (!project || !existsSync(file)) return null
  try {
    const { createJiti } = require('jiti')
    const loaded = await createJiti(import.meta.url, { interopDefault: true, fsCache: false }).import(file)
    const overrides = loaded[project.appConfigExportName || 'APP_CONFIG_OVERRIDES'] ?? loaded.default
    if (!overrides || typeof overrides !== 'object') throw new Error('it does not export APP_CONFIG_OVERRIDES')
    const extra = Array.isArray(overrides.clientKeys) ? overrides.clientKeys.filter(key => typeof key === 'string') : []
    const picked = pickPaths(overrides, [...CLIENT_APP_CONFIG_PATHS, ...extra])
    if (!isDeepStrictEqual(JSON.parse(JSON.stringify(picked)), picked)) throw new Error('a client key holds a value that is not plain data (a function, undefined, a class)')
    return picked
  } catch (error) {
    log(`config/app.config.ts is bundled whole into the client, because its client keys could not be read when the registries were generated: ${error.message}`, 'warning')
    return null
  }
}
