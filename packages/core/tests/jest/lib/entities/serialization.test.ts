/**
 * Regression test for the entity-config serialization boundary.
 *
 * `serializeEntityConfig`/`serializeChildEntityConfig` feed the `entities`
 * prop that `apps/dev/src/app/dashboard/(main)/layout.tsx` passes into
 * `DashboardShell` ('use client'). `EntityConfig.hooks` / ChildEntityDefinition's
 * `hooks` hold live functions — if either serializer forwards them, React
 * throws "Functions cannot be passed directly to Client Components" the
 * moment ANY entity in the whole app declares hooks, crashing the dashboard
 * for every user (not just for that entity), since callers pass the full
 * entity list as one array. Caught end-to-end via /do:test-package on
 * 2026-09-03; this test pins the fix at the unit level so it can't regress
 * silently again.
 */
jest.mock('server-only', () => ({}))

import {
  childAsEntityConfig,
  deserializeEntityConfig,
  serializeEntityConfig,
  serializeChildEntityConfig,
} from '@/core/lib/entities/serialization'
import type { EntityConfig, ChildEntityDefinition } from '@/core/lib/entities/types'
import { CheckSquare } from 'lucide-react'
import * as z from 'zod'

const BASE_ENTITY: EntityConfig = {
  slug: 'tasks',
  enabled: true,
  names: { singular: 'Task', plural: 'Tasks' },
  icon: CheckSquare,
  access: { public: false, api: true },
  ui: {
    dashboard: { showInMenu: true, showInTopbar: true },
    public: { hasArchivePage: false, hasSinglePage: false },
    features: {
      searchable: true,
      sortable: true,
      filterable: true,
      bulkOperations: false,
      importExport: false,
    },
  },
  fields: [],
  hooks: {
    beforeCreate: [async () => ({ continue: true })],
    afterCreate: [async () => undefined],
  },
} as unknown as EntityConfig

describe('serializeEntityConfig', () => {
  it('strips hooks so no function crosses the Server -> Client boundary', () => {
    const serialized = serializeEntityConfig(BASE_ENTITY)

    expect(serialized).not.toHaveProperty('hooks')
    expect(JSON.stringify(serialized)).not.toContain('function')
  })

  it('still resolves iconName and i18nFallbackLocale as before', () => {
    const serialized = serializeEntityConfig(BASE_ENTITY)

    expect(serialized.iconName).toBe('CheckSquare')
    expect(serialized.i18nFallbackLocale).toBe('en')
  })

  it('is safe to pass through JSON (the real constraint React enforces)', () => {
    const serialized = serializeEntityConfig(BASE_ENTITY)
    expect(() => JSON.parse(JSON.stringify(serialized))).not.toThrow()
  })
})

describe('serializeEntityConfig with a childEntities block', () => {
  it('sends the block without its Zod schemas and hooks, and leaves the config as it was', () => {
    const lines: ChildEntityDefinition = {
      table: 'task_lines',
      fields: [{ name: 'quantity', type: 'number', required: true, validation: z.number().min(1) }],
      showInParentView: true,
      hasOwnRoutes: false,
      hooks: { afterCreate: [async () => {}] } as ChildEntityDefinition['hooks'],
      display: { title: 'Lines', mode: 'table' },
    }
    const config: EntityConfig = { ...BASE_ENTITY, childEntities: { lines } }

    expect(serializeEntityConfig(config).childEntities).toEqual({
      lines: {
        table: 'task_lines',
        fields: [{ name: 'quantity', type: 'number', required: true }],
        showInParentView: true,
        hasOwnRoutes: false,
        display: { title: 'Lines', mode: 'table' },
      },
    })
    expect(lines.fields[0].validation).toBeDefined()
    expect(lines.hooks).toBeDefined()
    expect(serializeEntityConfig(BASE_ENTITY)).not.toHaveProperty('childEntities')
  })
})

describe('serializeChildEntityConfig', () => {
  const CHILD_ENTITY = {
    slug: 'subtasks',
    parent: 'tasks',
    table: 'subtasks',
    fields: [],
    hooks: {
      beforeChildCreate: [async () => ({ continue: true })],
    },
  } as unknown as ChildEntityDefinition

  it('strips hooks the same way as serializeEntityConfig', () => {
    const serialized = serializeChildEntityConfig(CHILD_ENTITY)

    expect(serialized).not.toHaveProperty('hooks')
    expect(JSON.stringify(serialized)).not.toContain('function')
  })
})

it('a child config reaches the browser registry under its registry name, with its title and fields, and in no menu', () => {
  const child: ChildEntityDefinition = {
    table: 'notes', showInParentView: true, hasOwnRoutes: false,
    fields: [{ name: 'content', type: 'text', required: true, display: { label: 'Content', showInList: true, showInDetail: true, showInForm: true, order: 1 } }],
    display: { title: 'Notes', mode: 'table' },
    hooks: { afterCreate: [async () => {}] } as ChildEntityDefinition['hooks'],
  }
  // a Zod schema cannot cross to the browser: it stays on the server
  const checked = { ...child, fields: [{ ...child.fields[0], validation: z.string().min(2) }] }
  expect(serializeChildEntityConfig(checked).fields).toEqual(child.fields)
  const sent = serializeEntityConfig(childAsEntityConfig('notes', checked))
  expect(sent.fields).toEqual(child.fields)
  expect(JSON.parse(JSON.stringify(sent))).toEqual(sent)
  const config = deserializeEntityConfig(sent)
  expect(config).toMatchObject({ slug: 'notes', enabled: false, names: { plural: 'Notes' }, fields: child.fields })
  expect(config.ui.dashboard).toEqual({ showInMenu: false, showInTopbar: false })
  expect(config.ui.features.searchable).toBe(false)
})
