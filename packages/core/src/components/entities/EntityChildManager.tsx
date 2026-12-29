/**
 * Universal Child Entity Manager Component
 * 
 * Provides comprehensive management interface for child entities including
 * inline creation, editing, and advanced relationship management.
 */

'use client'

import { useLocale, useTranslations } from 'next-intl'
import { entityNameInText } from '../../lib/entities/entity-text'
import React, { useState, useCallback, useMemo } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'
import { Alert, AlertDescription } from '../ui/alert'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { 
  Plus, 
  Edit, 
  Trash2, 
  MoreHorizontal,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Copy,
  AlertCircle,
  Loader2
} from 'lucide-react'
import type { EntityConfig, ChildEntityDefinition } from '../../lib/entities/types'
import { EntityFieldRenderer } from './EntityFieldRenderer'
import { EntityForm } from './EntityForm'
import { hookErrorMessage } from '../../hooks/hook-error-message'
import { sel } from '../../lib/test'

export interface EntityChildManagerProps {
  parentEntityConfig: EntityConfig
  parentEntityId: string
  childEntityName: string
  childEntityConfig: ChildEntityDefinition
  childData: Record<string, unknown>[]
  onChildAdd?: (data: Record<string, unknown>) => Promise<string | void>
  onChildUpdate?: (id: string, data: Record<string, unknown>) => Promise<string | void>
  onChildDelete?: (id: string) => Promise<void>
  onRefresh?: () => void | Promise<void>
  isLoading?: boolean
  error?: string | null
  enableInlineEditing?: boolean
  enableReordering?: boolean
  enableBulkOperations?: boolean
  maxItems?: number
  className?: string
  /**
   * Optional custom form component to replace the default EntityForm
   * Useful for theme-level customizations (e.g., OAuth integration for social platforms)
   *
   * Component receives same props as EntityForm:
   * - entityConfig, initialData, mode, onSubmit, onCancel, isLoading, error, onRefresh
   *
   * `onSubmit` closes the dialog once the record is saved. When it is not, it rejects and `error` holds the message.
   */
  customFormComponent?: React.ComponentType<any>
}

/** One object for every render: a new one would look like new data to a form that reads `initialData` in an effect */
const NO_DATA: Record<string, unknown> = {}

interface ChildFormState {
  isOpen: boolean
  mode: 'create' | 'edit'
  item: Record<string, unknown> | null
  index?: number
}


export function EntityChildManager({
  parentEntityConfig,
  childEntityName,
  childEntityConfig,
  childData = [],
  onChildAdd,
  onChildUpdate,
  onChildDelete,
  onRefresh,
  isLoading = false,
  error = null,
  maxItems,
  className,
  customFormComponent,
}: EntityChildManagerProps) {
  const text = useTranslations('entities.childManager')
  const errorTexts = useTranslations('entities')
  const tStatus = useTranslations('common.status')
  const locale = useLocale()
  // Debug logging
  if (process.env.NODE_ENV === 'development') console.log(`[EntityChildManager] childEntityName: ${childEntityName}`)
  if (process.env.NODE_ENV === 'development') console.log(`[EntityChildManager] customFormComponent:`, customFormComponent)
  if (process.env.NODE_ENV === 'development') console.log(`[EntityChildManager] customFormComponent type:`, typeof customFormComponent)

  const [formState, setFormState] = useState<ChildFormState>({
    isOpen: false,
    mode: 'create',
    item: null,
  })
  
  // Loading states
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [submissionMode, setSubmissionMode] = useState<'create' | 'edit'>('create')
  const [deletingItems, setDeletingItems] = useState<Set<string>>(new Set())
  
  // Transition effects for recently modified items
  const [recentlyModified, setRecentlyModified] = useState<Set<string>>(new Set())
  
  // Delete confirmation state
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    isOpen: boolean
    item: Record<string, unknown> | null
  }>({ isOpen: false, item: null })
  
  const [sortField, setSortField] = useState<string>('')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')

  // Helper function to add transition effect
  const addTransitionEffect = useCallback((itemId: string) => {
    setRecentlyModified(prev => new Set(prev).add(itemId))
    
    // Remove the effect after 2 seconds
    setTimeout(() => {
      setRecentlyModified(prev => {
        const newSet = new Set(prev)
        newSet.delete(itemId)
        return newSet
      })
    }, 2000)
  }, [])

  // Get visible fields for this child entity
  const visibleFields = useMemo(() => {
    return childEntityConfig.fields
      .map(field => ({
        ...field,
        api: {
          searchable: false,
          sortable: true,
          readOnly: false,
        },
        display: field.display || {
          label: field.name,
          description: `${field.name} field`,
          showInList: true,
          showInDetail: true,
          showInForm: true,
          order: 1,
        },
      }))
      .filter(field => field.display?.showInList !== false)
      .sort((a, b) => (a.display?.order || 0) - (b.display?.order || 0))
  }, [childEntityConfig.fields])

  // Sort child data
  const sortedChildData = useMemo(() => {
    if (!sortField) return childData
    
    const sorted = [...childData].sort((a, b) => {
      const aValue = a[sortField] as string | number
      const bValue = b[sortField] as string | number
      
      if (aValue < bValue) return sortDirection === 'asc' ? -1 : 1
      if (aValue > bValue) return sortDirection === 'asc' ? 1 : -1
      return 0
    })
    
    return sorted
  }, [childData, sortField, sortDirection])

  // Handle sort
  const handleSort = useCallback((field: string) => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc')
    } else {
      setSortField(field)
      setSortDirection('asc')
    }
  }, [sortField])

  // Get sort icon
  const getSortIcon = useCallback((field: string) => {
    if (sortField !== field) return <ArrowUpDown className="ml-1 h-3 w-3" />
    return sortDirection === 'asc' 
      ? <ArrowUp className="ml-1 h-3 w-3" /> 
      : <ArrowDown className="ml-1 h-3 w-3" />
  }, [sortField, sortDirection])

  // Handle create
  const handleCreate = useCallback(() => {
    setSubmitError(null)
    setDeleteError(null)
    setFormState({
      isOpen: true,
      mode: 'create',
      item: null,
    })
  }, [])

  // Handle edit
  const handleEdit = useCallback((item: Record<string, unknown>, index: number) => {
    setSubmitError(null)
    setDeleteError(null)
    setFormState({
      isOpen: true,
      mode: 'edit',
      item,
      index,
    })
  }, [])

  // Handle form submit
  const handleFormSubmit = useCallback(async (data: Record<string, unknown>) => {
    const currentMode = formState.mode
    setSubmissionMode(currentMode)
    setSubmitError(null)
    setIsSubmitting(true)
    
    try {
      let resultId: string | undefined
      
      if (currentMode === 'create') {
        const result = await onChildAdd?.(data)
        resultId = typeof result === 'string' ? result : undefined
        if (resultId) {
          addTransitionEffect(resultId)
        }
      } else if (currentMode === 'edit' && formState.item) {
        const itemId = String(formState.item.id)
        await onChildUpdate?.(itemId, data)
        addTransitionEffect(itemId)
      }
      // Only once it is saved: a failed save keeps the dialog open with what was typed
      setFormState({ isOpen: false, mode: 'create', item: null })
    } catch (error) {
      console.error('Child entity operation failed:', error)
      setSubmitError(hookErrorMessage(error, errorTexts))
      throw error
    } finally {
      setIsSubmitting(false)
    }
  }, [formState, onChildAdd, onChildUpdate, addTransitionEffect, errorTexts])

  // Handle delete click - show confirmation modal
  const handleDelete = useCallback((item: Record<string, unknown>) => {
    setDeleteConfirmation({ isOpen: true, item })
  }, [])
  
  // Handle confirmed delete
  const handleConfirmedDelete = useCallback(async () => {
    const { item } = deleteConfirmation
    if (!onChildDelete || !item) return
    
    const itemId = String(item.id)
    
    // Close confirmation modal and start loading
    setDeleteConfirmation({ isOpen: false, item: null })
    setDeleteError(null)
    setDeletingItems(prev => new Set(prev).add(itemId))
    
    try {
      await onChildDelete(itemId)
    } catch (error) {
      console.error('Delete failed:', error)
      setDeleteError(hookErrorMessage(error, errorTexts))
    } finally {
      setDeletingItems(prev => {
        const newSet = new Set(prev)
        newSet.delete(itemId)
        return newSet
      })
    }
  }, [deleteConfirmation, onChildDelete, errorTexts])
  
  // Handle delete cancellation
  const handleCancelDelete = useCallback(() => {
    setDeleteConfirmation({ isOpen: false, item: null })
  }, [])

  // Handle form cancel
  const handleFormCancel = useCallback(() => {
    if (isSubmitting) return // the answer of the save is shown in the dialog
    setFormState({ isOpen: false, mode: 'create', item: null })
  }, [isSubmitting])

  // Check if at max items
  const isAtMaxItems = maxItems ? childData.length >= maxItems : false

  // Create child entity config for form
  const childEntityFormConfig = useMemo(() => ({
    name: childEntityName,
    slug: childEntityName, // Use same as name for child entities
    displayName: childEntityConfig.display.title.slice(0, -1), // Remove 's' from plural
    pluralName: childEntityConfig.display.title,
    icon: parentEntityConfig.icon, // Use parent icon
    public: false, // Child entities are not public
    hasArchivePage: false, // Child entities don't have archive pages
    hasSinglePage: false, // Child entities don't have single pages
    features: {
      enabled: true,
      showInMenu: false,
      searchable: false,
      allowSearch: false,
      hasExternalAPI: false,
      supportsMetas: false,
      sortable: true,
      filterable: false,
      supportsBulkOperations: false,
      supportsImportExport: false,
    },
    fields: childEntityConfig.fields.map(field => ({
      ...field,
      api: {
        searchable: false,
        sortable: true,
        readOnly: false,
      },
      display: field.display || {
        label: field.name,
        description: `${field.name} field`,
        showInList: true,
        showInDetail: true,
        showInForm: true,
        order: 1,
      },
    })),
    permissions: {
      actions: [
        { action: 'create', label: text('create'), roles: ['owner', 'admin', 'member'] },
        { action: 'read', label: text('view'), roles: ['owner', 'admin', 'member', 'viewer'] },
        { action: 'list', label: text('list'), roles: ['owner', 'admin', 'member', 'viewer'] },
        { action: 'update', label: text('edit'), roles: ['owner', 'admin', 'member'] },
        { action: 'delete', label: text('delete'), roles: ['owner', 'admin'], dangerous: true },
      ],
    },
    planLimits: {
      availableInPlans: ['free', 'starter', 'premium'],
      limits: {
        free: { maxRecords: 'unlimited' },
        starter: { maxRecords: 'unlimited' },
        premium: { maxRecords: 'unlimited' },
      },
    },
    routes: {
      list: '',
      detail: '',
      create: '',
      edit: '',
    },
    hooks: {
      beforeCreate: [],
      afterCreate: [],
      beforeUpdate: [],
      afterUpdate: [],
      beforeDelete: [],
      afterDelete: [],
    },
    database: {
      tableName: '',
      primaryKey: 'id',
      timestamps: true,
      softDelete: false,
    },
    api: {
      apiPath: '',
      enabled: false,
      rateLimit: { requests: 100, windowMs: 60000 },
    },
  }), [childEntityName, childEntityConfig, parentEntityConfig.icon, text])

  if (isLoading) {
    return (
      <div className={`space-y-4 ${className || ''}`}>
        <div className="flex items-center justify-center p-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground mr-2" />
          <span className="text-muted-foreground">{tStatus('loading')}</span>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`space-y-4 ${className || ''}`}
      data-cy={sel('entities.childEntity.container', { parentSlug: parentEntityConfig.slug, childName: childEntityName })}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h3 className="text-lg font-medium">{childEntityConfig.display.title}</h3>
          {childEntityConfig.display.description && (
            <p className="text-sm text-muted-foreground">
              {childEntityConfig.display.description}
            </p>
          )}
        </div>
        
        <div className="flex items-center gap-2">
          {childData.length > 0 && (
            <Badge variant="outline">
              {childData.length}
              {maxItems && ` / ${maxItems}`}
            </Badge>
          )}
          
          {onChildAdd && !isAtMaxItems && (
            <Button
              size="sm"
              onClick={handleCreate}
              data-cy={sel('entities.childEntity.addButton', { parentSlug: parentEntityConfig.slug, childName: childEntityName })}
            >
              <Plus className="mr-2 h-4 w-4" />
              {text('add', { entity: childEntityConfig.display.title.slice(0, -1) })}
            </Button>
          )}
        </div>
      </div>

      {/* Loading indicator */}
      {isSubmitting && (
        <Alert>
          <Loader2 className="h-4 w-4 animate-spin" />
          <AlertDescription>
            {text(submissionMode === 'create' ? 'creating' : 'updating', { entity: entityNameInText(childEntityConfig.display.title.slice(0, -1), locale) })}
          </AlertDescription>
        </Alert>
      )}

      {/* Error message */}
      {(error || deleteError) && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error || deleteError}</AlertDescription>
        </Alert>
      )}

      {/* Max items warning */}
      {isAtMaxItems && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {text('maxReached', { entities: entityNameInText(childEntityConfig.display.title, locale), max: maxItems ?? '' })}
          </AlertDescription>
        </Alert>
      )}

      {/* Child items */}
      {sortedChildData.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12">
            {React.createElement(parentEntityConfig.icon, { 
              className: "h-12 w-12 text-muted-foreground/50 mb-4" 
            })}
            <h4 className="font-medium mb-2">
              {text('emptyTitle', { entities: entityNameInText(childEntityConfig.display.title, locale) })}
            </h4>
            <p className="text-sm text-muted-foreground text-center mb-4">
              {text('emptyDescription', { parent: entityNameInText(parentEntityConfig.names.singular, locale), entities: entityNameInText(childEntityConfig.display.title, locale) })}
            </p>
            {onChildAdd && !isAtMaxItems && (
              <Button onClick={handleCreate} variant="outline">
                <Plus className="mr-2 h-4 w-4" />
                {text('addFirst', { entity: childEntityConfig.display.title.slice(0, -1) })}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {childEntityConfig.display.mode === 'table' ? (
            // Table view
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="border-b bg-muted/50">
                    <tr>
                      {visibleFields.map((field) => (
                        <th key={field.name} className="px-4 py-3 text-left text-sm font-medium">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleSort(field.name)}
                            className="h-auto p-0 font-medium hover:bg-transparent"
                          >
                            {field.display?.label || field.name}
                            {getSortIcon(field.name)}
                          </Button>
                        </th>
                      ))}
                      <th className="px-4 py-3 text-right text-sm font-medium w-16">
                        {text('actions')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {sortedChildData.map((item, index) => {
                      const itemId = String(item.id)
                      const isRecentlyModified = recentlyModified.has(itemId)
                      
                      return (
                        <tr
                          key={itemId || index}
                          className={`hover:bg-muted/50 transition-colors duration-1000 ${
                            isRecentlyModified ? 'bg-accent/50' : ''
                          }`}
                        >
                        {visibleFields.map((field) => (
                          <td key={field.name} className="px-4 py-3">
                            <EntityFieldRenderer
                              field={field}
                              value={item[field.name]}
                              mode="list"
                              context={{
                                entityType: `${parentEntityConfig.slug}_${childEntityName}`, // Child entity type
                                formData: item, // Pass the record data
                              }}
                            />
                          </td>
                        ))}
                        <td className="px-4 py-3 text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuLabel>{text('actions')}</DropdownMenuLabel>
                              
                              {onChildUpdate && (
                                <DropdownMenuItem
                                  onClick={() => handleEdit(item, index)}
                                >
                                  <Edit className="mr-2 h-4 w-4" />
                                  {text('edit')}
                                </DropdownMenuItem>
                              )}
                              
                              <DropdownMenuItem
                                onClick={() => navigator.clipboard.writeText(String(item.id))}
                              >
                                <Copy className="mr-2 h-4 w-4" />
                                {text('copyId')}
                              </DropdownMenuItem>
                              
                              {onChildDelete && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    className="text-destructive"
                                    onClick={() => handleDelete(item)}
                                    disabled={deletingItems.has(String(item.id))}
                                  >
                                    {deletingItems.has(String(item.id)) ? (
                                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    ) : (
                                      <Trash2 className="mr-2 h-4 w-4" />
                                    )}
                                    {text('delete')}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            // Card view
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {sortedChildData.map((item, index) => {
                const itemId = String(item.id)
                const isRecentlyModified = recentlyModified.has(itemId)
                
                return (
                  <Card
                    key={itemId || index}
                    className={`transition-colors duration-1000 ${
                      isRecentlyModified ? 'bg-accent/30 border-accent' : ''
                    }`}
                  >
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <CardTitle className="text-base">
                          {String(item.title || item.name || text('item', { n: index + 1 }))}
                        </CardTitle>
                        {typeof item.description === 'string' && item.description && (
                          <CardDescription className="text-xs line-clamp-2">
                            {item.description}
                          </CardDescription>
                        )}
                      </div>
                      
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {onChildUpdate && (
                            <DropdownMenuItem
                              onClick={() => handleEdit(item, index)}
                            >
                              <Edit className="mr-2 h-4 w-4" />
                              {text('edit')}
                            </DropdownMenuItem>
                          )}
                          
                          {onChildDelete && (
                            <DropdownMenuItem
                              className="text-destructive"
                              onClick={() => handleDelete(item)}
                              disabled={deletingItems.has(String(item.id))}
                            >
                              {deletingItems.has(String(item.id)) ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              ) : (
                                <Trash2 className="mr-2 h-4 w-4" />
                              )}
                              {text('delete')}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </CardHeader>
                  
                  <CardContent className="space-y-3">
                    {visibleFields.slice(0, 3).map((field) => (
                      <div key={field.name}>
                        <EntityFieldRenderer
                          field={field}
                          value={item[field.name]}
                          mode="display"
                        />
                      </div>
                    ))}
                  </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Form Dialog */}
      <Dialog open={formState.isOpen} onOpenChange={(open) => !open && handleFormCancel()}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {text(formState.mode === 'create' ? 'addTitle' : 'editTitle', { entity: childEntityConfig.display.title.slice(0, -1) })}
            </DialogTitle>
            <DialogDescription>
              {formState.mode === 'create' 
                ? text('addDescription', { entity: entityNameInText(childEntityConfig.display.title.slice(0, -1), locale), parent: entityNameInText(parentEntityConfig.names.singular, locale) })
                : text('editDescription', { entity: entityNameInText(childEntityConfig.display.title.slice(0, -1), locale) })
              }
            </DialogDescription>
          </DialogHeader>

          <div>
            {useMemo(() => {
              if (process.env.NODE_ENV === 'development') console.log('[EntityChildManager RENDER] Rendering form for:', childEntityName)
              if (process.env.NODE_ENV === 'development') console.log('[EntityChildManager RENDER] customFormComponent:', customFormComponent)
              if (process.env.NODE_ENV === 'development') console.log('[EntityChildManager RENDER] Using custom form?:', !!customFormComponent)

              if (customFormComponent) {
                if (process.env.NODE_ENV === 'development') console.log('[EntityChildManager RENDER] Creating custom component with stable props')
                return React.createElement(customFormComponent, {
                  entityConfig: childEntityFormConfig as any,
                  initialData: formState.item || NO_DATA,
                  mode: formState.mode,
                  onSubmit: handleFormSubmit,
                  onCancel: handleFormCancel,
                  onRefresh: onRefresh,
                  isLoading: isSubmitting,
                  error: submitError,
                  className: "border-0 shadow-none p-0"
                })
              } else {
                if (process.env.NODE_ENV === 'development') console.log('[EntityChildManager RENDER] Using generic EntityForm')
                return (
                  <EntityForm
                    entityConfig={childEntityFormConfig as any}
                    initialData={formState.item || NO_DATA}
                    mode={formState.mode}
                    onSubmit={handleFormSubmit}
                    isLoading={isSubmitting}
                    error={submitError}
                    className="border-0 shadow-none p-0"
                  />
                )
              }
            }, [
              customFormComponent,
              childEntityFormConfig,
              formState.item,
              formState.mode,
              handleFormSubmit,
              handleFormCancel,
              onRefresh,
              isSubmitting,
              submitError,
              childEntityName
            ])}
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteConfirmation.isOpen} onOpenChange={(open) => !open && handleCancelDelete()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text('confirmDelete')}</DialogTitle>
            <DialogDescription>
              {text('confirmDeleteDescription', { entity: entityNameInText(childEntityConfig.display.title.slice(0, -1), locale) })}
            </DialogDescription>
          </DialogHeader>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={handleCancelDelete}
              disabled={false}
            >
              {text('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmedDelete}
              disabled={false}
            >
              {text('delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}