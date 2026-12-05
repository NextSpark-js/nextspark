/**
 * Entity List Wrapper
 *
 * High-level wrapper that converts entityType string to entityConfig
 * and handles data loading logic.
 *
 * Uses EntityTable for rendering with advanced features:
 * - Row click navigation
 * - Quick actions on hover
 * - Dropdown menu with configurable actions
 * - Pagination with page size selector
 * - Bulk actions with floating bar
 * - URL-synchronized filters (search + configurable field filters)
 *
 * Refactored to use useEntityConfig hook for better performance and consistency
 */

'use client'

import { useLocale, useTranslations } from 'next-intl'
import { entityNameInText } from '../../../lib/entities/entity-text'
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, Loader2 } from 'lucide-react'
import { EntityTable } from '../EntityTable'
import { EntityBulkActions } from '../EntityBulkActions'
import { Alert, AlertDescription } from '../../ui/alert'
import { Button } from '../../ui/button'
import { SkeletonEntityList } from '../../ui/skeleton-list'
import { SearchInput } from '../../shared/SearchInput'
import { MultiSelectFilter } from '../../shared/MultiSelectFilter'
import { useEntityConfig } from '../../../hooks/useEntityConfig'
import { useAuth } from '../../../hooks/useAuth'
import { useUrlFilters, type FilterSchema, type EntityFiltersReturn } from '../../../hooks/useUrlFilters'
import { listEntityData, deleteEntityData, duplicateEntityData, entityMutations } from '../../../lib/api/entities'
import { useTeam } from '../../../hooks/useTeam'
import { usePermission } from '../../../lib/permissions/hooks'
import type { Permission } from '../../../lib/permissions/types'
import { sel } from '../../../lib/test'
import { toast } from 'sonner'
import { listPageSize } from '../../../lib/api/pagination'
import type { EntityListFirstPage } from '../../../lib/api/entity/list-first-page'

/** The server-read first pages this document has shown, by key: one seen again comes from the router cache (back/forward). */
const usedFirstPages = new Set<string>()

export interface EntityListWrapperProps {
  entityType: string
  className?: string
  headerActions?: React.ReactNode // Additional actions to display in the header
  /** The first page the list route read on the server for a document request (#574): shown instead of requested again. */
  initialPage?: EntityListFirstPage | null
  /** Heading and skeleton only, requesting nothing: what the list route shows while its server read streams in. */
  placeholder?: boolean
}

export function EntityListWrapper({
  entityType,
  className,
  headerActions,
  initialPage,
  placeholder
}: EntityListWrapperProps) {
  const text = useTranslations('entities.wrapper')
  const ui = useTranslations('entities.ui')
  const locale = useLocale()
  // Nothing is requested while there is no user: during a sign-out the session store empties before the page is left,
  // and a load started then is answered with a 401.
  const { user } = useAuth()
  const signedIn = Boolean(user)
  const router = useRouter()

  // Use the new centralized hook for entity configuration
  const { config: entityConfig, isLoading, error: configError } = useEntityConfig(entityType, { eager: true })

  // Get current team for relation resolution
  // The list is requested once the team is chosen: before that the request carries no team (400) or a stale one (403)
  const { teamId, isReady: teamReady } = useTeam()

  // Check permissions
  const canCreate = usePermission(`${entityType}.create` as Permission)

  // Generate filter schema dynamically from entityConfig
  const filterSchema = useMemo(() => {
    const schema: FilterSchema = {
      search: { type: 'search', urlParam: 'search' } as const
    }

    // Add filters from entity config
    entityConfig?.ui.dashboard.filters?.forEach(filterConfig => {
      if (filterConfig.type === 'multiSelect' || filterConfig.type === 'singleSelect') {
        schema[filterConfig.field] = {
          type: filterConfig.type,
          urlParam: filterConfig.urlParam || filterConfig.field
        }
      }
      // Future: handle dateRange and numberRange filters
    })

    return schema
  }, [entityConfig?.ui.dashboard.filters])

  // Use URL-synchronized filters with dynamic schema
  // EntityFiltersReturn provides documented type interface for runtime-built schemas
  // The 'as unknown as' is required because TypeScript cannot verify runtime-built schema types
  const { filters, setFilter } = useUrlFilters(filterSchema) as unknown as EntityFiltersReturn

  // The server's first page, once: the route reads it only for a document request (never for a client navigation or a
  // prefetch), and a page this document already showed comes back only from the router cache, possibly old
  const [firstPage] = useState(() => (initialPage && !usedFirstPages.has(initialPage.key) ? initialPage : null))
  useEffect(() => { if (firstPage) usedFirstPages.add(firstPage.key) }, [firstPage])

  // Data loading states
  const [data, setData] = useState<Record<string, unknown>[]>(firstPage?.data ?? [])
  const [isInitialLoad, setIsInitialLoad] = useState(!firstPage) // Only true for first load
  const [isSearching, setIsSearching] = useState(false) // Subtle indicator for search
  const [dataError, setDataError] = useState<string | null>(null)

  // Pager and order (#642): the API reads one page at a time, whatever the rows the entity has
  const [page, setPage] = useState(1)
  const [chosenPageSize, setChosenPageSize] = useState<number | null>(null)
  const pageSize = chosenPageSize ?? listPageSize(entityConfig?.ui.dashboard.pageSize)
  const [total, setTotal] = useState(firstPage?.total ?? 0)
  const [sort, setSort] = useState<{ field: string; direction: 'asc' | 'desc' } | null>(null)

  // Selection state for bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  // Build API filters from URL filter state
  const buildApiFilters = useCallback(() => {
    const apiFilters: Record<string, string> = {}

    // Add search filter
    if (filters.search && typeof filters.search === 'string' && filters.search.trim()) {
      apiFilters.search = filters.search
    }

    // Add field filters from entity config
    entityConfig?.ui.dashboard.filters?.forEach(filterConfig => {
      const value = filters[filterConfig.field]
      if (Array.isArray(value) && value.length > 0) {
        // Join array values with comma for API
        apiFilters[filterConfig.field] = value.join(',')
      } else if (typeof value === 'string' && value) {
        apiFilters[filterConfig.field] = value
      }
    })

    return apiFilters
  }, [filters, entityConfig?.ui.dashboard.filters])

  // Entity mutations seen when the rows were requested: the list Next keeps hidden is not unmounted, and when it is
  // shown again (this effect runs again) it loads only if something was created, edited or deleted meanwhile
  const loadedAtMutationRef = useRef(entityMutations)
  // The last request sent: a slower answer to an earlier one (quick clicks on the pager, the order or the search) is dropped (#642)
  const lastRequestRef = useRef(0)

  // Load entity data function
  const loadData = useCallback(async (isInitial = false) => {
    if (!entityConfig) return
    if (!entityConfig.enabled) {
      setDataError(`Entity "${entityType}" is disabled`)
      return
    }

    loadedAtMutationRef.current = entityMutations
    const request = ++lastRequestRef.current
    try {
      // Only show skeleton on initial load, not on filter changes
      if (isInitial) {
        setIsInitialLoad(true)
      } else {
        setIsSearching(true)
      }
      setDataError(null)

      const apiFilters = buildApiFilters()
      if (process.env.NODE_ENV === 'development') console.log(`[EntityListWrapper] Loading data for "${entityType}" (filters:`, apiFilters, ')')

      const result = await listEntityData(entityType, {
        page,
        limit: pageSize,
        includeMeta: true,
        ...(sort && { sortBy: sort.field, sortOrder: sort.direction }),
        ...(Object.keys(apiFilters).length > 0 && { filters: apiFilters })
      })

      if (process.env.NODE_ENV === 'development') console.log(`[EntityListWrapper] Loaded ${result.data.length} items for "${entityType}"`)
      if (request !== lastRequestRef.current) return
      setData(result.data as Record<string, unknown>[])
      const loadedTotal = result.info?.total ?? result.data.length
      setTotal(loadedTotal)
      setDataError(null)
      // The last row of the last page was deleted: that page is gone, show the new last one
      if (result.data.length === 0 && page > 1 && loadedTotal > 0) setPage(Math.ceil(loadedTotal / pageSize))
    } catch (err) {
      if (request !== lastRequestRef.current) return
      console.error(`[EntityListWrapper] Error loading data for "${entityType}":`, err)
      setDataError(text('errorLoading', { message: err instanceof Error ? err.message : text('unknownError') }))
      setData([])
    } finally {
      if (request === lastRequestRef.current) {
        setIsInitialLoad(false)
        setIsSearching(false)
      }
    }
  }, [entityConfig, entityType, buildApiFilters, text, page, pageSize, sort])

  // Track previous filters and schema to detect changes
  const filtersKey = JSON.stringify(filters)
  // What the rows are asked for: the filters, the page, its size and the order
  const queryKey = `${filtersKey}|${page}|${pageSize}|${sort?.field}|${sort?.direction}`
  const prevFiltersKeyRef = useRef<string>('')
  const hasLoadedRef = useRef(false)

  // Track schema changes to handle race condition
  const schemaKeysForSync = useMemo(
    () => Object.keys(filterSchema).sort().join(','),
    [filterSchema]
  )
  const prevSchemaKeysRef = useRef<string>(schemaKeysForSync)

  // Check if filters are synced with URL params
  // This prevents loading with stale filters during the schema expansion race condition
  const filtersMatchUrl = useMemo(() => {
    if (typeof window === 'undefined') return true

    // If schema just changed, wait for useUrlFilters to re-parse
    // This gives time for the filter state to update
    if (schemaKeysForSync !== prevSchemaKeysRef.current) {
      prevSchemaKeysRef.current = schemaKeysForSync
      return false // Wait for next render
    }

    // Once the rows have loaded, a filter the URL has and the state lacks is the user's change on its way to the URL
    // (the hook writes it after a debounce), not a sync still pending (#664)
    if (hasLoadedRef.current) return true

    const urlParams = new URLSearchParams(window.location.search)

    // Check each filter field defined in entity config
    for (const filterConfig of entityConfig?.ui.dashboard.filters || []) {
      const urlValue = urlParams.get(filterConfig.field)
      const filterValue = filters[filterConfig.field]

      // If URL has a value but filter state doesn't, filters aren't synced yet
      if (urlValue && (!filterValue || (Array.isArray(filterValue) && filterValue.length === 0))) {
        return false
      }
    }
    return true
  }, [filters, entityConfig?.ui.dashboard.filters, schemaKeysForSync])

  // Load data when config is ready AND filters are synced with URL
  useEffect(() => {
    if (!entityConfig?.slug || !signedIn || !teamReady || placeholder) return

    // Wait for filters to sync with URL params before loading
    if (!filtersMatchUrl) return

    const isInitial = !hasLoadedRef.current
    const filtersChanged = prevFiltersKeyRef.current !== queryKey
    // A new search or filter starts again at the first page: the page it was on may not exist in the new rows
    if (!isInitial && page !== 1 && !prevFiltersKeyRef.current.startsWith(`${filtersKey}|`)) {
      setPage(1)
      return
    }

    const changedMeanwhile = loadedAtMutationRef.current !== entityMutations

    // Load on initial render, when filters change, or when an entity changed while the list was away
    if (isInitial || filtersChanged || changedMeanwhile) {
      prevFiltersKeyRef.current = queryKey
      hasLoadedRef.current = true
      // The server's first page is this load when it was read in the team this page acts in; another team's is not shown
      if (isInitial && firstPage && firstPage.teamId === teamId) return
      loadData(isInitial)
    }
  }, [entityConfig?.slug, queryKey, filtersKey, page, filtersMatchUrl, loadData, signedIn, teamReady, firstPage, teamId, placeholder])

  // Handle search input change
  const handleSearch = useCallback((query: string) => {
    setFilter('search', query)
  }, [setFilter])

  // Handle single item delete - deletes item and reloads data
  const handleDelete = useCallback(async (id: string) => {
    try {
      await deleteEntityData(entityType, id)
      toast.success(text('deleted', { entity: entityConfig?.names.singular || text('item') }))
      // Clear selection if deleted item was selected
      setSelectedIds(prev => {
        const newSet = new Set(prev)
        newSet.delete(id)
        return newSet
      })
      // Reload data after delete (preserving current filters)
      await loadData(false)
    } catch (err) {
      console.error(`[EntityListWrapper] Error deleting ${entityType}:`, err)
      toast.error(text('deleteError', { message: err instanceof Error ? err.message : text('unknownError') }))
      throw err
    }
  }, [entityType, entityConfig?.names.singular, loadData, text])

  // Handle bulk delete
  const handleBulkDelete = useCallback(async (ids: string[]) => {
    try {
      // Delete all selected items
      await Promise.all(ids.map(id => deleteEntityData(entityType, id)))
      toast.success(text('deletedMany', { count: ids.length, entities: ids.length === 1 ? entityConfig?.names.singular || text('itemLower') : entityConfig?.names.plural || text('itemsLower') }))
      // Reload data after delete (preserving current filters)
      await loadData(false)
    } catch (err) {
      console.error(`[EntityListWrapper] Error bulk deleting ${entityType}:`, err)
      toast.error(text('deleteError', { message: err instanceof Error ? err.message : text('unknownError') }))
      throw err
    }
  }, [entityType, entityConfig?.names.singular, entityConfig?.names.plural, loadData, text])

  const handleDuplicate = useCallback(async (id: string) => {
    try {
      const created = await duplicateEntityData(entityType, id)
      toast.success(text('duplicated', { entity: entityConfig?.names.singular || text('item') }))
      await loadData(false)

      const newId = (created as Record<string, unknown>)?.id
      if (newId) {
        router.push(`/dashboard/${entityType}/${newId}/edit`)
      }
    } catch (err) {
      console.error(`[EntityListWrapper] Error duplicating ${entityType}:`, err)
      toast.error(text('duplicateError', { message: err instanceof Error ? err.message : text('unknownError') }))
      throw err
    }
  }, [entityType, entityConfig?.names.singular, loadData, router, text])

  // Handle select all (for bulk actions bar)
  const handleSelectAll = useCallback(() => {
    const allIds = new Set(data.map(item => String(item.id)))
    setSelectedIds(allIds)
  }, [data])

  // Handle clear selection
  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set())
  }, [])

  // Get item name for confirmations
  const getItemName = useCallback((item: Record<string, unknown>): string => {
    return String(item.name || item.title || item.id)
  }, [])

  if (isLoading) {
    return <SkeletonEntityList />
  }

  if (configError || !entityConfig) {
    return (
      <Alert>
        <AlertDescription>
          {configError || text('configError', { entity: entityType })}
        </AlertDescription>
      </Alert>
    )
  }

  // Show data error if present
  if (dataError) {
    return (
      <Alert>
        <AlertDescription>
          {dataError}
        </AlertDescription>
      </Alert>
    )
  }

  // Check if bulk operations are enabled
  const bulkOperationsEnabled = entityConfig.ui.features.bulkOperations
  const enableSearch = entityConfig.ui.features.searchable
  const enableFilters = entityConfig.ui.features.filterable && entityConfig.ui.dashboard.filters?.length

  // Get search value from filters (with proper type handling)
  const searchValue = typeof filters.search === 'string' ? filters.search : ''

  return (
    <div className="p-6 space-y-6" data-cy={sel('entities.list.container', { slug: entityConfig.slug })}>
      {/* Row 1: Title + Create button */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight" data-cy={sel('entities.page.title', { slug: entityConfig.slug })}>
            {entityConfig.names.plural}
          </h1>
          <p className="text-muted-foreground">
            {ui('manage', { entities: entityNameInText(entityConfig.names.plural, locale) })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {headerActions}
          {canCreate && (
            <Button asChild data-cy={sel('entities.list.addButton', { slug: entityConfig.slug })}>
              <Link href={`/dashboard/${entityConfig.slug}/create`}>
                <Plus className="h-4 w-4 mr-2" />
                {ui('add', { entity: entityConfig.names.singular })}
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* Row 2: Search + Filters */}
      {(enableSearch || enableFilters) && (
        <div className="flex flex-col sm:flex-row gap-3 items-center flex-wrap">
          {enableSearch && (
            <SearchInput
              placeholder={ui('searchEntities', { entities: entityNameInText(entityConfig.names.plural, locale) })}
              value={searchValue}
              onChange={(e) => handleSearch(e.target.value)}
              containerClassName="flex-1 max-w-md"
              data-cy={sel('entities.list.search.container', { slug: entityConfig.slug })}
            />
          )}

          {/* Dynamic filters from entity config */}
          {enableFilters && entityConfig.ui.dashboard.filters?.map(filterConfig => {
            const field = entityConfig.fields.find(f => f.name === filterConfig.field)
            if (!field?.options) return null

            const filterValues = filters[filterConfig.field]
            const values = Array.isArray(filterValues) ? filterValues : []

            return (
              <MultiSelectFilter
                key={filterConfig.field}
                label={filterConfig.label || field.display.label}
                options={field.options.map(opt => ({
                  value: String(opt.value),
                  label: opt.label
                }))}
                values={values}
                onChange={(newValues) => setFilter(filterConfig.field, newValues)}
                data-cy={sel('entities.list.filters.trigger', { slug: entityConfig.slug, field: filterConfig.field })}
              />
            )
          })}

          {/* Subtle loading indicator during search/filter */}
          {isSearching && (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          )}
        </div>
      )}

      {/* Row 3: Data Table */}
      <EntityTable
        entityConfig={entityConfig}
        data={data as Array<{ id: string }>}
        // The server's rows show only once this page's team is known and is the one they were read in (another team's: the
        // effect requests this team's), so rows of another team are never committed. No team is known on the server or while
        // hydrating (TeamProvider chooses it in an effect, after the session store's pending server snapshot), so the HTML
        // and its hydration keep the skeleton for rows, whose date cells are formatted in the time zone of whoever renders
        loading={isInitialLoad || (data.length > 0 && data === firstPage?.data && firstPage.teamId !== teamId)}
        selectable={bulkOperationsEnabled}
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        enableSearch={false}
        searchQuery={searchValue}
        onSearch={handleSearch}
        onDelete={handleDelete}
        onDuplicate={entityConfig.builder ? handleDuplicate : undefined}
        getItemName={getItemName}
        className={className}
        teamId={teamId}
        useDefaultActions={true}
        showHeader={false}
        currentSort={sort ?? undefined}
        onSort={(field, direction) => { setSort({ field, direction }); setPage(1) }}
        pagination={{
          pageSize,
          currentPage: page,
          totalItems: total,
          onPageChange: setPage,
          onPageSizeChange: (size) => { setChosenPageSize(size); setPage(1) },
          showPageSizeSelector: true,
          pageSizeOptions: [...new Set([10, 20, 50, 100, pageSize])].sort((a, b) => a - b),
        }}
      />

      {/* Floating Bulk Actions Bar */}
      {bulkOperationsEnabled && (
        <EntityBulkActions
          entitySlug={entityConfig.slug}
          selectedIds={selectedIds}
          onClearSelection={handleClearSelection}
          config={{
            enableSelectAll: true,
            totalItems: data.length,
            onSelectAll: handleSelectAll,
            enableDelete: true,
            onDelete: handleBulkDelete,
            itemLabel: entityConfig.names.singular,
            itemLabelPlural: entityConfig.names.plural,
          }}
        />
      )}
    </div>
  )
}
