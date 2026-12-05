/**
 * Entity Form Wrapper
 *
 * High-level wrapper that converts entityType string to entityConfig
 * and handles form submission logic
 *
 * Refactored to use useEntityConfig hook for better performance and consistency
 *
 * NOTE: Permission validation is now handled at the layout level
 * (each entity's generated dashboard layout, entity-permission-layout) for better security.
 * The layout validates permissions BEFORE this component renders.
 */

'use client'

import { useTranslations } from 'next-intl'
import React, { useCallback, useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { EntityForm } from '../EntityForm'
import { EntityDetailHeader } from '../EntityDetailHeader'
import { Alert, AlertDescription } from '../../ui/alert'
import { SkeletonEntityForm } from '../../ui/skeleton-form'
import { useAuth } from '../../../hooks/useAuth'
import { useEntityConfig } from '../../../hooks/useEntityConfig'
import { useTeam } from '../../../hooks/useTeam'
import { useOptionalTeamContext } from '../../../contexts/TeamContext'
import { getEntityData, createEntityData, updateEntityData } from '../../../lib/api/entities'

export interface EntityFormWrapperProps {
  entityType: string
  mode: 'create' | 'edit'
  id?: string
  initialData?: Record<string, unknown> // Allow pre-filled data for create mode
  onSuccess?: (createdId?: string) => void
  onError?: (error: Error) => void
  className?: string
  headerActions?: React.ReactNode // Additional actions to display in the header
}

export function EntityFormWrapper({
  entityType,
  mode,
  id,
  initialData: propsInitialData,
  onSuccess,
  onError,
  className,
  headerActions: additionalHeaderActions
}: EntityFormWrapperProps) {
  const text = useTranslations('entities.wrapper')
  // Nothing is requested while there is no user: during a sign-out the session store empties before the page is left,
  // and a load started then is answered with a 401.
  const { user } = useAuth()
  const signedIn = Boolean(user)

  const router = useRouter()

  // Use the new centralized hook for entity configuration
  const { config: entityConfig, isLoading: isLoadingConfig, error: configError, isOverride } = useEntityConfig(entityType)

  // Get current team ID for team-scoped operations like user selection
  const { teamId, isReady: teamReady } = useTeam()

  const [initialData, setInitialData] = useState<Record<string, unknown>>(propsInitialData || {})
  const [isLoadingData, setIsLoadingData] = useState(false)
  // Whether the load of the record for an edit form has finished (or failed)
  const [recordLoaded, setRecordLoaded] = useState(false)
  // Fields the API left out of the loaded record (hidden from this role by access.fieldVisibility, #325): the API
  // returns every column of the entity, null included, so an absent key can only be a hidden field.
  const [absentFields, setAbsentFields] = useState<string[]>([])
  // A create has no record to read that from: the fields access.fieldVisibility hides from the team role, which the API
  // refuses on a write (#671), so the form neither shows them nor sends their initial value
  const team = useOptionalTeamContext()
  const role = team?.userTeams.find(member => member.team.id === team.currentTeam?.id)?.role
  const hiddenFields = mode === 'create'
    ? (entityConfig?.access?.fieldVisibility ?? []).filter(rule => role && rule.roles.includes(role)).flatMap(rule => rule.hideFields)
    : absentFields
  // Last failed save, shown inside the form (#97 follow-up). Before, a 400 from
  // the API only reached console.error/onError and the Save button looked inert.
  const [submitError, setSubmitError] = useState<string | null>(null)

  // The latest onError, read by the load below without being one of its dependencies: a caller passes an inline
  // function, so a new one on every render of the caller would load the record again, show the skeleton and
  // mount the form a second time.
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  // Load initial data for edit mode or use provided initialData for create mode
  useEffect(() => {
    // If initialData was provided via props (quick create), use it
    if (propsInitialData && Object.keys(propsInitialData).length > 0) {
      setInitialData(propsInitialData)
      return
    }

    const loadInitialData = async () => {
      if (mode === 'edit' && id && entityConfig && signedIn && teamReady) {
        if (!entityConfig.enabled) {
          onErrorRef.current?.(new Error(text('disabled', { entity: entityType })))
          return
        }
        
        try {
          setIsLoadingData(true)
          if (process.env.NODE_ENV === 'development') console.log(`[EntityFormWrapper] Loading data for ${entityType} ${id} (override: ${isOverride})`)

          const data = await getEntityData(entityType, id)
          
          if (process.env.NODE_ENV === 'development') console.log(`[EntityFormWrapper] Loaded data:`, data)
          setInitialData(data || {})
          setAbsentFields(data ? entityConfig.fields.filter(field => !(field.name in data)).map(field => field.name) : [])
        } catch (error) {
          console.error(`[EntityFormWrapper] Error loading data for ${entityType} ${id}:`, error)
          onErrorRef.current?.(error instanceof Error ? error : new Error(text('loadDataFailed', { entity: entityType })))
        } finally {
          setRecordLoaded(true)
          setIsLoadingData(false)
        }
      }
    }

    loadInitialData()
  }, [mode, id, entityType, entityConfig, isOverride, propsInitialData, signedIn, teamReady, text])

  const handleSubmit = useCallback(async (data: Record<string, unknown>) => {
    setSubmitError(null)
    try {
      if (process.env.NODE_ENV === 'development') console.log(`[EntityFormWrapper] submit (${mode}) ${entityType}:`, data)

      // Hidden fields are neither rendered nor sent: their empty initial value would overwrite the stored one, or be refused
      const sent = Object.fromEntries(Object.entries(data).filter(([name]) => !hiddenFields.includes(name)))
      if (mode === 'create') {
        const created = await createEntityData(entityType, sent)
        
        onSuccess?.(created?.id)
      } else if (mode === 'edit' && id) {
        await updateEntityData(entityType, id, sent)
        
        onSuccess?.(id)
      }
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(text(mode === 'create' ? 'createEntityFailed' : 'editEntityFailed', { entity: entityType }))
      console.error(`❌ Failed to ${mode} ${entityType}:`, failure)
      setSubmitError(failure.message)
      onError?.(failure)
    }
  }, [entityType, mode, id, hiddenFields, onSuccess, onError, text])

  // An edit form waits for its record: rendered earlier it would show fields the record turns out not to have.
  // Only when it will load one (config known and enabled, signed in), so a config error still reaches the Alert below.
  const awaitingRecord = mode === 'edit' && !!id && !!entityConfig?.enabled && signedIn && !recordLoaded
    && !(propsInitialData && Object.keys(propsInitialData).length > 0)

  if (isLoadingConfig || isLoadingData || awaitingRecord) {
    // Calculate approximate field count based on entity type or default
    const fieldCount = entityConfig?.fields?.length || 8
    const hasTextareas = true // Most entities have description/notes fields
    const hasJsonFields = entityConfig?.fields?.some(field =>
      field.type === 'json' || field.name.includes('Values') || field.name.includes('Languages')
    ) || false

    return (
      <SkeletonEntityForm
        fieldCount={fieldCount}
        hasTextareas={hasTextareas}
        hasJsonFields={hasJsonFields}
      />
    )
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

  const customActions = additionalHeaderActions ? (
    <>{additionalHeaderActions}</>
  ) : undefined

  return (
    <div className="p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <EntityDetailHeader
          entityConfig={entityConfig}
          mode={mode}
          entity={mode === 'edit' && initialData.id ? {
            id: String(initialData.id),
            createdAt: initialData.createdAt as string | undefined,
            updatedAt: initialData.updatedAt as string | undefined,
            title: initialData.title as string | undefined,
            name: initialData.name as string | undefined,
            ...initialData,
          } : undefined}
          customActions={customActions}
        />

        <EntityForm
          entityConfig={entityConfig}
          mode={mode}
          initialData={initialData}
          onSubmit={handleSubmit}
          error={submitError}
          className={className}
          teamId={teamId}
          hiddenFields={hiddenFields}
        />
      </div>
    </div>
  )
}
