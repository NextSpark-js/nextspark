/**
 * @jest-environment jsdom
 *
 * #642: the dashboard list reads one page at a time, whatever the rows the entity has (it used to read the newest 50):
 * - the pager asks the API for that page, with the page size of the entity config (10 by default);
 * - a new search or filter starts again at page 1 (the page it was on may not exist in the new rows);
 * - a click on a sortable column asks the API for that order, and goes back to page 1;
 * - the page left empty by deleting its last row is replaced by the new last page.
 */
import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'

const mockListEntityData = jest.fn()
const mockDeleteEntityData = jest.fn()
let mockFilters: Record<string, unknown> = {}
let mockTableProps: any = null

const CONFIG = {
  slug: 'pages',
  enabled: true,
  names: { singular: 'Page', plural: 'Pages' },
  access: {},
  ui: { dashboard: { filters: [], pageSize: 20 }, features: { bulkOperations: false } },
  fields: [],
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
  deleteEntityData: (...args: unknown[]) => mockDeleteEntityData(...args),
  duplicateEntityData: jest.fn(),
  entityMutations: 0,
}))
// The table is the one place the pager and the sort header live: the test drives it through the props the list gives it
jest.mock('@/core/components/entities/EntityTable', () => ({
  EntityTable: (props: unknown) => {
    mockTableProps = props
    return <div data-testid="table">{(props as { data: Array<{ id: string }> }).data.map(row => row.id).join(',')}</div>
  },
}))
jest.mock('@/core/components/entities/EntityBulkActions', () => ({ EntityBulkActions: () => null }))
jest.mock('@/core/components/shared/SearchInput', () => ({ SearchInput: () => null }))
jest.mock('@/core/components/shared/MultiSelectFilter', () => ({ MultiSelectFilter: () => null }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

import { EntityListWrapper } from '@/core/components/entities/wrappers/EntityListWrapper'

const answer = (ids: string[], page: number, total: number) => ({ data: ids.map(id => ({ id })), info: { page, total } })
const lastRequest = () => mockListEntityData.mock.calls.at(-1)![1]
const view = () => render(<EntityListWrapper entityType="pages" />)

beforeEach(() => {
  mockFilters = {}
  mockTableProps = null
  mockListEntityData.mockReset().mockResolvedValue(answer(['a'], 1, 95))
  mockDeleteEntityData.mockReset().mockResolvedValue(undefined)
})

test('asks for the first page with the configured size, and the pager shows every row the list has', async () => {
  view()
  await waitFor(() => expect(screen.getByTestId('table').textContent).toBe('a'))
  expect(lastRequest()).toMatchObject({ page: 1, limit: 20 })
  expect(mockTableProps.pagination).toMatchObject({ pageSize: 20, currentPage: 1, totalItems: 95 })
})

test('the next page is requested from the API, not cut from rows already loaded', async () => {
  view()
  await waitFor(() => expect(mockTableProps.pagination.totalItems).toBe(95))
  mockListEntityData.mockResolvedValue(answer(['b'], 2, 95))
  await act(async () => mockTableProps.pagination.onPageChange(2))
  await waitFor(() => expect(screen.getByTestId('table').textContent).toBe('b'))
  expect(lastRequest()).toMatchObject({ page: 2, limit: 20 })
})

test('a new page size goes back to page 1', async () => {
  view()
  await waitFor(() => expect(mockTableProps.pagination.totalItems).toBe(95))
  await act(async () => mockTableProps.pagination.onPageChange(3))
  await act(async () => mockTableProps.pagination.onPageSizeChange(50))
  await waitFor(() => expect(lastRequest()).toMatchObject({ page: 1, limit: 50 }))
})

test('a search typed from page 3 asks for page 1 (and does not ask for page 3 of the new search)', async () => {
  const { rerender } = view()
  await waitFor(() => expect(mockTableProps.pagination.totalItems).toBe(95))
  await act(async () => mockTableProps.pagination.onPageChange(3))
  await waitFor(() => expect(lastRequest()).toMatchObject({ page: 3 }))
  mockListEntityData.mockClear()
  mockFilters = { search: 'about' }
  rerender(<EntityListWrapper entityType="pages" />)
  await waitFor(() => expect(mockListEntityData).toHaveBeenCalled())
  expect(mockListEntityData.mock.calls.map(([, params]) => params.page)).toEqual([1])
  expect(lastRequest().filters).toEqual({ search: 'about' })
})

test('a click on a sortable column asks for that order, from page 1', async () => {
  view()
  await waitFor(() => expect(mockTableProps.pagination.totalItems).toBe(95))
  await act(async () => mockTableProps.pagination.onPageChange(2))
  await act(async () => mockTableProps.onSort('title', 'desc'))
  await waitFor(() => expect(lastRequest()).toMatchObject({ page: 1, sortBy: 'title', sortOrder: 'desc' }))
  expect(mockTableProps.currentSort).toEqual({ field: 'title', direction: 'desc' })
})

test('deleting the last row of the last page shows the new last page', async () => {
  mockListEntityData.mockResolvedValue(answer(['x'], 2, 21))
  view()
  await waitFor(() => expect(mockTableProps.pagination.totalItems).toBe(21))
  await act(async () => mockTableProps.pagination.onPageChange(2))
  mockListEntityData.mockResolvedValueOnce(answer([], 2, 20)).mockResolvedValue(answer(['y'], 1, 20))
  await act(async () => { await mockTableProps.onDelete('x') })
  await waitFor(() => expect(lastRequest()).toMatchObject({ page: 1 }))
  await waitFor(() => expect(screen.getByTestId('table').textContent).toBe('y'))
})

test('a slower answer to an earlier request does not replace the rows of the last one (quick clicks on the pager)', async () => {
  view()
  await waitFor(() => expect(mockTableProps.pagination.totalItems).toBe(95))
  const pending: Record<number, (value: unknown) => void> = {}
  mockListEntityData.mockImplementation((_type: string, params: { page: number }) => new Promise(resolve => { pending[params.page] = resolve }))
  await act(async () => mockTableProps.pagination.onPageChange(2))
  await act(async () => mockTableProps.pagination.onPageChange(3))
  await act(async () => pending[3](answer(['three'], 3, 95)))
  await waitFor(() => expect(screen.getByTestId('table').textContent).toBe('three'))
  await act(async () => pending[2](answer(['two'], 2, 95)))
  expect(screen.getByTestId('table').textContent).toBe('three')
  expect(mockTableProps.pagination.currentPage).toBe(3)
})
