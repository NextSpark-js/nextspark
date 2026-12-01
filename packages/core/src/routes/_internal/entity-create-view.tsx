'use client'

import { BuilderEditorView } from '@nextsparkjs/core/components/dashboard/block-editor/builder-editor-view'
import { EntityCreateFormView } from './entity-create-form-view'

/**
 * The create form of one entity's dashboard, with the block editor for the entities that have a builder. The generated
 * host's per-entity routes pass their entity's slug; those of an entity with no builder render entity-create-form-view
 * instead (#586).
 */
export function EntityCreateView({ entity }: { entity: string }) {
  return (
    <EntityCreateFormView
      entity={entity}
      renderBuilder={({ entitySlug, entityConfig }) => <BuilderEditorView entitySlug={entitySlug} entityConfig={entityConfig} mode="create" />}
    />
  )
}
