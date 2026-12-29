'use client'

import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { v4 as uuidv4 } from 'uuid'
import {
  copyBlockToClipboard,
  getBlockFromClipboard,
  copyBlocksToClipboard,
  getBlocksFromClipboard,
  getClipboardBlockCount,
} from '../../../lib/blocks/clipboard'
import { Button } from '../../ui/button'
import { ButtonGroup } from '../../ui/button-group'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { Separator } from '../../ui/separator'
import { Badge } from '../../ui/badge'
import { ArrowLeft, Save, ExternalLink, Eye, Settings } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { sel } from '../../../lib/test'
import { BlockPicker as DefaultBlockPicker } from './block-picker'
import { BlockCanvas } from './block-canvas'
import { BlockPreviewCanvas } from './block-preview-canvas'
import { BlockSettingsPanel } from './block-settings-panel'
import { BatchActionBar } from './batch-action-bar'
import { EntityFieldsSidebar } from './entity-fields-sidebar'
import { StatusSelector, type StatusOption } from './status-selector'
import { BlockService } from '../../../lib/services/block.service'
import { useRoleHiddenFields } from '../../../hooks/useRoleHiddenFields'
import { ViewportToggle, type ViewportMode } from './viewport-toggle'
import { ConfigPanel as DefaultConfigPanel } from './config-panel'
import {
  resolveEditorComponents,
  resolveEditorHooks,
  runBeforeSaveHooks,
  type BuilderSaveContext,
  type BuilderSavePayload,
  type EditorComponents,
  type EditorHooks,
  type PageSettings,
} from './editor-extensions'
import { useSidebar } from '../../../contexts/sidebar-context'
import { cn } from '../../../lib/utils'
import type { BlockInstance } from '../../../types/blocks'
import { isPatternReference, type PatternReference } from '../../../types/pattern-reference'
import type { ClientEntityConfig } from '@nextsparkjs/registries/entity-registry.client'
import { withBasePath } from '../../../lib/base-path'
import { fetchWithTeam } from '../../../lib/api/entities'
import { validatePublicSlug, type SlugScope } from '../../../lib/entities/public-slug'
import { BUILDER_SOURCE_HEADER, TEAM_ID_HEADER } from '../../../lib/api/client-headers'

type ViewMode = 'preview' | 'settings'

// Helper to get team ID from localStorage
function getTeamId(): string | null {
  if (typeof window !== 'undefined') {
    return localStorage.getItem('activeTeamId')
  }
  return null
}

// Helper to build headers with team context and builder source identification
function buildApiHeaders(includeContentType = false): HeadersInit {
  const headers: Record<string, string> = {}
  if (includeContentType) {
    headers['Content-Type'] = 'application/json'
  }
  const teamId = getTeamId()
  if (teamId) {
    headers[TEAM_ID_HEADER] = teamId
  }
  // Identify that the request comes from the builder
  headers[BUILDER_SOURCE_HEADER] = 'true'
  return headers
}
type LeftSidebarMode = 'blocks' | 'fields' | 'none'

// Helper to convert title to URL-friendly slug
function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Remove accents
    .replace(/[^a-z0-9\s-]/g, '') // Remove special characters
    .trim()
    .replace(/\s+/g, '-') // Replace spaces with hyphens
    .replace(/-+/g, '-') // Replace multiple hyphens with single
    .replace(/^-|-$/g, '') // No leading or trailing hyphen
}

export interface BuilderEditorViewProps {
  entitySlug: string
  entityConfig: ClientEntityConfig
  id?: string  // undefined = create mode
  mode: 'create' | 'edit'
  onEntityFieldChange?: (field: string, value: unknown) => void
  /**
   * Replaces the editor's panels. Each one receives the props of the component it replaces;
   * `BlockPicker` also receives the `TreeView` override. Falls back to `components.builder` of the
   * theme configuration, then to the built-in panels.
   */
  components?: EditorComponents
  /**
   * `onBeforeSave` runs before every save (Save draft, Update, Publish) and `onBeforePublish` after it when the
   * status being saved is `published`. A hook may veto with a message, or return the payload to send. Each falls back
   * to the hook of `components.builder` in the theme configuration.
   */
  hooks?: EditorHooks
}

/** The columns of the SEO panel: they travel with the sidebar fields (#613). */
const SEO_COLUMNS = ['seoTitle', 'seoDescription', 'seoKeywords', 'ogImage', 'noindex', 'nofollow']

/** The form fields that carry the terms of the entity's taxonomies (`categories`). */
function taxonomyFieldsOf(config: ClientEntityConfig): string[] {
  if (!config.taxonomies?.enabled) return []
  return ((config.taxonomies.types ?? []) as unknown as Array<{ field: string }>).map(t => t.field)
}

/** The editor's page settings of a stored entity: its custom fields are the `customFields` meta (#614). */
function pageSettingsOf(entity: Record<string, unknown>): PageSettings {
  const stored = (entity.metas as { customFields?: unknown } | undefined)?.customFields
  return { seo: {}, customFields: Array.isArray(stored) ? stored : [] }
}

/**
 * What the sidebar shows of a stored entity: its sidebar fields as stored, and each taxonomy field
 * (`categories`) as the list of term ids the sidebar's checkboxes and the save carry. The API returns
 * the terms as objects, and the sidebar's fields are not the only ones the form holds.
 */
function sidebarValuesOf(entity: Record<string, unknown>, config: ClientEntityConfig): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  // The SEO panel edits the SEO columns of the row (#613): they travel with the sidebar fields, so a save sends them
  const seo = config.builder?.seo === false ? [] : SEO_COLUMNS
  ;[...(config.builder?.sidebarFields ?? []), ...seo].forEach(field => {
    if (entity[field] !== undefined) values[field] = entity[field]
  })
  for (const field of taxonomyFieldsOf(config)) {
    const terms = entity[field]
    if (Array.isArray(terms)) values[field] = terms.map(t => (t && typeof t === 'object' ? (t as { id: string }).id : t))
  }
  return values
}

export function BuilderEditorView({ entitySlug, entityConfig, id, mode, onEntityFieldChange: onEntityFieldChangeProp, components, hooks: hooksProp }: BuilderEditorViewProps) {
  const { TreeView, BlockPicker = DefaultBlockPicker, ConfigPanel = DefaultConfigPanel } = resolveEditorComponents(components)
  const router = useRouter()
  const t = useTranslations('admin.builder')
  const queryClient = useQueryClient()
  const { isCollapsed } = useSidebar()

  const [blocks, setBlocks] = useState<BlockInstance[]>([])
  // The settings form debounces edits (500 ms): a save inside that window flushes it and reads
  // the blocks from this ref, since the state update has not rendered yet
  const blocksRef = useRef(blocks)
  const flushSettingsRef = useRef<(() => void) | null>(null)
  const [selectedBlockIds, setSelectedBlockIds] = useState<Set<string>>(new Set())
  const lastSelectedIdRef = useRef<string | null>(null)
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false)
  const [status, setStatus] = useState<string>('draft')
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>('preview')
  const [viewportMode, setViewportMode] = useState<ViewportMode>('desktop')
  const [leftSidebarMode, setLeftSidebarMode] = useState<LeftSidebarMode>('blocks')
  const [pageSettings, setPageSettings] = useState<PageSettings>({
    seo: {},
    customFields: []
  })
  // Entity-specific fields (excerpt, featuredImage, etc.)
  const [entityFields, setEntityFields] = useState<Record<string, unknown>>({})
  // Validation errors
  const [validationErrors, setValidationErrors] = useState<{ title?: boolean; slug?: boolean }>({})
  // Why the slug cannot be saved (format, reserved word): from the shared rule before saving, or the API's field error
  const [slugError, setSlugError] = useState<string | null>(null)
  // Ref for title input auto-focus
  const titleInputRef = useRef<HTMLInputElement>(null)

  // Determine if we should show the Fields option
  const showFieldsOption = useMemo(() => {
    return (
      (entityConfig.builder?.sidebarFields?.length ?? 0) > 0 ||
      entityConfig.taxonomies?.enabled
    )
  }, [entityConfig])

  // Determine if we should show the Patterns tab (hide when editing patterns)
  const showPatternsTab = useMemo(() => {
    return entitySlug !== 'patterns'
  }, [entitySlug])

  // Determine if slug should be visible (default: true)
  const showSlug = useMemo(() => {
    return entityConfig.builder?.showSlug !== false
  }, [entityConfig])

  // Determine if entity is public (for external link visibility)
  // ClientEntityConfig only exposes basePath, so we check if it exists
  const isPublicEntity = useMemo(() => {
    return !!entityConfig.access?.basePath
  }, [entityConfig])

  // Filter blocks by entity scope
  // When editing patterns, BlockService.getForScope automatically filters by allowInPatterns
  const availableBlocks = useMemo(() => {
    return BlockService.getForScope(entitySlug)
  }, [entitySlug])

  // Fetch entity data (only in edit mode)
  const { data: entityData, isLoading } = useQuery({
    queryKey: [entitySlug, id],
    queryFn: async () => {
      const response = await fetch(withBasePath(`/api/v1/${entitySlug}/${id}?metas=customFields`), {
        headers: buildApiHeaders(),
      })
      if (!response.ok) throw new Error(t('messages.fetchFailed', { entity: entitySlug }))
      const data = await response.json()
      return data
    },
    enabled: mode === 'edit' && !!id,
  })

  useLayoutEffect(() => {
    blocksRef.current = blocks
  }, [blocks])

  // What the form holds, as one string, to tell whether it was edited since the server's copy was applied
  const formSnapshot = (v: { title: string; slug: string; status: string; blocks: BlockInstance[]; pageSettings: PageSettings; entityFields: Record<string, unknown> }) =>
    JSON.stringify([v.title, v.slug, v.status, v.blocks, v.pageSettings, v.entityFields])
  const formValuesRef = useRef({ title, slug, status, blocks, pageSettings, entityFields })
  formValuesRef.current = { title, slug, status, blocks, pageSettings, entityFields }
  // The entity the form was filled from, the server copy last applied, and what the last save sent (as snapshots)
  const appliedFor = useRef<string | null>(null)
  const appliedSnapshot = useRef<string | null>(null)
  const sentSnapshot = useRef<string | null>(null)
  // The fields the API left out of the loaded record: it returns every column, null included, so an absent one is hidden
  // from this role (access.fieldVisibility, #325) and the panel does not show it (#671)
  // A create has no record: the rule of the role is read from the config, as the generic create form does (#677)
  const roleHidden = useRoleHiddenFields(entityConfig)
  const hiddenFields = mode === 'create' ? roleHidden : [...(entityConfig.builder?.sidebarFields ?? []), ...SEO_COLUMNS].filter(field => entityData?.data && !(field in entityData.data))
  // The fields sent only when they changed: the taxonomies and the SEO columns (see sentFields)
  const comparedFields = useMemo(() => new Set([...taxonomyFieldsOf(entityConfig), ...SEO_COLUMNS]), [entityConfig])
  // The values the server holds since a save of this editor, until the entity is applied again (#650): `entityData` is the
  // row from before the save until its refetch lands (or for good when the refetch fails), so a value set back to the
  // loaded one after a save would otherwise pass for "unchanged" and never be sent
  const savedFields = useRef<Record<string, unknown>>({})

  // Initialize form with entity data (edit mode). A refetch of the same entity (a fresher copy after the cache,
  // or the copy after a save) is applied only while the form has no edits of its own, so it never replaces
  // what was typed since the last fill or while a save was running.
  useEffect(() => {
    if (mode === 'edit' && entityData?.data) {
      const entity = entityData.data
      const fields = sidebarValuesOf(entity, entityConfig)
      const values = {
        title: entity.title ?? '',
        slug: entity.slug ?? '',
        status: entity.status || 'draft',
        blocks: (entity.blocks || []) as BlockInstance[],
        pageSettings: pageSettingsOf(entity),
        entityFields: fields,
      }
      const key = `${entitySlug}/${id}`
      if (appliedFor.current === key) {
        const current = formSnapshot(formValuesRef.current)
        if (current !== appliedSnapshot.current && current !== sentSnapshot.current) return
      }
      appliedFor.current = key
      appliedSnapshot.current = formSnapshot(values)
      sentSnapshot.current = null
      savedFields.current = {}
      setTitle(values.title)
      setSlug(values.slug)
      setSlugManuallyEdited(true) // In edit mode, don't auto-generate slug
      setStatus(values.status)
      setBlocks(values.blocks)
      setPageSettings(values.pageSettings)
      setEntityFields(fields)
    }
  }, [entityData, entityConfig, mode, entitySlug, id])

  // Track unsaved changes (edit mode only)
  useEffect(() => {
    if (mode === 'create') {
      // In create mode, any content is "unsaved"
      setHasUnsavedChanges(title.length > 0 || blocks.length > 0 || status !== 'draft')
      return
    }

    if (!entityData?.data) return
    const entity = entityData.data
    const hasChanges =
      title !== entity.title ||
      slug !== entity.slug ||
      status !== (entity.status || 'draft') ||
      JSON.stringify(blocks) !== JSON.stringify(entity.blocks || []) ||
      JSON.stringify(pageSettings) !== JSON.stringify(pageSettingsOf(entity)) ||
      JSON.stringify(entityFields) !== JSON.stringify(sidebarValuesOf(entity, entityConfig))
    setHasUnsavedChanges(hasChanges)
  }, [title, slug, status, blocks, pageSettings, entityFields, entityData, entityConfig, mode])

  // Auto-focus title input in create mode
  useEffect(() => {
    if (mode === 'create' && titleInputRef.current) {
      // Small delay to ensure the component is fully mounted
      const timer = setTimeout(() => {
        titleInputRef.current?.focus()
      }, 100)
      return () => clearTimeout(timer)
    }
  }, [mode])

  // Clear validation errors when fields are filled
  useEffect(() => {
    if (title && validationErrors.title) {
      setValidationErrors(prev => ({ ...prev, title: false }))
    }
    if (slug && validationErrors.slug) {
      setValidationErrors(prev => ({ ...prev, slug: false }))
    }
  }, [title, slug, validationErrors.title, validationErrors.slug])

  // Save/Create mutation
  const saveMutation = useMutation({
    // The form as the request carries it (its blocks include the flushed edit): the refetch after the save may replace it
    onMutate: (data: Record<string, unknown>) => {
      sentSnapshot.current = formSnapshot({ ...formValuesRef.current, blocks: Array.isArray(data.blocks) ? (data.blocks as BlockInstance[]) : formValuesRef.current.blocks })
    },
    mutationFn: async (data: Record<string, unknown>) => {
      const url = mode === 'create'
        ? `/api/v1/${entitySlug}`
        : `/api/v1/${entitySlug}/${id}`

      const response = await fetchWithTeam(url, {
        method: mode === 'create' ? 'POST' : 'PATCH',
        headers: buildApiHeaders(true),
        body: JSON.stringify(data),
      })

      if (!response.ok) {
        const error = await response.json()
        const issues: Array<{ path?: unknown[]; message?: string; params?: { reason?: string } }> = Array.isArray(error.details) ? error.details : []
        const slugIssue = issues.find(issue => issue.path?.[0] === 'slug')
        // Any other field the server refused: its name and its message (#622); the ones with a catalog text are said from it (#622, #628).
        // `details.fields` is only in the 403 of a field the role may not write (#633)
        const fieldIssue = issues.find(issue => issue.path?.length && issue.message)
        throw Object.assign(new Error(slugIssue?.message || (error.details?.fields ? t('messages.fieldDenied', { fields: error.details.fields.join(', ') })
          : fieldIssue?.path?.[0] === 'ogImage' ? t('messages.invalidOgImage')
          : fieldIssue?.path?.[0] === 'metas' ? t(fieldIssue.params?.reason === 'noMetaTable' ? 'messages.customFieldsUnsupported' : 'messages.customFieldsInvalid')
          : fieldIssue ? `${fieldIssue.path!.join('.')}: ${fieldIssue.message}` : error.error) || t('messages.saveFailed', { entity: entitySlug })), { slugIssue: Boolean(slugIssue) })
      }

      return response.json()
    },
    onSuccess: (response, sent) => {
      if (mode === 'edit') {
        for (const field of Object.keys(sent)) if (comparedFields.has(field)) savedFields.current[field] = sent[field]
      }
      if (mode === 'create') {
        // Navigate to edit mode with new ID
        const newId = response.data?.id
        if (newId) {
          toast.success(t('messages.created'))
          router.push(`/dashboard/${entitySlug}/${newId}/edit`)
        }
      } else {
        queryClient.invalidateQueries({ queryKey: [entitySlug, id] })
        queryClient.invalidateQueries({ queryKey: [entitySlug] })
        toast.success(t('messages.saved'))
        setHasUnsavedChanges(false)
      }
    },
    onError: (error: Error & { slugIssue?: boolean }) => {
      sentSnapshot.current = null // nothing was saved: the form must not pass for what the server holds
      if (error.slugIssue) setSlugError(error.message)
      toast.error(error.message)
    },
  })

  // A stored slug that is left alone is not judged and not sent: content written before the slug rule stays editable (#215)
  const slugChanged = mode === 'create' || slug !== entityData?.data?.slug

  // Validate required fields before save
  const validateFields = useCallback((): boolean => {
    const errors: { title?: boolean; slug?: boolean } = {}

    if (!title.trim()) {
      errors.title = true
    }
    // Only validate slug if it's visible/editable
    if (showSlug && !slug.trim()) {
      errors.slug = true
    }

    // The same rule the API enforces, so a bad slug is reported here, next to the input
    // (the client registry does not carry `allowNestedSlugs`, so a nested slug is left to the API's field error)
    const slugReason = showSlug && slugChanged && slug.trim() && !slug.includes('/') ? validatePublicSlug(entityConfig as SlugScope, slug.trim()) : null
    setSlugError(slugReason)
    if (slugReason) toast.error(slugReason)

    setValidationErrors(errors)

    if (slugReason) return false

    if (errors.title || errors.slug) {
      // Focus the first invalid field
      if (errors.title) {
        titleInputRef.current?.focus()
      }
      return false
    }

    return true
  }, [title, slug, slugChanged, showSlug, entityConfig])

  // Sends the settings form's pending edit and returns the blocks including it
  const latestBlocks = useCallback(() => {
    flushSettingsRef.current?.()
    return blocksRef.current
  }, [])

  // The three save buttons go through here, so every trigger the editor gets later runs the project's hooks too.
  // Without hooks the request goes out at once; with them it waits for the hooks, once at a time. A veto, an error
  // or a hook that throws shows its message and sends nothing; the buttons come back in every case.
  const hooks = resolveEditorHooks(hooksProp)
  const hooksRunning = useRef(false)
  const [checkingHooks, setCheckingHooks] = useState(false)
  const submit = useCallback(async (action: BuilderSaveContext['action'], data: BuilderSavePayload) => {
    if (!hooks.onBeforeSave && !hooks.onBeforePublish) {
      saveMutation.mutate(data)
      return
    }
    if (hooksRunning.current) return
    hooksRunning.current = true
    setCheckingHooks(true)
    try {
      const outcome = await runBeforeSaveHooks(hooks, data, { action, mode, entitySlug, id })
      if ('payload' in outcome) saveMutation.mutate(outcome.payload)
      else if ('veto' in outcome) toast.error(outcome.veto || t('messages.saveBlocked'))
      else toast.error(t('messages.hookFailed', { message: outcome.error }))
    } finally {
      hooksRunning.current = false
      setCheckingHooks(false)
    }
  }, [hooks, saveMutation, mode, entitySlug, id, t])

  // A taxonomy field is sent only when it differs from what was loaded: the API replaces every relation of the type
  // with what it receives, and the form holds only the active terms it was given, so an untouched field would unlink the rest.
  // The SEO columns follow the same rule (#633): sent untouched, a column denied to the role (#618) refused every save
  const sentFields = useCallback(() => {
    const loaded = entityData?.data ? { ...sidebarValuesOf(entityData.data, entityConfig), ...savedFields.current } : {}
    return Object.fromEntries(Object.entries(entityFields).filter(([field, value]) =>
      !comparedFields.has(field) || !(field in loaded) || JSON.stringify(value) !== JSON.stringify(loaded[field])))
  }, [entityData, entityConfig, entityFields, comparedFields])

  const buildPayload = useCallback((nextStatus: string): BuilderSavePayload => ({
    title,
    ...(slugChanged ? { slug } : {}),
    blocks: latestBlocks(),
    status: nextStatus,
    // The custom fields travel in `settings`: the API stores them as the `customFields` meta (#614)
    settings: pageSettings,
    ...sentFields(),
  }), [title, slug, slugChanged, latestBlocks, pageSettings, sentFields])

  // Update of a page that is already published
  const handleSave = useCallback(() => {
    if (!validateFields()) return
    void submit('update', buildPayload(status))
  }, [validateFields, submit, buildPayload, status])

  const handleSaveDraft = useCallback(() => {
    if (!validateFields()) return
    void submit('draft', buildPayload('draft'))
  }, [validateFields, submit, buildPayload])

  const handlePublish = useCallback(() => {
    if (!validateFields()) return
    void submit('publish', buildPayload('published'))
  }, [validateFields, submit, buildPayload])

  // --- Multi-selection helpers ---
  const selectedBlockId = useMemo(() => {
    if (selectedBlockIds.size === 1) return Array.from(selectedBlockIds)[0]
    return null
  }, [selectedBlockIds])

  const setSelectedBlockId = useCallback((id: string | null) => {
    if (id) {
      setSelectedBlockIds(new Set([id]))
      lastSelectedIdRef.current = id
    } else {
      setSelectedBlockIds(new Set())
      lastSelectedIdRef.current = null
    }
  }, [])

  const handleSelectBlock = useCallback((blockId: string, event?: { metaKey?: boolean; shiftKey?: boolean; ctrlKey?: boolean }) => {
    if (event?.metaKey || event?.ctrlKey) {
      // Cmd/Ctrl+click: toggle
      setSelectedBlockIds(prev => {
        const next = new Set(prev)
        if (next.has(blockId)) {
          next.delete(blockId)
        } else {
          next.add(blockId)
        }
        lastSelectedIdRef.current = blockId
        return next
      })
    } else if (event?.shiftKey && lastSelectedIdRef.current) {
      // Shift+click: range select
      const anchorIdx = blocks.findIndex(b => b.id === lastSelectedIdRef.current)
      const targetIdx = blocks.findIndex(b => b.id === blockId)
      if (anchorIdx !== -1 && targetIdx !== -1) {
        const start = Math.min(anchorIdx, targetIdx)
        const end = Math.max(anchorIdx, targetIdx)
        const rangeIds = blocks.slice(start, end + 1).map(b => b.id)
        setSelectedBlockIds(prev => {
          const next = new Set(prev)
          rangeIds.forEach(id => next.add(id))
          return next
        })
      }
    } else {
      // Plain click: single select
      setSelectedBlockIds(new Set([blockId]))
      lastSelectedIdRef.current = blockId
    }
  }, [blocks])

  const handleSelectAll = useCallback(() => {
    const nonPatternIds = blocks
      .filter(b => !isPatternReference(b))
      .map(b => b.id)
    setSelectedBlockIds(new Set(nonPatternIds))
  }, [blocks])

  const handleClearSelection = useCallback(() => {
    setSelectedBlockIds(new Set())
  }, [])

  const [clipboardCount, setClipboardCount] = useState(() => getClipboardBlockCount())

  // Block operations
  const handleAddBlock = useCallback((blockSlug: string) => {
    const newBlock: BlockInstance = {
      id: uuidv4(),
      blockSlug,
      props: {}
    }

    // Insert after last selected block, or at end
    if (selectedBlockIds.size > 0) {
      const lastIdx = Math.max(...Array.from(selectedBlockIds).map(id => blocks.findIndex(b => b.id === id)))
      if (lastIdx !== -1) {
        const newBlocks = [...blocks]
        newBlocks.splice(lastIdx + 1, 0, newBlock)
        setBlocks(newBlocks)
        setSelectedBlockId(newBlock.id)
        return
      }
    }

    setBlocks(prev => [...prev, newBlock])
    setSelectedBlockId(newBlock.id)
  }, [blocks, selectedBlockIds, setSelectedBlockId])

  // Pattern operations
  const handleAddPattern = useCallback((patternId: string) => {
    const patternRef = {
      type: 'pattern' as const,
      ref: patternId,
      id: uuidv4(),
    }
    setBlocks(prev => [...prev, patternRef as unknown as BlockInstance])
    setSelectedBlockId(patternRef.id)
  }, [setSelectedBlockId])

  const handleRemoveBlock = useCallback((blockId: string) => {
    setBlocks(prev => prev.filter(b => b.id !== blockId))
    setSelectedBlockIds(prev => {
      const next = new Set(prev)
      next.delete(blockId)
      return next
    })
  }, [])

  // Single-block clipboard
  const handleCopyBlock = useCallback((blockId: string) => {
    const block = blocks.find(b => b.id === blockId)
    if (block) {
      copyBlockToClipboard(block)
      setClipboardCount(1)
      toast.success(t('messages.blockCopied'))
    }
  }, [blocks, t])

  const handlePasteBlock = useCallback(() => {
    const clipboardData = getBlockFromClipboard()
    if (!clipboardData) return

    const newBlock: BlockInstance = {
      id: uuidv4(),
      blockSlug: clipboardData.blockSlug,
      props: { ...clipboardData.props },
    }

    if (selectedBlockId) {
      const index = blocks.findIndex(b => b.id === selectedBlockId)
      if (index !== -1) {
        const newBlocks = [...blocks]
        newBlocks.splice(index + 1, 0, newBlock)
        setBlocks(newBlocks)
        setSelectedBlockId(newBlock.id)
        toast.success(t('messages.blockPasted'))
        return
      }
    }

    setBlocks(prev => [...prev, newBlock])
    setSelectedBlockId(newBlock.id)
    toast.success(t('messages.blockPasted'))
  }, [blocks, selectedBlockId, t, setSelectedBlockId])

  // --- Batch operations ---
  const handleCopySelected = useCallback(() => {
    const selected = blocks.filter(b => selectedBlockIds.has(b.id) && !isPatternReference(b))
    if (selected.length === 0) return
    copyBlocksToClipboard(selected, entitySlug)
    setClipboardCount(selected.length)
    toast.success(t('multiSelect.copied', { count: selected.length }))
  }, [blocks, selectedBlockIds, entitySlug, t])

  const handleDeleteSelected = useCallback(() => {
    const idsToDelete = selectedBlockIds
    setBlocks(prev => prev.filter(b => !idsToDelete.has(b.id)))
    setSelectedBlockIds(new Set())
    toast.success(t('multiSelect.deleted', { count: idsToDelete.size }))
  }, [selectedBlockIds, t])

  const handleDuplicateSelected = useCallback(() => {
    const selectedOrdered = blocks.filter(b => selectedBlockIds.has(b.id) && !isPatternReference(b))
    if (selectedOrdered.length === 0) return

    const lastIdx = blocks.findIndex(b => b.id === selectedOrdered[selectedOrdered.length - 1].id)
    const duplicates = selectedOrdered.map(b => ({
      ...b,
      id: uuidv4(),
      props: { ...b.props },
    }))

    const newBlocks = [...blocks]
    newBlocks.splice(lastIdx + 1, 0, ...duplicates)
    setBlocks(newBlocks)
    setSelectedBlockIds(new Set(duplicates.map(d => d.id)))
    toast.success(t('multiSelect.duplicated', { count: duplicates.length }))
  }, [blocks, selectedBlockIds, t])

  const handlePasteBlocks = useCallback(() => {
    const clipData = getBlocksFromClipboard()
    if (!clipData || clipData.blocks.length === 0) {
      // Fallback to single block paste
      handlePasteBlock()
      return
    }

    const allowedSlugs = new Set(BlockService.getForScope(entitySlug).map(b => b.slug))
    const compatible = clipData.blocks.filter(b => allowedSlugs.has(b.blockSlug))
    const skipped = clipData.blocks.length - compatible.length

    if (compatible.length === 0) {
      toast.error(t('multiSelect.clipboardEmpty'))
      return
    }

    const newBlocks: BlockInstance[] = compatible.map(b => ({
      id: uuidv4(),
      blockSlug: b.blockSlug,
      props: { ...b.props },
    }))

    // Insert after last selected block, or at end
    const insertIdx = selectedBlockIds.size > 0
      ? Math.max(...Array.from(selectedBlockIds).map(id => blocks.findIndex(b => b.id === id)))
      : blocks.length - 1

    const updatedBlocks = [...blocks]
    updatedBlocks.splice(insertIdx + 1, 0, ...newBlocks)
    setBlocks(updatedBlocks)
    setSelectedBlockIds(new Set(newBlocks.map(b => b.id)))

    if (skipped > 0) {
      toast.warning(t('multiSelect.pastedPartial', {
        pasted: compatible.length,
        total: clipData.blocks.length,
        skipped,
      }))
    } else {
      toast.success(t('multiSelect.pasted', { count: newBlocks.length }))
    }
  }, [blocks, selectedBlockIds, entitySlug, t, handlePasteBlock])

  const handleDuplicateBlock = useCallback((blockId: string) => {
    const block = blocks.find(b => b.id === blockId)
    if (block) {
      const duplicated: BlockInstance = {
        ...block,
        id: uuidv4(),
        props: { ...block.props }
      }
      const index = blocks.findIndex(b => b.id === blockId)
      const newBlocks = [...blocks]
      newBlocks.splice(index + 1, 0, duplicated)
      setBlocks(newBlocks)
      setSelectedBlockId(duplicated.id)
    }
  }, [blocks, setSelectedBlockId])

  const handleUpdateBlockProps = useCallback((blockId: string, props: Record<string, unknown>) => {
    blocksRef.current = blocksRef.current.map(block =>
      block.id === blockId ? { ...block, props } : block
    )
    setBlocks(prev => prev.map(block =>
      block.id === blockId ? { ...block, props } : block
    ))
  }, [])

  const handleReorderBlocks = useCallback((newBlocks: (BlockInstance | PatternReference)[]) => {
    setBlocks(newBlocks.filter((b): b is BlockInstance => !('ref' in b)))
  }, [])

  const handleMoveBlockUp = useCallback((blockId: string) => {
    setBlocks(prev => {
      const index = prev.findIndex(b => b.id === blockId)
      if (index <= 0) return prev
      const newBlocks = [...prev]
      ;[newBlocks[index - 1], newBlocks[index]] = [newBlocks[index], newBlocks[index - 1]]
      return newBlocks
    })
  }, [])

  const handleMoveBlockDown = useCallback((blockId: string) => {
    setBlocks(prev => {
      const index = prev.findIndex(b => b.id === blockId)
      if (index < 0 || index >= prev.length - 1) return prev
      const newBlocks = [...prev]
      ;[newBlocks[index], newBlocks[index + 1]] = [newBlocks[index + 1], newBlocks[index]]
      return newBlocks
    })
  }, [])

  // --- Keyboard shortcuts ---
  useEffect(() => {
    if (viewMode !== 'preview') return

    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const isInputFocused = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
      if (isInputFocused) return

      const isMod = e.metaKey || e.ctrlKey

      if (isMod && e.key === 'a') {
        e.preventDefault()
        handleSelectAll()
      } else if (e.key === 'Escape') {
        handleClearSelection()
      } else if (isMod && e.key === 'c' && selectedBlockIds.size > 0) {
        e.preventDefault()
        handleCopySelected()
      } else if (isMod && e.key === 'v') {
        e.preventDefault()
        handlePasteBlocks()
      } else if (isMod && e.key === 'd' && selectedBlockIds.size > 0) {
        e.preventDefault()
        handleDuplicateSelected()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedBlockIds.size > 0) {
        e.preventDefault()
        handleDeleteSelected()
      }
    }

    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [viewMode, selectedBlockIds, handleSelectAll, handleClearSelection, handleCopySelected, handlePasteBlocks, handleDuplicateSelected, handleDeleteSelected])

  const handleEntityFieldChange = useCallback((field: string, value: unknown) => {
    setEntityFields(prev => ({ ...prev, [field]: value }))
    onEntityFieldChangeProp?.(field, value)
  }, [onEntityFieldChangeProp])

  const handleLeftSidebarToggle = useCallback((value: string | number | undefined) => {
    // If no value or clicking the same option, toggle to 'none'
    if (!value || value === leftSidebarMode) {
      setLeftSidebarMode('none')
    } else {
      setLeftSidebarMode(value as LeftSidebarMode)
    }
  }, [leftSidebarMode])

  // Handle view mode change - deselect block when switching to settings
  const handleViewModeChange = useCallback((mode: ViewMode) => {
    setViewMode(mode)
    if (mode === 'settings') {
      handleClearSelection()
    }
  }, [handleClearSelection])

  const selectedBlock = selectedBlockId ? blocks.find(b => b.id === selectedBlockId) : undefined

  // Build public URL (only when published)
  // Uses access.basePath (new) with fallback to builder.public.basePath (deprecated)
  const publicUrl = useMemo(() => {
    if (status !== 'published' || !slug) return null
    const basePath = entityConfig.access?.basePath ?? entityConfig.builder?.public?.basePath ?? ''
    return basePath === '/' ? `/${slug}` : `${basePath}/${slug}`
  }, [status, slug, entityConfig])

  // Build ButtonGroup options for left sidebar
  const leftSidebarOptions = useMemo(() => {
    const options = [
      {
        value: 'blocks',
        label: t('sidebar.blocks'),
        dataCy: 'sidebar-blocks'
      }
    ]

    if (showFieldsOption) {
      options.push({
        value: 'fields',
        label: t('sidebar.fields'),
        dataCy: 'sidebar-fields'
      })
    }

    return options
  }, [t, showFieldsOption])

  // Build status options with translations
  const statusOptions = useMemo((): StatusOption[] => {
    return [
      { value: 'draft', label: t('status.draft') },
      { value: 'published', label: t('status.published') },
      { value: 'scheduled', label: t('status.scheduled') },
      { value: 'archived', label: t('status.archived') },
    ]
  }, [t])

  if (mode === 'edit' && isLoading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <p className="text-muted-foreground">{t('loading')}</p>
      </div>
    )
  }

  return (
    <div className={cn(
      "fixed inset-0 pt-14 pb-20 lg:top-16 lg:pt-0 lg:pb-0 flex flex-col bg-background z-20 transition-[width,padding] duration-300",
      isCollapsed ? "lg:left-16" : "lg:left-64"
    )} data-cy={sel('blockEditor.container')}>
      {/* Top Bar - Redesigned Header */}
      <header
        className="shrink-0 border-b bg-background h-16 shadow-sm"
        data-cy={sel('blockEditor.header.container')}
      >
        <div className="h-full flex items-center justify-between px-4">
          {/* Left: Navigation & Title/Slug */}
          <div className="flex items-center gap-4 flex-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              asChild
              data-cy={sel('blockEditor.header.backButton')}
            >
              <Link href={`/dashboard/${entitySlug}`}>
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>

            <Separator orientation="vertical" className="h-8" />

            {/* Inline Title/Slug Editing - Borderless design */}
            <div className="flex flex-col justify-center" data-cy={sel('blockEditor.header.titleWrapper')}>
              <Input
                id="builder-title"
                name="builder-title"
                ref={titleInputRef}
                value={title}
                onChange={(e) => {
                  const newTitle = e.target.value
                  setTitle(newTitle)
                  // Auto-generate slug if not manually edited and slug is empty
                  if (!slugManuallyEdited || !slug) {
                    setSlug(slugify(newTitle))
                  }
                }}
                className={cn(
                  "h-auto py-0 px-0 !text-2xl font-semibold bg-transparent border-none shadow-none rounded-none focus-visible:ring-0 focus-visible:ring-offset-0 placeholder:text-muted-foreground/50",
                  validationErrors.title && "!text-destructive placeholder:!text-destructive/50"
                )}
                placeholder={t('placeholders.title')}
                data-cy={sel('blockEditor.header.titleInput')}
              />
              {/* Slug input - conditionally shown based on entityConfig.builder.showSlug */}
              {showSlug && (
                <div
                  className={cn(
                    "flex items-center gap-0.5 text-sm text-muted-foreground",
                    (validationErrors.slug || slugError) && "text-destructive"
                  )}
                  data-cy={sel('blockEditor.header.slugWrapper')}
                >
                  <span className={cn("opacity-50", validationErrors.slug && "opacity-100")} data-cy={sel('blockEditor.header.slugPrefix')}>/</span>
                  <Input
                    id="builder-slug"
                    name="builder-slug"
                    value={slug}
                    onChange={(e) => {
                      const newSlug = e.target.value
                      setSlug(newSlug)
                      setSlugError(null)
                      // Mark as manually edited when user types
                      if (newSlug !== slugify(title)) {
                        setSlugManuallyEdited(true)
                      }
                    }}
                    onBlur={() => {
                      // If user clears the slug, allow auto-generation again
                      if (!slug.trim()) {
                        setSlugManuallyEdited(false)
                      }
                    }}
                    className={cn(
                      "h-auto py-0 px-0 text-sm bg-transparent border-none shadow-none rounded-none focus-visible:ring-0 focus-visible:ring-offset-0 placeholder:text-muted-foreground/40 w-auto min-w-[60px]",
                      validationErrors.slug && "!text-destructive placeholder:!text-destructive/50"
                    )}
                    placeholder={t('placeholders.slug')}
                    data-cy={sel('blockEditor.header.slugInput')}
                    style={{ width: slug ? `${Math.max(slug.length, 4)}ch` : '60px' }}
                    aria-invalid={Boolean(slugError)}
                  />
                  {slugError && (
                    <span role="alert" className="ml-2 text-xs" data-cy="builder-slug-error">{slugError}</span>
                  )}
                  {/* External link - only for public entities */}
                  {isPublicEntity && publicUrl && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-5 w-5 p-0 ml-1 text-muted-foreground hover:text-foreground"
                      asChild
                      data-cy={sel('blockEditor.header.externalLink')}
                    >
                      <Link href={publicUrl} target="_blank">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Center: View Mode Toggle + Viewport Toggle */}
          <div className="flex items-center gap-3">
            {/* View Mode Tabs (Preview | Settings) */}
            <div
              className="bg-muted p-1 rounded-lg flex items-center text-sm font-medium"
              data-cy={sel('blockEditor.header.viewToggle')}
            >
              <button
                className={cn(
                  'px-3 py-1.5 rounded-md transition-colors flex items-center gap-2 cursor-pointer',
                  viewMode === 'preview'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted-foreground/10'
                )}
                onClick={() => handleViewModeChange('preview')}
                data-cy={sel('blockEditor.header.viewPreview')}
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{t('viewMode.preview')}</span>
              </button>
              <button
                className={cn(
                  'px-3 py-1.5 rounded-md transition-colors flex items-center gap-2 cursor-pointer',
                  viewMode === 'settings'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted-foreground/10'
                )}
                onClick={() => handleViewModeChange('settings')}
                data-cy={sel('blockEditor.header.viewSettings')}
              >
                <Settings className="h-3.5 w-3.5" />
                <span>{t('viewMode.settings')}</span>
              </button>
            </div>

            {/* Viewport Toggle (only in Preview mode) */}
            {viewMode === 'preview' && (
              <ViewportToggle
                value={viewportMode}
                onChange={setViewportMode}
              />
            )}
          </div>

          {/* Right: Status & Actions */}
          <div className="flex items-center gap-3 flex-1 justify-end">
            {/* Status Indicator */}
            <div
              className="flex items-center gap-2 mr-2"
            >
              <span
                className={cn(
                  'w-2 h-2 rounded-full',
                  status === 'published' && 'bg-green-500',
                  status === 'draft' && 'bg-gray-400',
                  status === 'scheduled' && 'bg-blue-500',
                  status === 'archived' && 'bg-red-500'
                )}
                data-cy={sel('blockEditor.header.statusDot')}
              />
              <span
                className="text-xs font-medium text-muted-foreground uppercase tracking-wide"
                data-cy={sel('blockEditor.header.statusLabel')}
              >
                {statusOptions.find(o => o.value === status)?.label || status}
              </span>
            </div>

            {/* Save Draft Button */}
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveDraft}
              disabled={saveMutation.isPending || checkingHooks}
              data-cy={sel('blockEditor.header.saveButton')}
            >
              {t('header.actions.saveDraft')}
            </Button>

            {/* Publish/Update Button */}
            <Button
              size="sm"
              onClick={status === 'published' ? handleSave : handlePublish}
              disabled={saveMutation.isPending || checkingHooks}
              data-cy={sel('blockEditor.header.publishButton')}
            >
              <span>{status === 'published' ? t('header.actions.update') : t('header.actions.publish')}</span>
              <Save className="h-4 w-4 ml-2" />
            </Button>

          </div>
        </div>
      </header>

      {/* Main Layout: three columns from xl; below it, with the side menu open, they do not fit, so they stack and this area scrolls */}
      <div className="flex flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        {/* Left Sidebar - Always visible with tabs inside */}
        <div className="h-80 w-full shrink-0 overflow-hidden border-b shadow-sm xl:h-auto xl:w-80 xl:border-b-0 xl:border-r">
          <BlockPicker
            TreeView={TreeView}
            blocks={availableBlocks}
            onAddBlock={handleAddBlock}
            onAddPattern={handleAddPattern}
            entityConfig={entityConfig}
            entityFields={entityFields}
            onEntityFieldChange={handleEntityFieldChange}
            showFieldsTab={!!showFieldsOption}
            showPatternsTab={showPatternsTab}
            // TreeView props for Layout tab
            pageBlocks={blocks}
            selectedBlockId={selectedBlockId}
            selectedBlockIds={selectedBlockIds}
            onSelectBlock={handleSelectBlock}
            onReorderBlocks={handleReorderBlocks}
            onCopyBlock={handleCopyBlock}
            onDuplicateBlock={handleDuplicateBlock}
            onRemoveBlock={handleRemoveBlock}
            onPasteBlock={handlePasteBlocks}
            clipboardCount={clipboardCount}
          />
        </div>

        {/* Center - Preview or Settings */}
        <div className="relative h-96 shrink-0 overflow-hidden xl:h-auto xl:flex-1">
          {/* Preview Mode - Single canvas with variable width for viewport simulation */}
          <div
            className={cn(
              "h-full overflow-y-auto bg-muted/30",
              viewMode !== 'preview' && "hidden"
            )}
            data-cy={sel('blockEditor.previewCanvas.container')}
          >
            {/* Viewport wrapper with dynamic width */}
            <div
              className="mx-auto transition-[width] duration-200 min-h-full"
              style={{
                width: viewportMode === 'mobile' ? '375px' : '100%',
                maxWidth: '100%'
              }}
              data-cy={sel('blockEditor.previewCanvas.viewport', { mode: viewportMode })}
            >
              <div className="min-h-full bg-background">
                <BlockPreviewCanvas
                  blocks={blocks}
                  selectedBlockIds={selectedBlockIds}
                  onSelectBlock={handleSelectBlock}
                  onMoveUp={handleMoveBlockUp}
                  onMoveDown={handleMoveBlockDown}
                  onCopy={handleCopyBlock}
                  onDuplicate={handleDuplicateBlock}
                  onRemove={handleRemoveBlock}
                />
              </div>
            </div>
          </div>

          {/* Batch Action Bar */}
          {viewMode === 'preview' && selectedBlockIds.size > 1 && (
            <BatchActionBar
              selectedCount={selectedBlockIds.size}
              onCopy={handleCopySelected}
              onDuplicate={handleDuplicateSelected}
              onDelete={handleDeleteSelected}
              onClearSelection={handleClearSelection}
              clipboardCount={clipboardCount}
              onPaste={handlePasteBlocks}
            />
          )}

          {/* Settings Mode */}
          <div className={cn("h-full", viewMode !== 'settings' && "hidden")}>
            <ConfigPanel
              entityConfig={entityConfig}
              entityFields={entityFields}
              hiddenFields={hiddenFields}
              onEntityFieldChange={handleEntityFieldChange}
              pageSettings={pageSettings}
              onPageSettingsChange={setPageSettings}
            />
          </div>
        </div>

        {/* Right Sidebar - Block Settings */}
        <div className="w-full shrink-0 overflow-hidden border-t shadow-sm xl:w-96 xl:shrink xl:border-l xl:border-t-0">
          <BlockSettingsPanel
            block={selectedBlock}
            selectedCount={selectedBlockIds.size}
            onUpdateProps={(props) => {
              if (selectedBlockId) {
                handleUpdateBlockProps(selectedBlockId, props)
              }
            }}
            onRemove={() => {
              if (selectedBlockId) {
                handleRemoveBlock(selectedBlockId)
              }
            }}
            onClose={handleClearSelection}
            flushRef={flushSettingsRef}
          />
        </div>
      </div>
    </div>
  )
}
