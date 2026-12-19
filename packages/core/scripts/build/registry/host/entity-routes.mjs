/**
 * Per-entity routes of the generated host (#203)
 *
 * The host serves no entity through a runtime lookup by key: for every entity it writes concrete
 * routes, each a composed facade that statically imports the entity's config (and the project's
 * template for that route when it has one) and applies one of core's route factories to them
 * (core `routes/_internal/entity-routes` and `public-entity-page`).
 *
 * - dashboard: `dashboard/(main)/<entity>/{layout,error,loading,page,create/page,[id]/page,[id]/edit/page}`
 *   for every entity the dashboard serves. URLs are the ones core's former `[entity]` routes had.
 * - public: a builder entity with `access.basePath` and `access.public: true` gets `(public)<basePath>/[...slug]` (item pages,
 *   nested slugs included, as the catch-all served them; `[slug]` / `[...slug]` at the root for basePath
 *   `/`) and, with an archive page, `(public)<basePath>`. A public entity with an archive page and no
 *   builder basePath gets `(public)/<entity>`, and nothing below it: a URL under the entity's is the project's or a 404.
 *
 * What decides the routes (`enabled`, `ui.dashboard.showInMenu`, `access.basePath`, `builder.enabled`,
 * `ui.public.hasArchivePage`, ...) is read from the entity config's source, as literals: a value the
 * host cannot read as a literal is a diagnostic where it decides a public route (no route can be
 * guessed), and keeps the dashboard route where the runtime checks in core's factories can still
 * answer notFound().
 *
 * Nothing here writes a file: `planEntityRoutes` returns route candidates for `planHost`, which
 * resolves them against core's, the plugins' and the project's routes.
 *
 * @module core/scripts/build/registry/host/entity-routes
 */

import { existsSync } from 'node:fs'
import { readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { loadTypeScriptFor } from '../shared/typescript-compiler.mjs'
import { CORE_ROUTES_SPECIFIER } from './core-routes.mjs'
import { DEFAULT_EXTENSIONS, coreApiNamespaces } from './plan.mjs'

export const ENTITY_DIAGNOSTICS = Object.freeze({
  CONFIG_UNREADABLE: 'NS_HOST_ENTITY_CONFIG_UNREADABLE',
  NOT_STATIC: 'NS_HOST_ENTITY_CONFIG_NOT_STATIC',
  SLUG_MISMATCH: 'NS_HOST_ENTITY_SLUG_MISMATCH',
  BASE_PATH: 'NS_HOST_ENTITY_BASE_PATH',
  CORE_API_NAMESPACE: 'NS_HOST_ENTITY_CORE_API_NAMESPACE',
})

/** Information about the entity routes that is not a problem (printed by prepare). */
export const ENTITY_NOTICES = Object.freeze({
  // A builder entity with a base path but without `access.public: true`: no public route is written for it
  NOT_PUBLIC: 'NS_HOST_ENTITY_NOT_PUBLIC',
  // A public entity whose `status` select has no `published` option: anonymous reads list only rows with that status, so its public list is always empty (#731)
  STATUS_NO_PUBLISHED: 'NS_HOST_ENTITY_STATUS_NO_PUBLISHED',
})

/**
 * The core modules the entity routes are made of, one per kind of route: a route imports only the factory of
 * its own kind, so its module graph holds only the client components that route renders. `listMetadata`,
 * `detailMetadata`, `error` and `loading` are the core route helpers the per-entity routes forward
 * `generateMetadata` from / re-export. A host with another core (the conformance fixture) passes its own as `modules`.
 */
export const ENTITY_MODULES = Object.freeze({
  layout: `${CORE_ROUTES_SPECIFIER}_internal/entity-layout-route`,
  list: `${CORE_ROUTES_SPECIFIER}_internal/entity-list-route`,
  detail: `${CORE_ROUTES_SPECIFIER}_internal/entity-detail-route`,
  create: `${CORE_ROUTES_SPECIFIER}_internal/entity-create-route`,
  edit: `${CORE_ROUTES_SPECIFIER}_internal/entity-edit-route`,
  // The same two pages for an entity with no builder: their client graph holds no block editor code (#586).
  createForm: `${CORE_ROUTES_SPECIFIER}_internal/entity-create-form-route`,
  editForm: `${CORE_ROUTES_SPECIFIER}_internal/entity-edit-form-route`,
  // The detail and edit pages of a host with `cacheComponents` on: the same routes behind a Suspense boundary (they await `params`).
  detailCc: `${CORE_ROUTES_SPECIFIER}_internal/entity-detail-route.cc`,
  editCc: `${CORE_ROUTES_SPECIFIER}_internal/entity-edit-route.cc`,
  editFormCc: `${CORE_ROUTES_SPECIFIER}_internal/entity-edit-form-route.cc`,
  publicItem: `${CORE_ROUTES_SPECIFIER}_internal/public-item-route`,
  // The item pages of a host with `cacheComponents` on: same factories, `'use cache'` reads instead of `revalidate`.
  publicItemCc: `${CORE_ROUTES_SPECIFIER}_internal/public-item-route.cc`,
  publicArchive: `${CORE_ROUTES_SPECIFIER}_internal/public-archive-route`,
  // The archive pages of a host with `cacheComponents` on: same factories, a `'use cache'` read of the pages instead of `revalidate`.
  publicArchiveCc: `${CORE_ROUTES_SPECIFIER}_internal/public-archive-route.cc`,
  listMetadata: `${CORE_ROUTES_SPECIFIER}_internal/entity-list-metadata`,
  detailMetadata: `${CORE_ROUTES_SPECIFIER}_internal/entity-detail-metadata`,
  error: `${CORE_ROUTES_SPECIFIER}_internal/entity-error`,
  loading: `${CORE_ROUTES_SPECIFIER}_internal/entity-loading`,
})

/** The revalidation the catch-all served public pages with (seconds). */
export const PUBLIC_REVALIDATE = 3600

// ---------------------------------------------------------------------------
// Facts: what an entity config says, as literals
// ---------------------------------------------------------------------------

const unwrap = (node, ts) => {
  let current = node
  while (current && (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isTypeAssertionExpression?.(current))) current = current.expression
  return current
}

/**
 * `{ state: 'value', value } | { state: 'absent' } | { state: 'unknown' }` for the property `name` of an
 * object literal: unknown when it is spread in, computed, shorthand or not a literal we can read.
 */
function property(object, name, ts) {
  let found = null
  let opaque = false
  for (const member of object.properties) {
    if (ts.isSpreadAssignment(member)) {
      opaque = true
    } else if (ts.isPropertyAssignment(member) || ts.isShorthandPropertyAssignment(member)) {
      const key = member.name
      if (ts.isComputedPropertyName(key)) {
        opaque = true
      } else if ((ts.isIdentifier(key) || ts.isStringLiteral(key)) && key.text === name) {
        found = ts.isShorthandPropertyAssignment(member) ? { unknown: true } : { node: member.initializer }
      }
    } else if (member.name && !ts.isComputedPropertyName(member.name) && member.name.text === name) {
      found = { unknown: true } // a method or accessor of that name
    } else if (member.name && ts.isComputedPropertyName(member.name)) {
      opaque = true
    }
  }
  if (found?.unknown) return { state: 'unknown' }
  if (found) return { node: found.node }
  return opaque ? { state: 'unknown' } : { state: 'absent' }
}

function literalOf(node, ts) {
  const inner = unwrap(node, ts)
  if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return { state: 'value', value: inner.text }
  if (inner.kind === ts.SyntaxKind.TrueKeyword) return { state: 'value', value: true }
  if (inner.kind === ts.SyntaxKind.FalseKeyword) return { state: 'value', value: false }
  return { state: 'unknown' }
}

function read(root, path, ts) {
  let object = root
  for (const [index, key] of path.entries()) {
    const found = property(object, key, ts)
    if (found.state) return found
    if (index === path.length - 1) return literalOf(found.node, ts)
    const next = unwrap(found.node, ts)
    if (!ts.isObjectLiteralExpression(next)) return { state: 'unknown' }
    object = next
  }
  return { state: 'unknown' }
}

const FACT_PATHS = Object.freeze({
  slug: ['slug'],
  enabled: ['enabled'],
  showInMenu: ['ui', 'dashboard', 'showInMenu'],
  basePath: ['access', 'basePath'],
  legacyBasePath: ['builder', 'public', 'basePath'],
  allowNestedSlugs: ['access', 'allowNestedSlugs'],
  isPublic: ['access', 'public'],
  builderEnabled: ['builder', 'enabled'],
  hasArchivePage: ['ui', 'public', 'hasArchivePage'],
})

/**
 * Read the facts of one entity config.
 *
 * @param {{ source: string, file: string, exportName: string, projectRoot: string }} input
 * @returns {Promise<{ facts: Record<string, {state: string, value?: unknown}> } | { error: string }>}
 */
export async function readEntityFacts({ source, file, exportName, projectRoot }) {
  const ts = await loadTypeScriptFor(projectRoot)
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.getScriptKindFromFileName(file))
  const [parseError] = sourceFile.parseDiagnostics ?? []
  if (parseError) return { error: `does not parse (${ts.flattenDiagnosticMessageText(parseError.messageText, ' ')})`, parseError: true }

  let initializer = null
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === exportName && declaration.initializer) initializer = declaration.initializer
    }
  }
  if (!initializer) return { error: `has no \`const ${exportName} = { ... }\`` }
  const object = unwrap(initializer, ts)
  if (!ts.isObjectLiteralExpression(object)) return { error: `\`${exportName}\` is not an object literal, so its route settings cannot be read` }
  return { facts: Object.fromEntries(Object.entries(FACT_PATHS).map(([name, path]) => [name, read(object, path, ts)])) }
}

/**
 * Whether the entity declares a `status` select whose options are all literals and none is `published`: the files of its own
 * directory are read (its `fields` file, as the starter has it). Anything the scan cannot read as a literal (a spread, a variable,
 * an option built in code) is not a finding, so this never warns about a list that may well show rows.
 */
export async function statusWithoutPublished({ file, name, projectRoot }) {
  const dir = dirname(file)
  if (basename(dir) !== name) return false // the config sits in a directory shared with other entities: another one's `status` is not this one's
  const ts = await loadTypeScriptFor(projectRoot)
  let found = false
  const visit = node => {
    if (ts.isObjectLiteralExpression(node)) {
      const nameFact = property(node, 'name', ts)
      const options = property(node, 'options', ts)
      if (nameFact.node && literalOf(nameFact.node, ts).value === 'status' && options.node) {
        const list = unwrap(options.node, ts)
        if (ts.isArrayLiteralExpression(list)) {
          const values = list.elements.map(element => {
            const option = unwrap(element, ts)
            return option && ts.isObjectLiteralExpression(option) ? literalOf(property(option, 'value', ts).node ?? option, ts) : { state: 'unknown' }
          })
          if (values.every(value => value.state === 'value' && typeof value.value === 'string') && !values.some(value => value.value === 'published')) found = true
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  let names
  try {
    names = readdirSync(dir).filter(entry => /\.(ts|tsx)$/.test(entry) && !/\.(test|spec|d)\.tsx?$/.test(entry))
  } catch {
    return false
  }
  for (const entry of names) {
    const text = await readFile(join(dir, entry), 'utf8').catch(() => null)
    if (text === null) continue
    const sourceFile = ts.createSourceFile(entry, text, ts.ScriptTarget.Latest, true)
    if (!(sourceFile.parseDiagnostics ?? []).length) visit(sourceFile)
  }
  return found
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

const hasValue = (fact, value) => fact?.state === 'value' && fact.value === value

/** A base path a route directory can be named after: `/blog`, `/docs/guides`. */
const BASE_PATH = /^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/

/**
 * The entities whose collection API (`GET /api/v1/<entity>`) the project replaces with `templates/api/v1/<entity>/route.<ext>`
 * (planHost serves it before core's `[entity]` route): their list page must not read its first page with the generic rules.
 *
 * @param {string} projectRoot
 * @param {string[]} names - the entity names
 * @returns {Set<string>}
 */
export function collectionApiOverrides(projectRoot, names) {
  return new Set(names.filter(name => DEFAULT_EXTENSIONS.some(ext => existsSync(join(projectRoot, 'templates', 'api', 'v1', name, `route.${ext}`)))))
}

/**
 * Entities the host serves: top-level entity configs of the project and of enabled plugins. Core's own
 * entities are served by core's own routes (a `dashboard/(main)/<entity>/` directory in its manifest).
 */
export function routableEntities(entities) {
  return entities.filter(entity => !entity.parent && !entity.isCore && entity.source !== 'core' && /EntityConfig$/.test(entity.exportName ?? ''))
}

const arg = {
  config: entity => ({ import: { name: entity.exportName, specifier: entity.configPath.replace(/\.tsx?$/, '') } }),
  template: () => ({ template: true }),
  // The project's not-found nearest to the route (planHost resolves it, `route.notFound`), or nothing
  notFound: () => ({ notFound: true }),
  literal: value => ({ literal: value }),
}

/**
 * Route candidates for the entities.
 *
 * @param {object} input
 * @param {object[]} input.entities - discovered entities (registry build's `allEntities`)
 * @param {Map<string, object>} input.facts - `readEntityFacts` result per entity name (`{ facts }`, or `{ error }`)
 * @param {object[]} input.coreRoutes - the core route manifest's routes (an entity with a dedicated core
 *   `dashboard/(main)/<entity>/` directory is served by it)
 * @param {(specifier: string) => string|null} input.resolveFile - core module specifier -> file
 * @param {boolean} [input.cacheComponents] - the host's setting (public item pages revalidate only without it)
 * @param {boolean} [input.archivesInPlace] - `publicArchivesInPlace: true` of the project's app.config.ts (off by default)
 * @param {string[]} [input.modes] - cache modes the host serves (a host that builds both omits `revalidate`)
 * @param {Record<string, string>} [input.modules] - the specifiers of the modules the routes import (`ENTITY_MODULES`)
 * @param {Set<string>} [input.apiOverrides] - the entities whose `GET /api/v1/<entity>` the project replaces (`collectionApiOverrides`): their
 *   list page requests its rows from that API instead of reading the first page on the server with the generic rules (#574)
 * @returns {{ routes: object[], diagnostics: object[], notices: object[], withheld: object[], entities: string[] }} `entities`: the names of the entities the host serves (the ones a project may override the API of);
 *   `withheld`: `{ source, basePath }` per builder entity whose public routes were not written (planHost serves nothing at its item URLs)
 */
export function planEntityRoutes({ entities, facts, coreRoutes, resolveFile, cacheComponents, archivesInPlace = false, modes = [], modules = ENTITY_MODULES, apiOverrides = new Set() }) {
  const routes = []
  const diagnostics = []
  const notices = []
  const withheld = []
  const dedicated = name => coreRoutes.some(route => route.target.startsWith(`dashboard/(main)/${name}/`))
  const revalidates = cacheComponents !== true && !modes.includes('cc')
  // A host that builds in Cache Components mode only gets the cached item source; one that builds both (the
  // conformance fixture) or does not know keeps the module that works in either.
  const ccOnly = cacheComponents === true && modes.length === 0
  // `publicArchivesInPlace: true` of app.config.ts, on a Cache Components host: the first page of an archive asks to render in place
  const inPlace = ccOnly && archivesInPlace === true
  const publicItemModule = ccOnly && modules.publicItemCc ? modules.publicItemCc : modules.publicItem
  const publicArchiveModule = ccOnly && modules.publicArchiveCc ? modules.publicArchiveCc : modules.publicArchive
  const detailModule = ccOnly && modules.detailCc ? modules.detailCc : modules.detail
  const editModule = ccOnly && modules.editCc ? modules.editCc : modules.edit
  const editFormModule = ccOnly && modules.editFormCc ? modules.editFormCc : modules.editForm

  const coreFacade = (kind, target, specifier) => ({
    kind,
    target,
    mode: null,
    specifier,
    file: resolveFile(specifier),
    layer: 'core',
    source: `core route ${specifier}`,
    generated: true,
  })

  const coreApi = coreApiNamespaces(coreRoutes)
  for (const entity of routableEntities(entities)) {
    if (coreApi.has(entity.name) && !entity.overridesCore) {
      diagnostics.push({
        code: ENTITY_DIAGNOSTICS.CORE_API_NAMESPACE,
        message: `entity "${entity.name}" (${entity.source === 'plugin' ? `plugins/${entity.pluginContext?.pluginName}/entities/${entity.relativePath}` : `entities/${entity.relativePath}`}) has a name reserved by core's API namespace (/api/v1/${entity.name}/**). Rename the entity`,
      })
      continue
    }
    const result = facts.get(entity.name)
    const where = entity.source === 'plugin' ? `plugins/${entity.pluginContext?.pluginName}/entities/${entity.relativePath}` : `entities/${entity.relativePath}`
    if (!result || result.error) {
      diagnostics.push({
        code: ENTITY_DIAGNOSTICS.CONFIG_UNREADABLE,
        message: `${where}: the entity config ${result?.error ?? 'was not read'}; the host cannot write its routes`,
        ...(result?.parseError ? { parseError: true } : {}),
      })
      continue
    }
    const { facts: f } = result
    if (f.slug.state === 'value' && f.slug.value !== entity.name) {
      diagnostics.push({
        code: ENTITY_DIAGNOSTICS.SLUG_MISMATCH,
        message: `${where}: slug "${f.slug.value}" differs from the entity's directory name "${entity.name}"; the host writes the entity's routes under its name, so make them equal`,
      })
      continue
    }

    const source = `${where} (${entity.exportName})`
    if (hasValue(f.statusWithoutPublished, true)) {
      notices.push({
        code: ENTITY_NOTICES.STATUS_NO_PUBLISHED,
        message: `${source}: the entity is public and its \`status\` field has no \`published\` option. Anonymous reads (the public list and archive, and \`GET /api/v1/${entity.name}\` without a session) list only the rows whose status is \`published\`, so they come back empty. Add a \`published\` option, or make the entity not public`,
      })
    }
    const config = arg.config(entity)
    const configSource = { entity: { name: entity.name, exportName: entity.exportName, source } }
    const factory = (name, specifier) => ({ name, specifier, file: resolveFile(specifier) })

    // ---- dashboard -------------------------------------------------------
    const dashboard = !hasValue(f.enabled, false) && !hasValue(f.showInMenu, false) && !dedicated(entity.name)
    if (dashboard) {
      const base = `dashboard/(main)/${entity.name}`
      // An entity that does not say `builder.enabled: true` (a literal false, or none) gets the form pages that import no
      // block editor; one the host cannot read keeps the pages that render the editor when the config asks for it (#586)
      const plain = f.builderEnabled.state === 'absent' || hasValue(f.builderEnabled, false)
      const children = (entity.children ?? []).map(String)
      const composed = (kind, target, fn, module, args, extra = {}) => ({
        kind,
        target,
        mode: null,
        specifier: null,
        file: null,
        layer: 'core',
        source: `${source} dashboard route`,
        generated: true,
        entityRoute: { ...configSource.entity, default: { factory: factory(fn, module), args }, named: [], literals: [], reexport: [], ...extra },
      })
      routes.push(
        { ...composed('layout', `${base}/layout.tsx`, 'createEntityLayoutRoute', modules.layout, [config]), protected: true },
        coreFacade('error', `${base}/error.tsx`, modules.error),
        coreFacade('loading', `${base}/loading.tsx`, modules.loading),
        composed('page', `${base}/page.tsx`, apiOverrides.has(entity.name) ? 'createClientReadEntityListRoute' : 'createEntityListRoute', modules.list, [config, arg.template()], { acceptsTemplate: true, reexport: [{ names: ['generateMetadata'], specifier: modules.listMetadata }] }),
        composed('page', `${base}/create/page.tsx`, 'createEntityCreateRoute', plain ? modules.createForm : modules.create, [config, arg.template()], { acceptsTemplate: true }),
        composed('page', `${base}/[id]/page.tsx`, 'createEntityDetailRoute', detailModule, [config, arg.literal(children), arg.template()], { acceptsTemplate: true, reexport: [{ names: ['generateMetadata'], specifier: modules.detailMetadata }] }),
        composed('page', `${base}/[id]/edit/page.tsx`, 'createEntityEditRoute', plain ? editFormModule : editModule, [config, arg.template()], { acceptsTemplate: true })
      )
    }

    // ---- public ----------------------------------------------------------
    const builder = hasValue(f.builderEnabled, true)
    const basePath = f.basePath.state === 'value' ? f.basePath : f.basePath.state === 'absent' ? f.legacyBasePath : f.basePath
    for (const [label, fact] of [
      ['access.basePath', f.basePath],
      ['builder.enabled', f.builderEnabled],
    ]) {
      if (fact.state === 'unknown') {
        diagnostics.push({
          code: ENTITY_DIAGNOSTICS.NOT_STATIC,
          message: `${source}: \`${label}\` is not a literal, and it decides which public routes the host writes; write it as a literal (a string or a boolean)`,
        })
      }
    }
    if (basePath.state === 'unknown' || f.builderEnabled.state === 'unknown') continue
    // A builder entity with a base path is served publicly only when `access.public` is literally true
    if (builder && basePath.state === 'value' && !hasValue(f.isPublic, true)) {
      if (f.isPublic.state === 'unknown') {
        diagnostics.push({
          code: ENTITY_DIAGNOSTICS.NOT_STATIC,
          message: `${source}: \`access.public\` is not a literal, and it decides whether the host writes the entity's public routes; write it as a literal (a boolean)`,
        })
      } else {
        notices.push({
          code: ENTITY_NOTICES.NOT_PUBLIC,
          message: `${source}: no public item or archive route was written for base path ${JSON.stringify(String(basePath.value))}: a builder entity needs \`access.public: true\` for them; set it to serve the entity's published items publicly, or keep it false or unset to keep the entity private`,
        })
      }
      // A page or Route Handler of the project or a plugin at the entity's item URLs is not a route of its own: planHost leaves it out and says so
      withheld.push({ source, basePath: String(basePath.value) })
      continue
    }

    const publicComposed = (kind, target, exportsSpec, extra = {}) => ({
      kind,
      target,
      mode: null,
      specifier: null,
      file: null,
      layer: 'core',
      source: `${source} public route`,
      generated: true,
      entityRoute: { ...configSource.entity, reexport: [], ...extra, ...exportsSpec },
    })
    // The archive of the entity (`<archive>`) and its pages (`<archive>/page/[page]`: page N, and `<archive>/page/search`, the variant, #724)
    const archiveRoutes = (target, pagesTarget) => {
      // The first page of an archive renders in place on a Cache Components host (lib/render-in-place): its facade asks for it
      // (the `true` it passes), and a read left for request time (`readOrDefer`, a build with no database) is then a blocking route, which Next.js accepts only
      // with `instant = false`. The pages `<archive>/page/[page]` keep their boundary: their addresses are unbounded. A project's own archive page
      // is not this facade, so it asks for none of this itself.
      const archive = {
        default: { factory: factory('createPublicArchiveRoute', publicArchiveModule), args: ccOnly ? [config, arg.literal(inPlace)] : [config] },
        named: [{ name: 'generateMetadata', factory: factory('createPublicArchiveMetadata', publicArchiveModule), args: [config] }],
        literals: [...(revalidates ? [{ name: 'revalidate', value: PUBLIC_REVALIDATE }] : []), ...(inPlace ? [{ name: 'instant', value: false }] : [])],
      }
      const pages = {
        default: { factory: factory('createPublicArchivePageRoute', publicArchiveModule), args: [config] },
        named: [
          { name: 'generateMetadata', factory: factory('createPublicArchivePageMetadata', publicArchiveModule), args: [config] },
          { name: 'generateStaticParams', factory: factory('createPublicArchiveStaticParams', publicArchiveModule), args: [config] },
        ],
        literals: revalidates ? [{ name: 'revalidate', value: PUBLIC_REVALIDATE }] : [],
      }
      // `<archive>/page/search` reads the request, so it is its own route without `revalidate` or static params: on an ISR host a
      // page that revalidates cannot read the request (DYNAMIC_SERVER_USAGE)
      const search = {
        default: { factory: factory('createPublicArchiveSearchRoute', publicArchiveModule), args: [config] },
        named: [{ name: 'generateMetadata', factory: factory('createPublicArchiveSearchMetadata', publicArchiveModule), args: [config] }],
        literals: [],
      }
      return [publicComposed('page', target, archive), publicComposed('page', pagesTarget, pages), publicComposed('page', pagesTarget.replace('[page]', 'search'), search)]
    }
    const hasArchive = hasValue(f.hasArchivePage, true)
    if (builder && basePath.state === 'value') {
      const path = String(basePath.value)
      if (!BASE_PATH.test(path)) {
        diagnostics.push({
          code: ENTITY_DIAGNOSTICS.BASE_PATH,
          message: `${source}: access.basePath ${JSON.stringify(path)} must be "/" or a static path such as "/blog" (letters, digits, - and _, no dynamic segments or trailing slash)`,
        })
        continue
      }
      const item = {
        default: {
          factory: factory('createPublicItemRoute', publicItemModule),
          args: [config, arg.template()],
          // Cache Components: with a project not-found for the route (planHost's `route.notFound`), this factory renders it
          // for a missing item (#423)
          ...(ccOnly ? { withNotFound: { factory: factory('createPublicItemRouteWithNotFound', publicItemModule), args: [config, arg.notFound(), arg.template()] } } : {}),
        },
        named: [{ name: 'generateMetadata', factory: factory('createPublicItemMetadata', publicItemModule), args: [config] }],
        literals: revalidates ? [{ name: 'revalidate', value: PUBLIC_REVALIDATE }] : [],
        // The template's own, when it has one, adapted to the route's slug shape: without it Next.js sees no params and prerenders nothing (#370)
        staticParams: { factory: factory('createPublicItemStaticParams', publicItemModule), catchAll: path !== '/' || hasValue(f.allowNestedSlugs, true) },
      }
      if (path === '/') {
        const nested = hasValue(f.allowNestedSlugs, true)
        routes.push(publicComposed('page', `(public)/${nested ? '[...slug]' : '[slug]'}/page.tsx`, item, { acceptsTemplate: true, absorbs: '(public)/[entity]/page.tsx' }))
      } else {
        routes.push(publicComposed('page', `(public)${path}/[...slug]/page.tsx`, item, { acceptsTemplate: true, absorbs: `(public)${path}/[slug]/page.tsx` }))
        if (hasArchive) {
          routes.push(...archiveRoutes(`(public)${path}/page.tsx`, `(public)${path}/page/[page]/page.tsx`))
        }
      }
    } else if (hasArchive && hasValue(f.isPublic, true) && !hasValue(f.enabled, false)) {
      // A page of the project or of a plugin at the entity's URL replaces the archive, whatever its route group (#725); its `/page/[page]` and `/page/search` stay
      const [archive, ...pages] = archiveRoutes(`(public)/${entity.name}/page.tsx`, `(public)/${entity.name}/page/[page]/page.tsx`)
      routes.push({ ...archive, yieldsToUrl: true }, ...pages)
    }
  }
  for (const route of routes) {
    if (route.entityRoute?.reexport) route.entityRoute.reexport = route.entityRoute.reexport.map(entry => ({ ...entry, file: resolveFile(entry.specifier) }))
  }
  return { routes, diagnostics, notices, withheld, entities: routableEntities(entities).map(entity => entity.name) }
}

/**
 * The source file of an entity config, from the specifier the registry imports it by: `@/entities/tasks/tasks.config`
 * is the project's, a plugin's is under the plugin's own import base.
 */
export function entityConfigFile(entity, { projectRoot, sourceRoot = projectRoot, plugins = [] }) {
  const specifier = entity.configPath
  const root = specifier.startsWith('@/')
    ? [sourceRoot, specifier.slice(2)]
    : (() => {
        const plugin = plugins.find(candidate => specifier.startsWith(`${candidate.importBase}/`))
        return plugin ? [plugin.root, specifier.slice(plugin.importBase.length + 1)] : null
      })()
  if (!root) return null
  const base = join(...root)
  return ['.ts', '.tsx', '.mts', '.js', '.jsx'].map(extension => `${base}${extension}`).find(candidate => existsSync(candidate)) ?? `${base}.ts`
}

/**
 * Read every entity's facts (`Map` by entity name), from the config file of each. `projectRoot` is where
 * TypeScript resolves from; `sourceRoot` (default: the same) is where the project's `@/` sources are.
 */
export async function readAllEntityFacts({ entities, projectRoot, sourceRoot = projectRoot, plugins = [] }) {
  const facts = new Map()
  for (const entity of routableEntities(entities)) {
    const file = entityConfigFile(entity, { projectRoot, sourceRoot, plugins })
    let source
    try {
      if (!file) throw Object.assign(new Error('no source'), { code: 'no source for ' + entity.configPath })
      source = await readFile(file, 'utf8')
    } catch (error) {
      facts.set(entity.name, { error: `cannot be read (${error.code ?? error.message})` })
      continue
    }
    const result = await readEntityFacts({ source, file, exportName: entity.exportName, projectRoot })
    // only read for a public entity: that is the one whose anonymous list the `published` rule empties
    if (result.facts && hasValue(result.facts.isPublic, true) && await statusWithoutPublished({ file, name: entity.name, projectRoot })) result.facts.statusWithoutPublished = { state: 'value', value: true }
    facts.set(entity.name, result)
  }
  return facts
}
