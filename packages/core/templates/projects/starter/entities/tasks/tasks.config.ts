/**
 * Task Entity Configuration - Starter Theme
 *
 * 5-section structure for entity configuration.
 * All table names, API paths, and metadata are derived automatically from slug.
 */

import { CheckSquare } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { taskFields } from './tasks.fields'

export const taskEntityConfig: EntityConfig = {
  // ==========================================
  // 1. BASIC IDENTIFICATION
  // ==========================================
  slug: 'tasks', // Single source of truth - derives tableName, apiPath, metaTableName, i18nNamespace
  enabled: true,
  names: {
    singular: 'task',
    plural: 'Tasks',
  },
  icon: CheckSquare,

  // ==========================================
  // 2. ACCESS AND SCOPE CONFIGURATION
  // ==========================================
  access: {
    // If accessible without authentication. Anonymous reads (the public list and archive, and GET /api/v1/tasks without a session)
    // list only the rows whose `status` is 'published'. The statuses of tasks (todo, in-progress, review, done, blocked) have no
    // 'published', so making this entity public lists nothing until you add that option to `status` in tasks.fields.ts;
    // `nextspark prepare` warns about it.
    public: false,
    api: true, // If has external API via API key
    metadata: true, // If supports metadata system
    shared: false, // CASE 2: Any authenticated user can access all records (no userId filter)
  },

  // ==========================================
  // 3. UI/UX FEATURES
  // ==========================================
  ui: {
    dashboard: {
      showInMenu: true,
      showInTopbar: true,
      // `filterable` below turns the feature on; this says what to filter by.
      // Without it the list renders no filter controls at all, which is what
      // the UAT specs (and the cypress entities fixture) already expect.
      filters: [
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect' },
      ],
    },
    public: {
      hasArchivePage: false,
      hasSinglePage: false,
    },
    features: {
      searchable: true,
      sortable: true,
      filterable: true,
      bulkOperations: true,
      importExport: false,
    },
  },

  // ==========================================
  // 4. PERMISSIONS SYSTEM
  // ==========================================
  // Permissions are now centralized in permissions.config.ts
  // See: config/permissions.config.ts -> entities.tasks

  // ==========================================
  // FIELDS (imported from separate file)
  // ==========================================
  fields: taskFields,

  // ==========================================
  // AUTOMATIC SYSTEM DERIVATIONS
  // ==========================================
  // The following properties are automatically derived from the slug:
  // - tableName: 'tasks' (slug)
  // - metaTableName: 'tasks_metas' (slug + '_metas')
  // - apiPath: '/api/v1/tasks' (slug API Route)
  // - i18nNamespace: 'tasks' (slug as namespace)
  // - foreignKey in metadata: 'entityId' (generic for all entities)
}
