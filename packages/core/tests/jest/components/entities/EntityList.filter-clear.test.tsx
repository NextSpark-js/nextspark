/**
 * #664: a filter cleared in the list loads the rows without it at once. The hook writes the cleared filter to the URL
 * after its debounce, so for a moment the URL still has the value the state no longer does. That is the user's
 * change catching up, not the filters failing to sync: the list must not hold its load back for it, because nothing
 * re-renders it when the URL does change.
 */
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'

const mockListEntityData = jest.fn()
let mockFilters: Record<string, unknown> = {}

const CONFIG = {
  slug: 'tasks',
  enabled: true,
  names: { singular: 'Task', plural: 'Tasks' },
  access: {},
  ui: { dashboard: { filters: [{ field: 'status', type: 'multiSelect' }], pageSize: 20 }, features: { bulkOperations: false, filterable: true } },
  fields: [{ name: 'status', type: 'select', display: { label: 'Status' }, options: [{ value: 'todo', label: 'To Do' }] }],
}

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isLoading: false }) }))
jest.mock('@/core/hooks/useEntityConfig', () => ({ useEntityConfig: () => ({ config: CONFIG, isLoading: false, error: null }) }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 'team-1', isReady: true }) }))
jest.mock('@/core/hooks/useUrlFilters', () => ({ useUrlFilters: () => ({ filters: mockFilters, setFilter: jest.fn() }) }))
jest.mock('@/core/lib/permissions/hooks', () => ({ usePermission: () => true }))
jest.mock('@/core/lib/api/entities', () => ({
  listEntityData: (...args: unknown[]) => mockListEntityData(...args),
  deleteEntityData: jest.fn(),
  duplicateEntityData: jest.fn(),
  entityMutations: 0,
}))
jest.mock('@/core/components/entities/EntityTable', () => ({
  EntityTable: (props: unknown) => <div data-testid="table">{(props as { data: Array<{ id: string }> }).data.map(row => row.id).join(',')}</div>,
}))
jest.mock('@/core/components/entities/EntityBulkActions', () => ({ EntityBulkActions: () => null }))
jest.mock('@/core/components/shared/SearchInput', () => ({ SearchInput: () => null }))
jest.mock('@/core/components/shared/MultiSelectFilter', () => ({ MultiSelectFilter: () => null }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

import { EntityListWrapper } from '@/core/components/entities/wrappers/EntityListWrapper'

const lastRequest = () => mockListEntityData.mock.calls.at(-1)![1]

test('clearing a filter asks for the rows without it while the URL still carries the value', async () => {
  window.history.pushState({}, '', '/dashboard/tasks?status=todo')
  mockFilters = { status: ['todo'] }
  mockListEntityData.mockReset().mockImplementation(async (_slug: string, params: { filters?: unknown }) =>
    ({ data: [{ id: params.filters ? 'only-todo' : 'all' }], info: { page: 1, total: 1 } }))
  const { rerender } = render(<EntityListWrapper entityType="tasks" />)
  await waitFor(() => expect(screen.getByTestId('table').textContent).toBe('only-todo'))
  expect(lastRequest().filters).toEqual({ status: 'todo' })

  // the user clears it: the state is empty now, and the URL has not been written yet
  mockFilters = { status: [] }
  rerender(<EntityListWrapper entityType="tasks" />)
  await waitFor(() => expect(screen.getByTestId('table').textContent).toBe('all'))
  expect(lastRequest().filters).toBeUndefined()
})
