/**
 * #667: the rows follow the search once the typing pauses (the same 300 ms as the URL write), not every key. Typing
 * "Tarea 63" sent one request per character; now it sends the first page and then one request for the whole text.
 * A filter other than the search still loads at once (#664, see EntityList.filter-clear).
 */
import React from 'react'
import { render, screen, waitFor, act } from '@testing-library/react'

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

test('a search typed key by key asks for the rows once, when the typing pauses', async () => {
  window.history.pushState({}, '', '/dashboard/tasks')
  mockFilters = {}
  mockListEntityData.mockReset().mockResolvedValue({ data: [{ id: 'row' }], info: { page: 1, total: 1 } })
  const { rerender } = render(<EntityListWrapper entityType="tasks" />)
  await waitFor(() => expect(mockListEntityData).toHaveBeenCalledTimes(1))

  jest.useFakeTimers()
  try {
    for (const typed of ['T', 'Ta', 'Tare', 'Tarea 6', 'Tarea 63']) {
      mockFilters = { search: typed }
      rerender(<EntityListWrapper entityType="tasks" />)
      act(() => { jest.advanceTimersByTime(50) })
    }
    expect(mockListEntityData).toHaveBeenCalledTimes(1)
    act(() => { jest.advanceTimersByTime(300) })
  } finally {
    jest.useRealTimers()
  }
  await waitFor(() => expect(mockListEntityData).toHaveBeenCalledTimes(2))
  expect(lastRequest().filters).toEqual({ search: 'Tarea 63' })
})
