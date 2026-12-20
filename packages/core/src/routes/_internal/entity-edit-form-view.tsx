'use client'

import { notFound, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { ClientEntityConfig } from '@nextsparkjs/registries/entity-registry.client'
import { clientEntityRegistry } from '@nextsparkjs/core/lib/entities/registry.client'
import { toClientEntityConfig } from '@nextsparkjs/core/lib/entities/client-config'
import { EntityFormWrapper } from '@nextsparkjs/core/components/entities/wrappers/EntityFormWrapper'
import { getEntityData } from '@nextsparkjs/core/lib/api/entities'
import { useTeam } from '@nextsparkjs/core/hooks/useTeam'

/**
 * The edit form of one entity's dashboard, without the block editor: the generated host's per-entity routes of an
 * entity with no builder render this module, so its client graph holds no editor code (#586). An entity with a
 * builder renders entity-edit-view, a separate copy that imports the editor: one view handing the editor to the other
 * changed how the bundler merges the form field modules and added JavaScript to the list and detail routes.
 */
export function EntityEditFormView({ entity, id }: { entity: string; id: string }) {
  const router = useRouter()
  const { isReady: teamReady } = useTeam()
  const [entityConfig, setEntityConfig] = useState<ClientEntityConfig | null>(null)
  const [initialData, setInitialData] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)

  const entitySlug = entity
  const entityId = id

  useEffect(() => {
    // The record is requested once the team is chosen
    if (!teamReady) return
    async function loadEntityData() {
      if (!entitySlug || !entityId) {
        setLoading(false)
        return
      }

      try {
        // Load entity config (client-safe)
        // The dashboard shell has hydrated the registry with this entity's config (no other entity's code is imported here)
        const registered = clientEntityRegistry.get(entitySlug)
        const config = registered ? toClientEntityConfig(registered) : null

        if (!config) {
          setEntityConfig(null)
          setLoading(false)
          return
        }

        setEntityConfig(config)

        const data = await getEntityData(entitySlug, entityId, true)
        setInitialData(data as Record<string, unknown>)
      } catch (error) {
        console.error('Error loading entity:', error)
        setEntityConfig(null)
        setInitialData(null)
      } finally {
        setLoading(false)
      }
    }

    loadEntityData()
  }, [entitySlug, entityId, teamReady])

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    )
  }

  if (!entityConfig) {
    notFound()
  }

  if (!initialData) {
    notFound()
  }

  if (!entityConfig.features?.enabled) {
    notFound()
  }

  // Check if entity should be accessible via dashboard route
  // Entities with showInMenu: false are managed elsewhere (e.g., settings)
  if (!entityConfig.features?.showInMenu) {
    notFound()
  }

  // Use EntityFormWrapper for regular entities
  return (
    <EntityFormWrapper
      entityType={entitySlug}
      id={entityId}
      mode="edit"
      onSuccess={() => {
        // For edit, redirect to the entity detail view
        router.push(`/dashboard/${entitySlug}/${entityId}`)
      }}
      onError={(error) => {
        console.error(`Error updating ${entityConfig.displayName}:`, error)
      }}
    />
  )
}
