/**
 * Public Entity Grid
 * 
 * Generic grid component for displaying public entities in a website-friendly layout.
 * Handles loading, pagination, and responsive grid display.
 */

'use client'

import { useTranslations } from 'next-intl'
import React, { useState, useEffect, useMemo } from 'react'
import { PublicEntityCard } from './PublicEntityCard'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Skeleton } from '../../ui/skeleton'
import { Alert, AlertDescription } from '../../ui/alert'
import { Search, SortAsc, SortDesc, Grid, List } from 'lucide-react'
import { withBasePath } from '../../../lib/base-path'
import { getAllEntityConfigs } from '../../../lib/entities/registry.client'
import type { EntityConfig } from '../../../lib/entities/types'
import type { EntityListResponse } from '../../../lib/api/entities'
import { SYSTEM_TIMESTAMP_FIELDS } from '../../../lib/entities/system-fields'

interface PublicEntityGridProps {
  entityType: string
  entitySlug: string
  /** Where the entity's items are served (`/blog`; '' at the site root), so a card links to the URL the item page answers (#573). */
  basePath?: string
  searchParams: { [key: string]: string | string[] | undefined }
  className?: string
  /** The entity's singular name in the page's locale, resolved by the server route (#702); shown on a card. */
  entityName?: string
  /** The sort labels of the implicit timestamp fields in the page's locale, by field name (#702). */
  sortLabels?: Record<string, string>
}

export function PublicEntityGrid({ entityType, entitySlug, basePath, searchParams, className, entityName, sortLabels }: PublicEntityGridProps) {
  const text = useTranslations('public.entities')
  const [data, setData] = useState<EntityListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState(searchParams.search as string || '')
  const [sortField, setSortField] = useState(searchParams.sort as string || 'createdAt')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(
    (searchParams.order as string) === 'asc' ? 'asc' : 'desc'
  )
  const [currentPage, setCurrentPage] = useState(parseInt(searchParams.page as string) || 1)
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [entityConfig, setEntityConfig] = useState<EntityConfig | null>(null)

  const pageSize = 12 // Public pages typically show more items

  // Load entity configuration from client registry
  useEffect(() => {
    try {
      const configs = getAllEntityConfigs()
      const config = configs.find(c => c.slug === entitySlug)
      setEntityConfig(config || null)
    } catch {
      // no config: the cards fall back to the item's own fields (this log was dropped to pay for #573's bytes on /blog)
    }
  }, [entitySlug])

  // Get sortable fields from entity config, including implicit system timestamp fields
  const sortableFields = useMemo(() => {
    const configFields = entityConfig?.fields.filter(field =>
      field.api?.sortable && field.display.showInList
    ) || []

    // Add implicit timestamp fields that are always sortable (if not already in config)
    const implicitFields = SYSTEM_TIMESTAMP_FIELDS.filter(field =>
      !configFields.some(f => f.name === field.name)
    )

    return [...configFields, ...implicitFields]
  }, [entityConfig])

  // Load data
  useEffect(() => {
    const loadData = async () => {
      try {
        setLoading(true)
        setError(null)

        // A public page reads what a visitor reads, signed in or not: no session cookie and no team, because with a
        // session the API asks for a team and answers 400 TEAM_CONTEXT_REQUIRED (#570)
        const response = await fetch(
          withBasePath(`/api/v1/${entityType}?page=${currentPage}&limit=${pageSize}`),
          { credentials: 'omit' }
        )
        if (!response.ok) throw new Error(text('loadFailed'))
        const result: EntityListResponse = await response.json()
        setData(result)
      } catch (err) {
        console.error('Error loading public entities:', err)
        setError(err instanceof Error ? err.message : text('loadFailed'))
      } finally {
        setLoading(false)
      }
    }

    loadData()
  }, [entityType, currentPage]) // the request carries no search or sort, so changing them asks for nothing again (#573)

  // Handle search
  const handleSearch = (value: string) => {
    setSearchTerm(value)
    setCurrentPage(1) // Reset to first page on search
  }

  // Handle sort change
  // const handleSortChange = (field: string) => {
  //   if (field === sortField) {
  //     setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc')
  //   } else {
  //     setSortField(field)
  //     setSortDirection('desc')
  //   }
  //   setCurrentPage(1)
  // }

  // Handle page change
  const handlePageChange = (page: number) => {
    setCurrentPage(page)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {error}
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <div className={`space-y-6 ${className}`}>
      {/* Search and Filters */}
      <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={entityConfig ? text('searchEntities', { entities: entityConfig.names.plural.toLowerCase() }) : text('search')}
            value={searchTerm}
            onChange={(e) => handleSearch(e.target.value)}
            className="pl-10"
          />
        </div>

        <div className="flex items-center gap-2">
          {/* Sort Dropdown */}
          {sortableFields.length > 0 && (
            <Select value={sortField} onValueChange={setSortField}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder={text('sortBy')} />
              </SelectTrigger>
              <SelectContent>
                {sortableFields.map((field) => (
                  <SelectItem key={field.name} value={field.name}>
                    {sortLabels?.[field.name] ?? field.display.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {/* Sort Direction */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc')}
          >
            {sortDirection === 'asc' ? <SortAsc className="h-4 w-4" /> : <SortDesc className="h-4 w-4" />}
          </Button>

          {/* View Mode Toggle */}
          <div className="flex border rounded-md">
            <Button
              variant={viewMode === 'grid' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('grid')}
              className="rounded-r-none"
            >
              <Grid className="h-4 w-4" />
            </Button>
            <Button
              variant={viewMode === 'list' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('list')}
              className="rounded-l-none"
            >
              <List className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Results Count */}
      {data && data.info && entityConfig && (
        <div className="text-sm text-muted-foreground">
          {text('showing', { shown: data.data.length, total: data.info.total, entities: entityConfig.names.plural.toLowerCase() })}
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className={`grid gap-6 ${viewMode === 'grid' ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
          {Array.from({ length: pageSize }).map((_, i) => (
            <Skeleton key={i} className="h-48 w-full" />
          ))}
        </div>
      )}

      {/* Data Grid */}
      {data && data.data.length > 0 && (
        <div className={`grid gap-6 ${viewMode === 'grid' ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
          {data.data.map((item) => (
            <PublicEntityCard
              key={item.id}
              entityConfig={entityConfig}
              entitySlug={entitySlug}
              basePath={basePath}
              entityName={entityName}
              data={item}
              className={viewMode === 'list' ? 'flex-row' : ''}
            />
          ))}
        </div>
      )}

      {/* Empty State */}
      {data && data.data.length === 0 && entityConfig && (
        <div className="text-center py-12">
          <div className="text-muted-foreground text-lg mb-2">
            {text('noneFound', { entities: entityConfig.names.plural.toLowerCase() })}
          </div>
          {searchTerm && (
            <div className="text-sm text-muted-foreground">
              {text('tryAdjusting')}
            </div>
          )}
        </div>
      )}

      {/* Pagination */}
      {data && data.info && data.info.totalPages > 1 && (
        <div className="flex justify-center items-center gap-2">
          <Button
            variant="outline"
            disabled={!data.info.hasPrevPage}
            onClick={() => handlePageChange(currentPage - 1)}
          >
            {text('previous')}
          </Button>
          
          <div className="flex items-center gap-1">
            {Array.from({ length: Math.min(5, data.info.totalPages) }, (_, i) => {
              const page = currentPage <= 3 ? i + 1 : currentPage - 2 + i
              if (page > data.info.totalPages) return null
              
              return (
                <Button
                  key={page}
                  variant={page === currentPage ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => handlePageChange(page)}
                >
                  {page}
                </Button>
              )
            })}
          </div>

          <Button
            variant="outline"
            disabled={!data.info.hasNextPage}
            onClick={() => handlePageChange(currentPage + 1)}
          >
            {text('next')}
          </Button>
        </div>
      )}
    </div>
  )
}