'use client'

import { useQuery } from '@tanstack/react-query'
import { useAuth } from './useAuth'
import { useOptionalTeamContext } from '../contexts/TeamContext'
import { fetchWithTeam } from '../lib/api/entities'
import { hookError } from './hook-error'
import type { EntityConfig } from '../lib/entities/types'

export interface UseEntityQueryOptions {
  entityConfig: EntityConfig
  pageSize?: number
  /** 1-based page to request. Defaults to 1. */
  page?: number
  includeChildren?: boolean
  search?: string
  filters?: Record<string, unknown>
  sort?: { field: string; direction: 'asc' | 'desc' }
  enabled?: boolean
  staleTime?: number
  gcTime?: number
}

export interface EntityQueryResult {
  items: Record<string, unknown>[]
  total: number
  page: number
  totalPages: number
}

// Nothing is requested before the team is chosen (no TeamProvider above: nothing to wait for)
function useTeamReady() {
  return useOptionalTeamContext()?.isReady ?? true
}

export function useEntityQuery(options: UseEntityQueryOptions) {
  const {
    entityConfig,
    pageSize = 10,
    page = 1,
    includeChildren = false,
    search = '',
    filters = {},
    sort = null,
    enabled = true,
    staleTime = 1000 * 60 * 5, // 5 minutes default
    gcTime = 1000 * 60 * 60,    // 1 hour default
  } = options

  const { user } = useAuth()
  const teamReady = useTeamReady()

  // Get active team ID for query key scoping
  const activeTeamId = typeof window !== 'undefined'
    ? localStorage.getItem('activeTeamId')
    : null

  // Build query key with all params for proper cache invalidation
  // Including teamId ensures queries are properly scoped per team
  const queryKey = [
    'entity',
    entityConfig.slug,
    activeTeamId,
    {
      pageSize,
      page,
      includeChildren,
      search,
      filters,
      sort,
    },
  ]

  const query = useQuery<EntityQueryResult>({
    queryKey,
    queryFn: async () => {
      const queryParams: Record<string, string> = {
        limit: String(pageSize),
      }
      if (page > 1) queryParams.page = String(page)

      if (search) queryParams.search = search
      if (includeChildren) queryParams.child = 'all'
      if (sort) {
        queryParams.sortBy = sort.field
        queryParams.sortOrder = sort.direction
      }

      // Add filters
      Object.entries(filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          queryParams[key] = String(value)
        }
      })

      const params = new URLSearchParams(queryParams)
      const url = `/api/v1/${entityConfig.slug}?${params.toString()}`

      const response = await fetchWithTeam(url)

      if (!response.ok) {
        // Handle TEAM_CONTEXT_REQUIRED gracefully during initial load
        if (response.status === 400) {
          const errorData = await response.json().catch(() => ({}))
          if (errorData.code === 'TEAM_CONTEXT_REQUIRED') {
            console.warn('[useEntityQuery] Team context not ready yet, returning empty list')
            return { items: [], total: 0, page: 1, totalPages: 0 }
          }
        }
        throw hookError('ENTITY_LIST_FAILED', `Failed to fetch ${entityConfig.names.plural}`, { status: response.status, values: { entities: entityConfig.names.plural } })
      }

      const data = await response.json()

      const total = data.total || data.info?.total || 0
      return {
        items: data.items || data.data || data[entityConfig.slug] || [],
        total,
        page: data.page || data.info?.page || page,
        totalPages: Math.ceil(total / pageSize),
      }
    },
    // Keep the previous page visible while another page of the same list loads.
    // Any other change (search, filters, sort, ...) behaves as before.
    placeholderData: (previous, previousQuery) => {
      const sameList = (key: readonly unknown[]) => JSON.stringify(key.map((part) =>
        part && typeof part === 'object' && 'page' in part ? { ...part, page: 0 } : part))
      return previousQuery && sameList(previousQuery.queryKey) === sameList(queryKey) ? previous : undefined
    },
    enabled: enabled && !!user && teamReady,
    staleTime,
    gcTime,
  })

  return {
    ...query,
    // Held back until the team is chosen: report it as loading, not as an empty result
    isLoading: query.isLoading || (enabled && !!user && !teamReady),
    items: query.data?.items || [],
    total: query.data?.total || 0,
    totalPages: query.data?.totalPages || 1,
  }
}

// Hook for single entity
export function useEntityOne(
  entityConfig: EntityConfig,
  id: string,
  options: { includeChildren?: boolean; enabled?: boolean } = {}
) {
  const { user } = useAuth()
  const teamReady = useTeamReady()
  const { includeChildren = false, enabled = true } = options

  // Get active team ID for query key scoping
  const activeTeamId = typeof window !== 'undefined'
    ? localStorage.getItem('activeTeamId')
    : null

  // Including teamId ensures queries are properly scoped per team
  const queryKey = ['entity', entityConfig.slug, activeTeamId, id, { includeChildren }]

  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const params = includeChildren ? '?child=all' : ''
      const url = `/api/v1/${entityConfig.slug}/${id}${params}`

      const response = await fetchWithTeam(url)

      if (!response.ok) {
        if (response.status === 404) {
          throw hookError('ENTITY_NOT_FOUND', `${entityConfig.names.singular} not found`, { status: 404, values: { entity: entityConfig.names.singular } })
        }
        // Handle TEAM_CONTEXT_REQUIRED gracefully during initial load
        if (response.status === 400) {
          const errorData = await response.json().catch(() => ({}))
          if (errorData.code === 'TEAM_CONTEXT_REQUIRED') {
            console.warn('[useEntityOne] Team context not ready yet, returning null')
            return null
          }
        }
        throw hookError('ENTITY_FETCH_FAILED', `Failed to fetch ${entityConfig.names.singular}`, { status: response.status, values: { entity: entityConfig.names.singular } })
      }

      const data = await response.json()
      return data.data || data.item || data
    },
    enabled: enabled && !!user && teamReady && !!id,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 60,
  })

  // Held back until the team is chosen: report it as loading, not as a missing record
  return { ...query, isLoading: query.isLoading || (enabled && !!user && !!id && !teamReady) }
}
