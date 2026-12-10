/**
 * The public archive page of an entity, for the generated host (#203).
 *
 * A builder entity with a basePath and an archive page gets `(public)<basePath>`; a public entity with an
 * archive page and no builder basePath gets `(public)/<entity>` at any depth (`[[...rest]]`, as the catch-all served it), or at
 * `(public)/<entity>` only when a project or plugin page is a dynamic route under that URL (#540).
 * See public-item-route.tsx for how these routes are made.
 */

import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { PublicEntityGrid } from '@nextsparkjs/core/components/public/entities/PublicEntityGrid'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { SYSTEM_TIMESTAMP_FIELDS } from '@nextsparkjs/core/lib/entities/system-fields'
import { getPublicLocale, getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { entityNameInText, localizeEntityConfig, localizeEntityField, type EntityTextTranslator } from '@nextsparkjs/core/lib/entities/entity-text'

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>

/**
 * The grid reads the search parameters (page, sort, filter), which Next.js counts as request data: behind its own
 * boundary the heading renders with the static shell and the grid streams in, and a navigation to the archive
 * does not wait for them.
 */
async function ArchiveGrid({ config, searchParams }: { config: EntityConfig; searchParams: SearchParams }) {
  const base = config.access?.basePath ?? config.builder?.public?.basePath
  const basePath = base === '/' ? '' : base // the item's URL is `${basePath}/<slug>`
  // The grid reads no entity config in the browser on a public page: what it shows of the entity's catalog (the name on
  // a card, the sort labels) is resolved here, in the locale the page renders in, and passed as props (#702).
  const [translations, locale] = await Promise.all([getPublicTranslations(), getPublicLocale()])
  const t = translations as unknown as EntityTextTranslator
  const localized = localizeEntityConfig(config, t)
  const sortLabels = Object.fromEntries(
    SYSTEM_TIMESTAMP_FIELDS.map(field => [field.name, localizeEntityField(t, config.slug, field).display.label]),
  )
  return (
    <PublicEntityGrid
      entityType={config.slug}
      entitySlug={config.slug}
      basePath={basePath}
      searchParams={await searchParams}
      entityName={localized.names.singular.charAt(0).toLocaleUpperCase(locale) + localized.names.singular.slice(1)}
      sortLabels={sortLabels}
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

/** @param config - the entity's config (`access.public: true` and `ui.public.hasArchivePage` decide whether the archive is served) */
export function createPublicArchiveRoute(config: EntityConfig) {
  return function PublicArchiveRoute({ searchParams }: { searchParams: SearchParams }) {
    if (config.access?.public !== true) notFound()
    if (!config.ui?.public?.hasArchivePage) notFound()
    // An archive at the entity's own path (no basePath) is served only for an enabled entity
    const hasBasePath = Boolean(config.access?.basePath ?? config.builder?.public?.basePath)
    if (!hasBasePath && !config.enabled) notFound()
    return (
      <div className="container mx-auto px-4 py-8" data-cy="public-archive-page">
        <ArchiveHeading config={config} />

        <Suspense fallback={null}>
          <ArchiveGrid config={config} searchParams={searchParams} />
        </Suspense>
      </div>
    )
  }
}

/** `generateMetadata` of an entity's archive page. */
export function createPublicArchiveMetadata(config: EntityConfig) {
  return async function generatePublicArchiveMetadata(): Promise<Metadata> {
    // The archive is served at the entity's basePath, or at /<slug> without one (see the host's entity routes)
    const path = config.access?.basePath ?? config.builder?.public?.basePath ?? `/${config.slug}`
    const { name, intro } = await archiveTexts(config)
    return pageMetadata({
      title: name,
      description: intro,
      path,
    })
  }
}
