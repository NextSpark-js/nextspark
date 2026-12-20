'use client'

/**
 * useUrlFilters Hook
 *
 * Bidirectional synchronization between filter state and URL query parameters.
 * Supports search (debounced), multiSelect, numberRange, dateRange, and singleSelect filters.
 *
 * @example
 * const { filters, setFilter, clearAllFilters } = useUrlFilters({
 *   search: { type: 'search', urlParam: 'search' },
 *   status: { type: 'multiSelect', urlParam: 'status' },
 *   amount: { type: 'numberRange', urlParam: 'amount_min', urlParamMax: 'amount_max' },
 * })
 *
 * // Use in components
 * <SearchInput value={filters.search} onChange={(e) => setFilter('search', e.target.value)} />
 * <MultiSelectFilter values={filters.status} onChange={(v) => setFilter('status', v)} />
 */

import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useDebounce } from './useDebounce'
import type {
  FilterSchema,
  FilterValues,
  UseUrlFiltersOptions,
  UseUrlFiltersReturn,
} from './useUrlFilters.types'
import {
  parseFiltersFromUrl,
  serializeFiltersToUrl,
  getDefaultFilterValues,
  countActiveFilters,
  buildFilterUrl as buildUrl,
} from './useUrlFilters.utils'

// ============================================================================
// Hook Implementation
// ============================================================================

export function useUrlFilters<S extends FilterSchema>(
  schema: S,
  options: UseUrlFiltersOptions = {}
): UseUrlFiltersReturn<S> {
  const {
    debounceMs = 300,
    scroll = false,
  } = options

  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  // Track schema keys to detect changes and manage URL update eligibility
  const schemaKeys = useMemo(() => Object.keys(schema).sort().join(','), [schema])
  const prevSchemaKeysRef = useRef<string>(schemaKeys)

  // Track if user has interacted with filters (only then should we update URL)
  const hasUserInteracted = useRef(false)

  // The queries this hook wrote with router.replace and the router has not handed back yet. What comes back is the
  // echo of a write, and the state is already ahead of it: the filter cleared, or the character typed, since then
  // (#664). Only a query that is not in this list comes from outside (back and forward) and replaces the state.
  const pendingWrites = useRef<string[]>([])

  // Initialize state from URL
  const [filters, setFiltersState] = useState<FilterValues<S>>(() =>
    parseFiltersFromUrl(schema, searchParams)
  )

  // Debounce filters for URL update
  const debouncedFilters = useDebounce(filters, debounceMs)

  // Re-parse from URL when schema changes (new fields added)
  // This handles the case where entityConfig loads async and adds new filter fields
  useEffect(() => {
    if (prevSchemaKeysRef.current !== schemaKeys) {
      // Schema changed - re-parse from URL to pick up new fields
      setFiltersState(parseFiltersFromUrl(schema, searchParams))
      prevSchemaKeysRef.current = schemaKeys
    }
  }, [schemaKeys, schema, searchParams])

  // Update URL when debounced filters change (only after user interaction)
  // The debounced value this last ran for: the effect also re-runs when the router answers (new searchParams), and
  // then the debounced filters are older than the state, so it writes only for a new one
  const writtenFilters = useRef(debouncedFilters)
  useEffect(() => {
    // Skip if user hasn't interacted with filters yet
    // This prevents clearing URL params on initial load
    if (!hasUserInteracted.current || writtenFilters.current === debouncedFilters) {
      return
    }
    writtenFilters.current = debouncedFilters

    const newParams = serializeFiltersToUrl(schema, debouncedFilters)
    // Compared with what the URL will hold once the router answers: the last write in flight, else the URL now. A
    // filter cleared back to the URL's value while the write that set it is still in flight must still be written
    if (newParams !== (pendingWrites.current.at(-1) ?? searchParams.toString())) {
      pendingWrites.current.push(newParams)
      router.replace(`${pathname}${newParams ? `?${newParams}` : ''}`, { scroll })
    }
  }, [debouncedFilters, pathname, router, schema, scroll, searchParams])

  // Sync state from URL when searchParams change (browser back/forward)
  // NOTE: This effect should ONLY run when searchParams changes, not when filters change
  // Otherwise it would reset user-set filters before URL is updated
  const prevSearchParamsRef = useRef(searchParams.toString())
  useEffect(() => {
    const currentSearchParams = searchParams.toString()

    // Only sync from URL when searchParams actually changed
    if (prevSearchParamsRef.current === currentSearchParams) return
    prevSearchParamsRef.current = currentSearchParams

    // The router handing back one of our own writes (and every write before it): the state is ahead of it
    const written = pendingWrites.current.indexOf(currentSearchParams)
    if (written >= 0) {
      pendingWrites.current.splice(0, written + 1)
      return
    }

    // Not ours: back/forward or a link. Adopt it; the write effect finds the URL already equal and writes nothing
    pendingWrites.current = []
    setFiltersState(parseFiltersFromUrl(schema, searchParams))
  }, [searchParams, schema])

  // Set a single filter value
  const setFilter = useCallback(<K extends keyof S>(
    key: K,
    value: FilterValues<S>[K]
  ) => {
    hasUserInteracted.current = true
    setFiltersState(prev => ({ ...prev, [key]: value }))
  }, [])

  // Set multiple filter values at once
  const setFilters = useCallback((values: Partial<FilterValues<S>>) => {
    hasUserInteracted.current = true
    setFiltersState(prev => ({ ...prev, ...values }))
  }, [])

  // Clear a single filter to default value
  const clearFilter = useCallback((key: keyof S) => {
    hasUserInteracted.current = true
    const defaults = getDefaultFilterValues(schema)
    setFiltersState(prev => ({
      ...prev,
      [key]: defaults[key as string] as FilterValues<S>[typeof key],
    }))
  }, [schema])

  // Clear all filters to default values
  const clearAllFilters = useCallback(() => {
    hasUserInteracted.current = true
    setFiltersState(getDefaultFilterValues(schema) as FilterValues<S>)
  }, [schema])

  // Check if any filter is active
  const hasActiveFilters = useMemo(
    () => countActiveFilters(schema, filters) > 0,
    [schema, filters]
  )

  // Count active filters
  const activeFilterCount = useMemo(
    () => countActiveFilters(schema, filters),
    [schema, filters]
  )

  // Build URL with current filters + optional overrides
  const buildFilterUrl = useCallback(
    (baseUrl: string, overrides?: Partial<FilterValues<S>>) =>
      buildUrl(baseUrl, schema, filters, overrides),
    [filters, schema]
  )

  // Cleanup refs on unmount to prevent stale state if component remounts
  useEffect(() => {
    return () => {
      hasUserInteracted.current = false
    }
  }, [])

  return {
    filters,
    setFilter,
    setFilters,
    clearFilter,
    clearAllFilters,
    hasActiveFilters,
    activeFilterCount,
    buildFilterUrl,
  }
}

// Re-export types for convenience (named exports required in client boundary)
export type {
  FilterType,
  NumberRange,
  DateRange,
  FilterDefinition,
  FilterSchema,
  FilterValueType,
  FilterValues,
  UseUrlFiltersOptions,
  UseUrlFiltersReturn,
  EntityFiltersReturn,
} from './useUrlFilters.types'
export {
  parseFiltersFromUrl,
  serializeFiltersToUrl,
  getDefaultFilterValues,
  countActiveFilters,
  hasActiveFilters,
  buildFilterUrl,
} from './useUrlFilters.utils'
