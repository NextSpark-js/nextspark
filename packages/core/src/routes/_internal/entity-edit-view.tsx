'use client'

import { BuilderEditorView } from '@nextsparkjs/core/components/dashboard/block-editor/builder-editor-view'
import { EntityEditFormView } from './entity-edit-form-view'

/**
 * The edit form of one entity's dashboard, with the block editor for the entities that have a builder. The generated
 * host's per-entity routes pass their entity's slug and read `id` from theirs; those of an entity with no builder
 * render entity-edit-form-view instead (#586).
 */
export function EntityEditView({ entity, id }: { entity: string; id: string }) {
  return (
    <EntityEditFormView
      entity={entity}
      id={id}
      renderBuilder={({ entitySlug, entityConfig, id: entityId }) => <BuilderEditorView entitySlug={entitySlug} entityConfig={entityConfig} id={entityId} mode="edit" />}
    />
  )
}
