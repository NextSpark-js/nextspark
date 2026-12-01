'use client'

import { notFound, useRouter } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import type { ClientEntityConfig } from '@nextsparkjs/registries/entity-registry.client'
import { clientEntityRegistry } from '@nextsparkjs/core/lib/entities/registry.client'
import { toClientEntityConfig } from '@nextsparkjs/core/lib/entities/client-config'
import { EntityFormWrapper } from '@nextsparkjs/core/components/entities/wrappers/EntityFormWrapper'
import { getEntityData } from '@nextsparkjs/core/lib/api/entities'
import { useTeam } from '@nextsparkjs/core/hooks/useTeam'

/**
 * The edit form of one entity's dashboard, without the block editor: the generated host's per-entity routes of an
 * entity with no builder render this module, so its client graph holds no editor code (#586). `renderBuilder` is how
 * entity-edit-view hands the editor over for the entities that have one.
 */
export function EntityEditFormView({ entity, id, renderBuilder }: { entity: string; id: string; renderBuilder?: (props: { entitySlug: string; entityConfig: ClientEntityConfig; id: string }) => ReactNode }) {
  const router = useRouter()
  const { isReady: teamReady } = useTeam()
  const [entityConfig, setEntityConfig] = useState<ClientEntityConfig | null>(null)
  const [initialData, setInitialData] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)

  const entitySlug = entity
  const entityId = id
  const hasBuilder = (config: ClientEntityConfig) => Boolean(renderBuilder && config.builder?.enabled)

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

        // For builder-enabled entities, the editor handles its own data fetching
        // For regular entities, fetch data here
        if (!hasBuilder(config)) {
          const data = await getEntityData(entitySlug, entityId, true)
          setInitialData(data as Record<string, unknown>)
        }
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

  // For non-builder entities, we need the initial data
  if (!hasBuilder(entityConfig) && !initialData) {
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

  // The builder-enabled entities' editor
  if (renderBuilder && hasBuilder(entityConfig)) return renderBuilder({ entitySlug, entityConfig, id: entityId })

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
