/**
 * The public archive pages of a host with `cacheComponents` on (the Cache Components counterpart of
 * public-archive-route; the host imports this module for them, see `ENTITY_MODULES.publicArchiveCc`).
 *
 * Same routes and metadata, different source (#724): a page of the plain listing is read in a `'use cache'` function,
 * so a visit does not query the database and the page is part of the static shell, with its items in the HTML.
 * Lifetime and tags as the item pages (`cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })`, tag `entity:<slug>`,
 * which a write of the entity revalidates). A read that fails throws inside the cached function, so a failure is never
 * cached as an empty page.
 */
import { cacheLife, cacheTag } from 'next/cache'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { readAnonymous, type ArchiveQuery } from '@nextsparkjs/core/components/public/entities/PublicEntityGrid'
import type { ListEntityPage } from '@nextsparkjs/core/lib/api/entity/generic-handler'
import { deferWhileBuilding, type DeferredRead } from '@nextsparkjs/core/lib/build-phase-read'
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config/config-sync'
import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'
import { archivePathOf, bindPublicArchiveRoutes } from './public-archive-route'

/**
 * A Next.js build registers a `'use cache'` function as a server reference, so whoever reaches it can call it with any
 * arguments: it takes a plain identifier and numbers, checks them first and derives the rest from the entity's own config.
 */
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** The public entities whose routes this process built, by slug: where a cached read finds the entity's config. */
const archiveEntities = new Map<string, EntityConfig>()

/** One page of an entity's published items in the plain listing's order (the page and the order are the cache key). */
export async function readArchivePage(entitySlug: string, page: number, sortBy: string, sortOrder: string): Promise<ListEntityPage | DeferredRead | null> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })

  if (typeof entitySlug !== 'string' || !IDENTIFIER.test(entitySlug) || !Number.isSafeInteger(page) || page < 1 || page > 99999 || typeof sortBy !== 'string' || !IDENTIFIER.test(sortBy)) return null
  const entity = archiveEntities.get(entitySlug)
  // Not an empty page: the entry would be cached under the key the page uses once it is registered. A throw is not cached.
  if (!entity) throw new Error(`[readArchivePage] no route of this process serves the archive of "${entitySlug}"`)
  if (entity.access?.public !== true) return null
  cacheTag(`entity:${entitySlug}`)

  let result: ListEntityPage | null
  try {
    result = await readAnonymous(entity, { page, search: '', sortBy, sortOrder: sortOrder === 'asc' ? 'asc' : 'desc' })
    if (!result) throw new Error(`[readArchivePage] the read of "${entitySlug}" was refused`)
  } catch (error) {
    // While building, a database that is not there yet is not a failed build: see lib/build-phase-read
    return deferWhileBuilding(error)
  }
  // The JSON the API sends (dates as strings), which is what a cache entry holds
  return JSON.parse(JSON.stringify(result))
}

const cached = bindPublicArchiveRoutes({
  read(config: EntityConfig, query: ArchiveQuery) {
    archiveEntities.set(config.slug, config)
    return readArchivePage(config.slug, query.page, query.sortBy, query.sortOrder)
  },
})

// The facade calls these when its module loads, so the entity is known before any request.
const registering = <R, A extends unknown[] = []>(make: (config: EntityConfig, ...rest: A) => R) => (config: EntityConfig, ...rest: A) => {
  archiveEntities.set(config.slug, config)
  return make(config, ...rest)
}

/**
 * The first page of the archive renders in place (lib/render-in-place): the layouts put no boundary around it, so a large page is
 * not moved into a hidden segment. It reads no request data and its address is one, so no address a visitor makes up is stored. Only
 * the page the host generates asks (`inPlace`, the second argument of its facade): a project's own page that calls the factory keeps its
 * boundary and registers itself, as the blog's pages do. The pages `<archive>/page/[page]` stay behind theirs: their addresses are
 * unbounded, and a not-found rendered in place would be stored on disk for each one. The search variant reads `searchParams`.
 * The host passes `true` as the second argument when `publicArchivesInPlace: true` is in app.config.ts when it is generated (`false` otherwise) (off by default: a
 * public layout that reads cookies or headers, or renders a client component that waits for the browser, needs the boundary).
 */
const inPlace = (config: EntityConfig, ...suffixes: string[]) => {
  const archive = archivePathOf(config)
  if (!archive) return
  for (const suffix of suffixes) renderInPlace(archive + suffix)
}
let warned = false
export const createPublicArchiveRoute = registering((config, asksInPlace?: boolean) => {
  if (asksInPlace) inPlace(config, '')
  else if (asksInPlace === false && !warned && process.env.NODE_ENV === 'development' && APP_CONFIG_MERGED.publicArchivesInPlace === true) {
    // only a generated page passes an explicit `false`: the generator reads the literal from the file, and a variable, a spread or an import it could not read leaves the archives behind their boundary
    warned = true
    console.warn('[nextspark] publicArchivesInPlace is true in the merged config but the generated archive pages do not ask for it: write it as the literal `publicArchivesInPlace: true` in config/app.config.ts and run `pnpm exec nextspark prepare`.')
  }
  return cached.createPublicArchiveRoute(config)
})
export const createPublicArchiveMetadata = registering(cached.createPublicArchiveMetadata)
export const createPublicArchiveSearchRoute = registering(cached.createPublicArchiveSearchRoute)
export const createPublicArchiveSearchMetadata = registering(cached.createPublicArchiveSearchMetadata)
export const createPublicArchivePageRoute = registering(cached.createPublicArchivePageRoute)
export const createPublicArchivePageMetadata = registering(cached.createPublicArchivePageMetadata)
export const createPublicArchiveStaticParams = registering(cached.createPublicArchiveStaticParams)
