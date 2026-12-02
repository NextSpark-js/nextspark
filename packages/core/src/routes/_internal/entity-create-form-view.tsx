'use client'

import { notFound, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { ClientEntityConfig } from '@nextsparkjs/registries/entity-registry.client'
import { clientEntityRegistry } from '@nextsparkjs/core/lib/entities/registry.client'
import { toClientEntityConfig } from '@nextsparkjs/core/lib/entities/client-config'
import { EntityFormWrapper } from '@nextsparkjs/core/components/entities/wrappers/EntityFormWrapper'

/**
 * The create form of one entity's dashboard, without the block editor: the generated host's per-entity routes of an
 * entity with no builder render this module, so its client graph holds no editor code (#586). An entity with a
 * builder renders entity-create-view, a separate copy that imports the editor: one view handing the editor to the other
 * changed how the bundler merges the form field modules and added JavaScript to the list and detail routes.
 */
export function EntityCreateFormView({ entity }: { entity: string }) {
  const router = useRouter()
  const [entityConfig, setEntityConfig] = useState<ClientEntityConfig | null>(null)
  const [loading, setLoading] = useState(true)

  const entitySlug = entity

  useEffect(() => {
    async function loadEntityConfig() {
      if (!entitySlug) {
        setLoading(false)
        return
      }

      try {
        // The dashboard shell has hydrated the registry with this entity's config (no other entity's code is imported here)
        const config = clientEntityRegistry.get(entitySlug)
        setEntityConfig(config ? toClientEntityConfig(config) : null)
      } catch (error) {
        console.error('Error loading entity config:', error)
        setEntityConfig(null)
      } finally {
        setLoading(false)
      }
    }

    loadEntityConfig()
  }, [entitySlug])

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
      mode="create"
      onSuccess={(createdId) => {
        // For create, redirect to the entity detail view if we have the ID, otherwise to list
        if (createdId) {
          router.push(`/dashboard/${entitySlug}/${createdId}`)
        } else {
          router.push(`/dashboard/${entitySlug}`)
        }
      }}
      onError={(error) => {
        console.error(`Error creating ${entityConfig.displayName}:`, error)
      }}
    />
  )
}
