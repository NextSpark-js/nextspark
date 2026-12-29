/** The dashboard shell gets the children declared as a ChildEntityDefinition, so their parent's page can draw them. */
import React from 'react'

jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('next/headers', () => ({ headers: async () => new Headers() }))
jest.mock('@nextsparkjs/core/lib/permissions/init', () => ({ isValidPermission: () => true }))
jest.mock('@nextsparkjs/core/lib/auth/request-session', () => ({}))
jest.mock('@nextsparkjs/core/lib/entities/queries', () => ({ setEntityRegistry: jest.fn() }))
jest.mock('@nextsparkjs/core/components/dashboard/layouts/DashboardShell', () => ({ DashboardShell: () => null }))
jest.mock('@nextsparkjs/registries/entity-registry', () => ({
  ENTITY_METADATA: {},
  ENTITY_REGISTRY: {
    tasks: { config: { slug: 'tasks', enabled: true, fields: [], names: { singular: 'Task', plural: 'Tasks' } } },
    notes: { config: { table: 'notes', showInParentView: true, hasOwnRoutes: false, fields: [], display: { title: 'Notes', mode: 'table' } } },
  },
}))

import { MainDashboardShell } from '../../../src/routes/_internal/dashboard-main-shared'

it('the shell receives the child under its registry name, disabled', () => {
  const shell = MainDashboardShell({ children: null }) as React.ReactElement<{ entities: { slug: string; enabled: boolean }[] }>
  expect(shell.props.entities.map(({ slug, enabled }) => [slug, enabled])).toEqual([['tasks', true], ['notes', false]])
})
