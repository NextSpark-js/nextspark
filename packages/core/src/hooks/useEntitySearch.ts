'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useAuth } from './useAuth'
import { useOptionalPermission } from '../lib/permissions/hooks'
import type { Permission } from '../lib/permissions/types'
import { getEnabledEntities } from '../lib/entities/registry.client'
import type { EntityConfig } from '../lib/entities/types'
import { useLocalizedEntityConfigs } from './useEntityText'
import { useLocale, useTranslations } from 'next-intl'
import { entityNameInText } from '../lib/entities/entity-text'
import { isServedPath } from '../lib/config/build-features'
import { isSettingsPageEnabled } from '../lib/config/config-client'

export interface EntitySearchResult {
  id: string
  title: string
  description?: string
  entityType: string
  type: 'entity' | 'system'
  url: string
  /** Stable key of the group ('Navigation', 'Settings', 'Entities'), not shown; `categoryLabel` is the text */
  category?: string
  categoryLabel?: string
  priority?: 'low' | 'medium' | 'high'
  completed?: boolean
  icon?: string
}

interface EntitySearchHookResult {
  query: string
  setQuery: (query: string) => void
  results: EntitySearchResult[]
  isSearching: boolean
  clearSearch: () => void
  hasResults: boolean
  isEmpty: boolean
  availableEntities: EntityConfig[]
}

/**
 * Enhanced search hook that integrates with the Entity System
 * Supports automatic entity discovery and permission validation
 */
export function useEntitySearch(): EntitySearchHookResult {
  const [query, setQuery] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [results, setResults] = useState<EntitySearchResult[]>([])
  const { user } = useAuth()
  const canAccessBilling = useOptionalPermission('settings.billing' as Permission)

  // Get entities available to the user based on permissions and plan
  const [registryEntities, setAvailableEntities] = useState<EntityConfig[]>([])
  // In the active locale (#421)
  const availableEntities = useLocalizedEntityConfigs(registryEntities)
  const ui = useTranslations('entities.ui')
  const t = useTranslations('dashboard')
  const locale = useLocale()

  useEffect(() => {
    if (!user || !user.role) {
      setAvailableEntities([])
      return
    }

    try {
      // Get entities from client registry (populated by server component)
      const entities = getEnabledEntities().filter(entity =>
        entity.enabled &&
        entity.ui?.features?.searchable
      )
      setAvailableEntities(entities)
    } catch (error) {
      console.error('Error getting user entities for search:', error)
      setAvailableEntities([])
    }
  }, [user])

  // Generate system page results
  const systemResults = useMemo((): EntitySearchResult[] => {
    const categories = { Navigation: t('search.categories.navigation'), Settings: t('search.categories.settings') }
    const page = (id: string, url: string, category: 'Navigation' | 'Settings') => ({
      id,
      title: t(`search.pages.${id}.title`),
      description: t(`search.pages.${id}.description`),
      url,
      category,
      categoryLabel: categories[category],
    })
    const systemPages = [
      page('dashboard', '/dashboard', 'Navigation'),
      page('profile', '/dashboard/settings/profile', 'Settings'),
      page('security', '/dashboard/settings/security', 'Settings'),
      page('notifications', '/dashboard/settings/notifications', 'Settings'),
      page('billing', '/dashboard/settings/billing', 'Settings'),
    ]

    return systemPages.filter(page => isServedPath(page.url) && (page.category !== 'Settings' || isSettingsPageEnabled(page.id)) && (page.id !== 'billing' || canAccessBilling)).map(page => ({
      ...page,
      entityType: 'system',
      type: 'system' as const,
      priority: 'low' as const
    }))
  }, [canAccessBilling, t])

  // Generate entity results
  const entityResults = useMemo((): EntitySearchResult[] => {
    if (!availableEntities.length) return []

    return availableEntities.map(entity => ({
      id: `entity-${entity.slug}`,
      title: entity.names.singular,
      description: ui('manage', { entities: entityNameInText(entity.names.plural, locale) }),
      entityType: entity.slug,
      type: 'entity' as const,
      url: `/dashboard/${entity.slug}`,
      category: 'Entities',
      categoryLabel: t('search.categories.entities'),
      priority: 'medium' as const,
      icon: entity.icon.name || 'FileText',
    }))
  }, [availableEntities, ui, locale, t])

  // All searchable items
  const allSearchableItems = useMemo(() => {
    return [...entityResults, ...systemResults]
  }, [entityResults, systemResults])

  // Calculate relevance score for search result
  const getRelevanceScore = useCallback((item: EntitySearchResult, query: string): number => {
    let score = 0
    
    // Exact match in title
    if (item.title.toLowerCase() === query) score += 100
    
    // Title starts with query
    if (item.title.toLowerCase().startsWith(query)) score += 50
    
    // Title contains query
    if (item.title.toLowerCase().includes(query)) score += 25
    
    // Entity type exact match (e.g., searching "task" matches task entity)
    if (item.entityType.toLowerCase() === query) score += 80
    
    // Entity type contains query
    if (item.entityType.toLowerCase().includes(query)) score += 30
    
    // Description contains query
    if (item.description?.toLowerCase().includes(query)) score += 10
    
    // Category contains query
    if (item.categoryLabel?.toLowerCase().includes(query)) score += 5
    
    // Boost entity results over system results
    if (item.type === 'entity') score += 5
    
    return score
  }, [])

  // Enhanced search function with entity-specific logic
  const performSearch = useCallback((searchQuery: string): EntitySearchResult[] => {
    if (!searchQuery.trim()) return []

    const lowercaseQuery = searchQuery.toLowerCase()
    
    return allSearchableItems
      .filter(item => {
        // Basic text matching
        const titleMatch = item.title.toLowerCase().includes(lowercaseQuery)
        const descriptionMatch = item.description?.toLowerCase().includes(lowercaseQuery)
        const categoryMatch = item.categoryLabel?.toLowerCase().includes(lowercaseQuery)
        const entityTypeMatch = item.entityType.toLowerCase().includes(lowercaseQuery)
        
        return titleMatch || descriptionMatch || categoryMatch || entityTypeMatch
      })
      .sort((a, b) => {
        // Calculate relevance scores
        const aScore = getRelevanceScore(a, lowercaseQuery)
        const bScore = getRelevanceScore(b, lowercaseQuery)
        
        if (aScore !== bScore) {
          return bScore - aScore
        }
        
        // Prioritize entities over system pages
        if (a.type === 'entity' && b.type === 'system') return -1
        if (a.type === 'system' && b.type === 'entity') return 1
        
        // Sort by priority
        const priorityOrder = { high: 3, medium: 2, low: 1 }
        const aPriority = priorityOrder[a.priority || 'low']
        const bPriority = priorityOrder[b.priority || 'low']
        
        if (aPriority !== bPriority) {
          return bPriority - aPriority
        }
        
        return a.title.localeCompare(b.title)
      })
      .slice(0, 12) // Show up to 12 results
  }, [allSearchableItems, getRelevanceScore])

  // Perform search with debouncing
  useEffect(() => {
    if (!user) {
      setResults(prev => (prev.length ? [] : prev)) // the same array when already empty: no render, so no loop
      return
    }

    const trimmedQuery = query.trim()
    
    if (trimmedQuery.length === 0) {
      setResults(prev => (prev.length ? [] : prev))
      setIsSearching(false)
      return
    }

    if (trimmedQuery.length < 2) {
      setResults(prev => (prev.length ? [] : prev))
      setIsSearching(false)
      return
    }

    setIsSearching(true)

    // Debounce search
    const searchTimeout = setTimeout(() => {
      try {
        const searchResults = performSearch(trimmedQuery)
        setResults(searchResults)
      } catch (error) {
        console.error('Error performing search:', error)
        setResults([])
      } finally {
        setIsSearching(false)
      }
    }, 150)

    return () => clearTimeout(searchTimeout)
  }, [query, user, performSearch])

  const clearSearch = useCallback(() => {
    setQuery('')
    setResults([])
    setIsSearching(false)
  }, [])

  return {
    query,
    setQuery,
    results,
    isSearching,
    clearSearch,
    hasResults: results.length > 0,
    isEmpty: query.trim().length === 0,
    availableEntities
  }
}