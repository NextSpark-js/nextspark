import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ALL_ROLES, addEntityPermissions, type EntityPermissionEntry } from '../wizard/generators/config-generator.js'

/**
 * A plugin's entities get no permission from anywhere but the project's `config/permissions.config.ts`, and an entity
 * with no entry there is denied to every team role while the dashboard menu still lists it: a member who opened
 * "AI History" got a 403 (#645). Installing a plugin adds an entry for each entity it ships:
 * - everyone may list and read an entity the menu shows (the menu lists it to everyone), otherwise owner and admin;
 * - owner, admin and member create and update, owner and admin delete, unless the API is read-only.
 */
export function pluginEntities(pluginDir: string): Array<{ slug: string; entries: EntityPermissionEntry[] }> {
  const entitiesDir = join(pluginDir, 'entities')
  if (!existsSync(entitiesDir)) return []
  const found: Array<{ slug: string; entries: EntityPermissionEntry[] }> = []
  for (const entity of readdirSync(entitiesDir, { withFileTypes: true })) {
    if (!entity.isDirectory()) continue
    for (const file of readdirSync(join(entitiesDir, entity.name)).filter(name => name.endsWith('.config.ts'))) {
      const source = readFileSync(join(entitiesDir, entity.name, file), 'utf-8')
      const slug = source.match(/^\s*slug:\s*['"]([a-z0-9][a-z0-9_-]*)['"]/m)?.[1]
      if (!slug) continue
      const inMenu = !/showInMenu:\s*false/.test(source)
      const readOnly = /\bapi:\s*\{\s*read:\s*true\s*\}/.test(source)
      const seen = inMenu ? ALL_ROLES : ['owner', 'admin']
      found.push({
        slug,
        entries: [
          ...(readOnly ? [] : [{ action: 'create', roles: ['owner', 'admin', 'member'] }]),
          { action: 'read', roles: seen },
          { action: 'list', roles: seen },
          ...(readOnly
            ? []
            : [
                { action: 'update', roles: ['owner', 'admin', 'member'] },
                { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
              ]),
        ],
      })
    }
  }
  return found
}

/** The team roles the project declares in `config/app.config.ts`, or all four when it names none. */
function projectRoles(projectRoot: string): string[] {
  const file = join(projectRoot, 'config', 'app.config.ts')
  const list = existsSync(file) ? readFileSync(file, 'utf-8').match(/availableTeamRoles:\s*\[([^\]]*)\]/)?.[1] : undefined
  const roles = list?.match(/['"]([a-z0-9_-]+)['"]/g)?.map(role => role.slice(1, -1))
  return roles?.length ? roles : ALL_ROLES
}

/**
 * Add an entry to the project's permissions config for each entity of the plugin at `pluginDir` that the config does
 * not have yet. An entry already there is kept; a project with no permissions config is left alone. Returns the slugs added.
 */
export function addPluginEntityPermissions(projectRoot: string, pluginDir: string, pluginName: string): string[] {
  const file = join(projectRoot, 'config', 'permissions.config.ts')
  if (!existsSync(file)) return []
  const roles = projectRoles(projectRoot)
  const before = readFileSync(file, 'utf-8')
  let content = before
  const added: string[] = []
  for (const { slug, entries } of pluginEntities(pluginDir)) {
    const next = addEntityPermissions(content, slug, roles, entries, `${pluginName} plugin`)
    if (next !== content) added.push(slug)
    content = next
  }
  if (content !== before) writeFileSync(file, content, 'utf-8')
  return added
}
