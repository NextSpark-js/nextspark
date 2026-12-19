/**
 * Public Entity Grid
 *
 * The listing of a public entity's published items, rendered on the server (#724): a page of items is in the HTML the
 * server sends, as real links with title and excerpt, so a crawler or an AI engine that reads the HTML finds them, and
 * the component is not a client component and fetches nothing in the browser.
 *
 * Two ways to use it. With `page` (and no `searchParams`) it is one page of the plain listing: the pager links are the
 * paths `<archivePath>/page/N` and the read is the caller's (the archive routes pass a cached one), so the page can be
 * static. With `searchParams` it is the dynamic variant: search, sort, order and the list/grid view are query
 * parameters of `<archivePath>/page/search`, and the pager keeps them.
 */

import React from 'react'
import Link from 'next/link'
import { Search, SortAsc, SortDesc, Grid, List, ChevronDown } from 'lucide-react'
import { PublicEntityCard } from './PublicEntityCard'
import { notFound } from 'next/navigation'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Alert, AlertDescription } from '../../ui/alert'
import { listEntityRecords, SEARCHABLE_FIELDS, type ListEntityPage } from '../../../lib/api/entity/generic-handler'
import { resolveEntityFromUrl } from '../../../lib/api/entity/resolver'
import { getPublicLocale, getPublicTranslations } from '../../../lib/i18n/public-translations'
import type { EntityConfig, EntityField } from '../../../lib/entities/types'
import { anonymousHiddenFields } from '../../../lib/entities/field-access'
import { withBasePath } from '../../../lib/base-path'

interface PublicEntityGridProps {
  entityType: string
  entitySlug: string
  /** The entity's config (localized by the route); read from the registry by `entitySlug` when not given. */
  entityConfig?: EntityConfig
  /** Where the entity's items are served (`/blog`; '' at the site root), so a card links to the URL the item page answers (#573). */
  basePath?: string
  /** The query of the dynamic variant (search, sort, order, view, page); without it the grid is page `page` of the plain listing. */
  searchParams?: { [key: string]: string | string[] | undefined }
  /** The page of the plain listing (1 when not given); ignored with `searchParams`. */
  page?: number
  /** The archive's own path (`/blog`): the pager links of the plain listing are `<archivePath>/page/N` and the search controls go to `<archivePath>/page/search`. */
  archivePath?: string
  /** Where a page of items comes from: the visitor's anonymous read of the entity by default; the archive routes pass a cached one. */
  read?: (query: ArchiveQuery) => Promise<ListEntityPage | null>
  className?: string
  /** The creation and update date fields, labelled in the page's locale by the server route (#702); without it the sort list has no date options */
  timestampFields?: EntityField[]
  /** The entity's singular name in the page's locale, resolved by the server route (#702); shown on a card. */
  entityName?: string
}

/** Items per page of a public listing. */
const PAGE_SIZE = 12

/** What a page of the listing asks of its source. */
export interface ArchiveQuery {
  page: number
  search: string
  sortBy: string
  sortOrder: 'asc' | 'desc'
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? ''

/** Whether a visitor can search the entity: some default search field it declares is not withheld from them by `publicFields`. */
function visitorsCanSearch(config: EntityConfig): boolean {
  const hidden = anonymousHiddenFields(config)
  return hidden.size === 0 || SEARCHABLE_FIELDS.some(name => config.fields.some(field => field.name === name) && !hidden.has(name))
}

/** The anonymous read of `GET /api/v1/<entity>`: published items whose date has come, public fields only. */
export async function readAnonymous(config: EntityConfig, { page, search, sortBy, sortOrder }: ArchiveQuery): Promise<ListEntityPage | null> {
  const url = new URL('http://list/')
  url.searchParams.set('page', String(page))
  url.searchParams.set('limit', String(PAGE_SIZE))
  if (search && visitorsCanSearch(config)) url.searchParams.set('search', search)
  url.searchParams.set('sortBy', sortBy)
  url.searchParams.set('sortOrder', sortOrder)
  const result = await listEntityRecords({ entityConfig: config, entityName: config.slug, url, userId: null, teamId: null, isBypass: false })
  return 'meta' in result ? result : null
}

export async function PublicEntityGrid({ entitySlug, entityConfig, basePath, searchParams, page: pageProp, archivePath, read, className, timestampFields, entityName }: PublicEntityGridProps) {
  const [text, locale] = await Promise.all([getPublicTranslations('public.entities'), getPublicLocale()])
  const config = entityConfig ?? (await resolveEntityFromUrl(`/api/v1/${entitySlug}`)).entityConfig
  const plain = searchParams === undefined // one page of the plain listing: its pager links are paths

  const canSearch = !config || visitorsCanSearch(config)
  const searchTerm = canSearch ? first(searchParams?.search).trim() : ''
  const requestedPage = plain ? pageProp ?? 1 : Math.max(1, parseInt(first(searchParams?.page), 10) || 1)
  const viewMode = first(searchParams?.view) === 'list' ? 'list' : 'grid'
  const sortDirection = first(searchParams?.order) === 'asc' ? 'asc' : 'desc'

  // Sortable fields: the entity's own plus the implicit timestamps; a sort the list does not offer is ignored
  const hiddenFromVisitors = config ? anonymousHiddenFields(config) : new Set<string>()
  const configFields = config?.fields.filter(field => field.api?.sortable && field.display.showInList && !hiddenFromVisitors.has(field.name)) ?? []
  const sortableFields = [...configFields, ...(timestampFields ?? []).filter(field => !configFields.some(f => f.name === field.name))]
  const requestedSort = first(searchParams?.sort)
  const sortField = sortableFields.some(field => field.name === requestedSort) ? requestedSort : 'createdAt'

  const result = config ? await (read ?? ((query: ArchiveQuery) => readAnonymous(config, query)))({ page: requestedPage, search: searchTerm, sortBy: sortField, sortOrder: sortDirection }) : null
  if (!result) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{text('loadFailed')}</AlertDescription>
      </Alert>
    )
  }

  const { data, meta } = result
  // A page past the last one has no rows (and no count): it is not a page
  if (meta.page > 1 && data.length === 0) notFound()
  const page = meta.page // the read's own (capped) page, never the raw parameter
  const plural = config!.names.plural.toLowerCase()

  // The search, sort, order and view are served by the variant; the plain listing keeps the URL of its own pages
  const controlsPath = archivePath === undefined ? '' : `${archivePath}/page/search`
  /** The variant's URL with `change` applied; empty values, the defaults and page 1 stay out of it. */
  const href = (change: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams()
    const values: Record<string, string | number | undefined> = {
      search: searchTerm, sort: sortField === 'createdAt' ? undefined : sortField, order: sortDirection === 'asc' ? 'asc' : undefined,
      view: viewMode === 'list' ? 'list' : undefined, page: plain ? undefined : page, ...change,
    }
    for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '' && !(key === 'page' && value === 1)) next.set(key, String(value))
    const query = next.toString()
    return `${controlsPath}${query ? `?${query}` : controlsPath ? '' : '?'}`
  }
  /** The URL of page `number`: a path in the plain listing, a query of the variant otherwise. */
  const pageHref = (number: number) => (plain && archivePath !== undefined ? (number <= 1 ? archivePath || '/' : `${archivePath}/page/${number}`) : href({ page: number }))

  const gridClass = `grid gap-6 ${viewMode === 'grid' ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`
  const sortLabel = sortableFields.find(field => field.name === sortField)?.display.label ?? text('sortBy')

  return (
    <div className={`space-y-6 ${className ?? ''}`}>
      {/* Search, sort, order and view: a GET form and plain links to the variant */}
      <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
        {canSearch ? <form method="get" action={controlsPath && withBasePath(controlsPath)} role="search" className="flex flex-1 max-w-xl items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              type="search"
              name="search"
              defaultValue={searchTerm}
              aria-label={text('search')}
              placeholder={text('searchEntities', { entities: plural })}
              className="pl-10"
            />
          </div>
          {sortField !== 'createdAt' && <input type="hidden" name="sort" value={sortField} />}
          {sortDirection === 'asc' && <input type="hidden" name="order" value="asc" />}
          {viewMode === 'list' && <input type="hidden" name="view" value="list" />}
          <Button type="submit" variant="outline" size="sm" aria-label={text('search')}>
            <Search className="h-4 w-4" />
          </Button>
        </form> : <div className="flex-1" />}

        <div className="flex items-center gap-2">
          {sortableFields.length > 0 && (
            <details className="relative">
              <summary
                aria-label={text('sortBy')}
                className="flex h-9 w-[180px] cursor-pointer list-none items-center justify-between rounded-md border border-input bg-transparent px-3 text-sm shadow-xs [&::-webkit-details-marker]:hidden"
              >
                <span className="truncate">{sortLabel}</span>
                <ChevronDown className="h-4 w-4 opacity-50" />
              </summary>
              <div className="absolute z-10 mt-1 w-[180px] rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
                {sortableFields.map(field => (
                  <Link
                    key={field.name}
                    href={href({ sort: field.name === 'createdAt' ? undefined : field.name, page: undefined })}
                    prefetch={false}
                    rel="nofollow"
                    aria-current={field.name === sortField ? 'true' : undefined}
                    className="block rounded-sm px-2 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground aria-[current=true]:font-medium"
                  >
                    {field.display.label}
                  </Link>
                ))}
              </div>
            </details>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href={href({ order: sortDirection === 'asc' ? undefined : 'asc', page: undefined })} aria-label={text('sortBy')} prefetch={false} rel="nofollow">
              {sortDirection === 'asc' ? <SortAsc className="h-4 w-4" /> : <SortDesc className="h-4 w-4" />}
            </Link>
          </Button>
          <div className="flex border rounded-md">
            <Button asChild variant={viewMode === 'grid' ? 'default' : 'ghost'} size="sm" className="rounded-r-none">
              <Link href={href({ view: undefined, page: undefined })} aria-current={viewMode === 'grid' ? 'true' : undefined} prefetch={false} rel="nofollow">
                <Grid className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant={viewMode === 'list' ? 'default' : 'ghost'} size="sm" className="rounded-l-none">
              <Link href={href({ view: 'list', page: undefined })} aria-current={viewMode === 'list' ? 'true' : undefined} prefetch={false} rel="nofollow">
                <List className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {data.length > 0 && (
        <div className="text-sm text-muted-foreground">
          {text('showing', { shown: data.length, total: meta.total, entities: plural })}
        </div>
      )}

      {data.length > 0 ? (
        <div className={gridClass}>
          {(data as Record<string, unknown>[]).map(item => (
            <PublicEntityCard
              key={String(item.id)}
              entityConfig={config!}
              entitySlug={entitySlug}
              basePath={basePath}
              entityName={entityName}
              data={item}
              locale={locale}
              text={text as (key: string, values?: Record<string, string | number>) => string}
              className={viewMode === 'list' ? 'flex-row' : ''}
            />
          ))}
        </div>
      ) : (
        <div className="text-center py-12">
          <div className="text-muted-foreground text-lg mb-2">
            {text('noneFound', { entities: plural })}
          </div>
          {searchTerm && (
            <div className="text-sm text-muted-foreground">
              {text('tryAdjusting')}
            </div>
          )}
        </div>
      )}

      {/* Pagination: plain links, so every page is a URL a crawler follows */}
      {meta.totalPages > 1 && (
        <nav className="flex justify-center items-center gap-2">
          {meta.hasPrevPage
            ? <Button asChild variant="outline"><Link href={pageHref(page - 1)} rel="prev" prefetch={false}>{text('previous')}</Link></Button>
            : <Button asChild variant="outline" className="pointer-events-none opacity-50"><span aria-disabled="true">{text('previous')}</span></Button>}

          <div className="flex items-center gap-1">
            {Array.from({ length: Math.min(5, meta.totalPages) }, (_, i) => {
              const number = page <= 3 ? i + 1 : page - 2 + i
              if (number > meta.totalPages) return null
              return (
                <Button key={number} asChild variant={number === page ? 'default' : 'outline'} size="sm">
                  <Link href={pageHref(number)} prefetch={false} aria-current={number === page ? 'page' : undefined}>{number}</Link>
                </Button>
              )
            })}
          </div>

          {meta.hasNextPage
            ? <Button asChild variant="outline"><Link href={pageHref(page + 1)} rel="next" prefetch={false}>{text('next')}</Link></Button>
            : <Button asChild variant="outline" className="pointer-events-none opacity-50"><span aria-disabled="true">{text('next')}</span></Button>}
        </nav>
      )}
    </div>
  )
}
