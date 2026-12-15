/**
 * The public archive page of an entity, for the generated host (#203).
 *
 * The archive is paginated by path (#724): `<archive>` is page 1, `<archive>/page/N` is page N (a page past the last
 * one is a 404, and `/page/1` is page 1 with the archive as its canonical), and `<archive>/page/search` is the dynamic
 * variant that search, sort, order and the list/grid view are query parameters of (noindex, canonical to the archive).
 * The plain pages read through a source: the database on a host that revalidates, a `'use cache'` read on a Cache
 * Components host (public-archive-route.cc), so they are static and their items are in the HTML the server sends.
 *
 * A builder entity with a basePath and an archive page gets `(public)<basePath>`; a public entity with an
 * archive page and no builder basePath gets `(public)/<entity>` at any depth (`[[...rest]]`, as the catch-all served it), or at
 * `(public)/<entity>` only when a project or plugin page is a dynamic route under that URL (#540).
 * See public-item-route.tsx for how these routes are made.
 */

import { Suspense, type ReactNode } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { PublicEntityGrid, readAnonymous, type ArchiveQuery } from '@nextsparkjs/core/components/public/entities/PublicEntityGrid'
import type { ListEntityPage } from '@nextsparkjs/core/lib/api/entity/generic-handler'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { SYSTEM_TIMESTAMP_FIELDS } from '@nextsparkjs/core/lib/entities/system-fields'
import { getPublicLocale, getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { inBuildPhase, readOrDefer, warnDeferredRead, type DeferredRead } from '@nextsparkjs/core/lib/build-phase-read'
import { entityNameInText, localizeEntityConfig, localizeEntityField, type EntityTextTranslator } from '@nextsparkjs/core/lib/entities/entity-text'

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>
type PageParams = Promise<{ page: string }>

/** Where a page of the plain listing is read from (an anonymous visitor's read, the database or a cache). */
export interface ArchiveSource {
  read(config: EntityConfig, query: ArchiveQuery): Promise<ListEntityPage | DeferredRead | null>
}

const databaseSource: ArchiveSource = { read: readAnonymous }

/** The source of a route, with its failed reads left for request time while building (#724). */
const deferring = (source: ArchiveSource, config: EntityConfig) => ({
  read: (_config: EntityConfig, query: ArchiveQuery) => readOrDefer<ListEntityPage>(archivePathOf(config) || '/', () => source.read(config, query)),
})

/** Pages the host prerenders at most; the others are rendered on first request. */
const MAX_STATIC_PAGES = 100

/** A page number in a URL: `1` to `99999`, no sign, no leading zero. */
const parsePage = (value: string) => (/^[1-9]\d{0,4}$/.test(value) ? Number(value) : null)

/** Where the entity's archive is served (`/blog`, or `/<slug>` without a base path). */
export const archivePathOf = (config: EntityConfig) => {
  const path = config.access?.basePath ?? config.builder?.public?.basePath ?? `/${config.slug}`
  return path === '/' ? '' : path
}

/**
 * The grid of a page. The plain listing (`searchParams` omitted) reads page `page` through the source; the variant
 * reads the search parameters, which Next.js counts as request data, so it renders behind its own boundary.
 */
async function ArchiveGrid({ config, source, page, searchParams }: { config: EntityConfig; source: ArchiveSource; page?: number; searchParams?: SearchParams }) {
  const base = config.access?.basePath ?? config.builder?.public?.basePath
  const basePath = base === '/' ? '' : base // the item's URL is `${basePath}/<slug>`
  // What the grid shows of the entity's catalog (the name on a card, the labels of the date fields) is resolved here, in the locale the page renders in, and passed as props (#702).
  const [translations, locale] = await Promise.all([getPublicTranslations(), getPublicLocale()])
  const t = translations as unknown as EntityTextTranslator
  const localized = localizeEntityConfig(config, t)
  const timestampFields = SYSTEM_TIMESTAMP_FIELDS.map(field => localizeEntityField(t, config.slug, field))
  return (
    <PublicEntityGrid
      entityType={config.slug}
      entitySlug={config.slug}
      entityConfig={localized}
      basePath={basePath}
      archivePath={archivePathOf(config)}
      page={page}
      searchParams={searchParams && (await searchParams)}
      read={searchParams ? undefined : query => deferring(source, config).read(config, query)}
      entityName={localized.names.singular.charAt(0).toLocaleUpperCase(locale) + localized.names.singular.slice(1)}
      timestampFields={timestampFields}
    />
  )
}

/**
 * The plural name of the entity as the catalog has it (`<slug>.entity.plural`, #680), and the line under the title, in
 * the locale the public pages render in; the config's own name stays the fallback of an entity without a catalog.
 */
async function archiveTexts(config: EntityConfig) {
  const [t, locale] = await Promise.all([getPublicTranslations(), getPublicLocale()])
  const name = localizeEntityConfig(config, t as unknown as EntityTextTranslator).names.plural
  return { name, intro: t('public.route.browseAll', { entities: entityNameInText(name, locale) }) }
}

/** The title and the line under it; async, so the route itself keeps its synchronous guards. */
async function ArchiveHeading({ config }: { config: EntityConfig }) {
  const { name, intro } = await archiveTexts(config)
  return (
    <div className="mb-8">
      <h1 className="text-4xl font-bold text-foreground mb-4">{name}</h1>
      <p className="text-lg text-muted-foreground">{intro}</p>
    </div>
  )
}

/** The guards every archive page has: the entity serves a public archive. */
function guard(config: EntityConfig) {
  if (config.access?.public !== true) notFound()
  if (!config.ui?.public?.hasArchivePage) notFound()
  // An archive at the entity's own path (no basePath) is served only for an enabled entity
  const hasBasePath = Boolean(config.access?.basePath ?? config.builder?.public?.basePath)
  if (!hasBasePath && !config.enabled) notFound()
}

/**
 * The page: the heading and the grid (called, not rendered, so the page's own element is the container). The grid of the
 * variant reads request data, so it streams behind a boundary; the plain pages add none of their own. On a Cache
 * Components host the layouts add none either for them (public-archive-route.cc registers them with `renderInPlace`), so a
 * large page is not moved into a hidden segment: its items are where this page puts them. With `publicArchivesInPlace:
 * false` the layouts wrap the page in theirs, and React moves the content of a boundary over 12.8 kB into a hidden segment.
 */
function frame(config: EntityConfig, children: ReactNode, streamed = false) {
  return (
    <div className="container mx-auto px-4 py-8" data-cy="public-archive-page">
      <ArchiveHeading config={config} />

      {streamed ? <Suspense fallback={null}>{children}</Suspense> : children}
    </div>
  )
}

/**
 * The routes of an archive over a source.
 * @param source - where the plain listing's pages are read from
 */
export function bindPublicArchiveRoutes(source: ArchiveSource) {
  /** @param config - the entity's config (`access.public: true` and `ui.public.hasArchivePage` decide whether the archive is served) */
  function createPublicArchiveRoute(config: EntityConfig) {
    return function PublicArchiveRoute() {
      guard(config)
      return frame(config, <ArchiveGrid config={config} source={source} page={1} />)
    }
  }

  /** `generateMetadata` of an entity's archive page. */
  function createPublicArchiveMetadata(config: EntityConfig) {
    return async function generatePublicArchiveMetadata(): Promise<Metadata> {
      const { name, intro } = await archiveTexts(config)
      return pageMetadata({ title: name, description: intro, path: archivePathOf(config) || '/' })
    }
  }

  /** `<archive>/page/search`: the dynamic variant (search, sort, order, view as query parameters); its own route, so it needs no static params. */
  function createPublicArchiveSearchRoute(config: EntityConfig) {
    return function PublicArchiveSearchRoute({ searchParams }: { searchParams: SearchParams }) {
      guard(config)
      return frame(config, <ArchiveGrid config={config} source={source} searchParams={searchParams} />, true)
    }
  }

  /** The variant is a view of the archive: its canonical is the archive, and it is not indexed. */
  function createPublicArchiveSearchMetadata(config: EntityConfig) {
    return async function generatePublicArchiveSearchMetadata(): Promise<Metadata> {
      const { name, intro } = await archiveTexts(config)
      return { ...pageMetadata({ title: name, description: intro, path: archivePathOf(config) || '/' }), robots: { index: false, follow: true } }
    }
  }

  /** `<archive>/page/[page]`: page N of the plain listing. */
  function createPublicArchivePageRoute(config: EntityConfig) {
    return async function PublicArchivePageRoute({ params }: { params: PageParams }) {
      guard(config)
      const { page } = await params
      const number = parsePage(page)
      if (!number) notFound()
      return frame(config, <ArchiveGrid config={config} source={source} page={number} />)
    }
  }

  function createPublicArchivePageMetadata(config: EntityConfig) {
    return async function generatePublicArchivePageMetadata({ params }: { params: PageParams }): Promise<Metadata> {
      const { page } = await params
      const { name, intro } = await archiveTexts(config)
      const path = archivePathOf(config)
      const number = parsePage(page)
      if (!number) return { robots: { index: false } }
      if (number === 1) return pageMetadata({ title: name, description: intro, path: path || '/' })
      return pageMetadata({ title: `${name} - ${number}`, description: intro, path: `${path}/page/${number}` })
    }
  }

  /** The pages that exist now, so the host prerenders them (page 1 is always listed: a route without a param cannot be prerendered). */
  function createPublicArchiveStaticParams(config: EntityConfig) {
    return async function generateStaticParams() {
      try {
        const first = await source.read(config, { page: 1, search: '', sortBy: 'createdAt', sortOrder: 'desc' })
        // With a persistent cache handler the marker of a failed read comes back here, and the pages then read the stored entry
        if (first && 'deferredRead' in first) warnDeferredRead(archivePathOf(config) || '/', first.deferredRead)
        const last = Math.min((first && 'meta' in first ? first.meta.totalPages : 1) ?? 1, MAX_STATIC_PAGES)
        return Array.from({ length: Math.max(1, last) }, (_, i) => ({ page: String(i + 1) }))
      } catch (error) {
        // No database while building: page 1 is prerendered as a page that waits for a request (readOrDefer)
        if (inBuildPhase()) warnDeferredRead(archivePathOf(config) || '/', error)
        return [{ page: '1' }]
      }
    }
  }

  return { createPublicArchiveRoute, createPublicArchiveMetadata, createPublicArchiveSearchRoute, createPublicArchiveSearchMetadata, createPublicArchivePageRoute, createPublicArchivePageMetadata, createPublicArchiveStaticParams }
}

const bound = bindPublicArchiveRoutes(databaseSource)
export const createPublicArchiveRoute = bound.createPublicArchiveRoute
export const createPublicArchiveMetadata = bound.createPublicArchiveMetadata
export const createPublicArchiveSearchRoute = bound.createPublicArchiveSearchRoute
export const createPublicArchiveSearchMetadata = bound.createPublicArchiveSearchMetadata
export const createPublicArchivePageRoute = bound.createPublicArchivePageRoute
export const createPublicArchivePageMetadata = bound.createPublicArchivePageMetadata
export const createPublicArchiveStaticParams = bound.createPublicArchiveStaticParams
