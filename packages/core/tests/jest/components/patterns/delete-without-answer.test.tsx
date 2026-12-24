/**
 * @jest-environment jsdom
 *
 * Deleting patterns when the request gets no answer shows the translated text, not the browser's "Failed to fetch".
 */
import React from 'react'
import { act, render, waitFor } from '@testing-library/react'

const mockDelete = jest.fn()
const mockError = jest.fn()
let mockBulkDelete: (ids: string[]) => Promise<void>
let mockConfirmDelete: (() => Promise<void>) | undefined
type Action = { onClick: (item: unknown) => void }
let mockDropdownActions: Action[]
const CONFIG = {
  slug: 'patterns',
  enabled: true,
  names: { singular: 'Pattern', plural: 'Patterns' },
  access: {},
  ui: { dashboard: { filters: [], columns: [] }, features: { bulkOperations: true } },
  fields: [],
}

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/dashboard/patterns' }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string, values?: { message?: string }) => values?.message ?? key }))
jest.mock('@/core/hooks/useEntityConfig', () => ({ useEntityConfig: () => ({ config: CONFIG, isLoading: false, error: null, isOverride: false }) }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 'team-1', isReady: true }) }))
jest.mock('@/core/hooks/useUrlFilters', () => ({ useUrlFilters: () => ({ filters: {}, setFilter: jest.fn() }) }))
jest.mock('@/core/lib/permissions/hooks', () => ({ usePermission: () => true }))
jest.mock('@/core/lib/api/entities', () => ({
  listEntityData: async () => ({ data: [{ id: 'p1', title: 'One' }] }),
  deleteEntityData: (...args: unknown[]) => mockDelete(...args),
}))
jest.mock('@/core/components/entities/EntityTable', () => ({
  EntityTable: ({ dropdownActions }: { dropdownActions: Action[] }) => { mockDropdownActions = dropdownActions; return null },
}))
jest.mock('@/core/components/entities/EntityBulkActions', () => ({
  EntityBulkActions: ({ config }: { config: { onDelete: typeof mockBulkDelete } }) => { mockBulkDelete = config.onDelete; return null },
}))
const mockDialog = ({ onConfirm }: { onConfirm: () => Promise<void> }) => { mockConfirmDelete = onConfirm; return null }
jest.mock('@/core/components/patterns/PatternDeleteDialog', () => ({ PatternDeleteDialog: (props: never) => mockDialog(props) }))
jest.mock('@/core/components/patterns', () => ({ PatternDeleteDialog: (props: never) => mockDialog(props) }))
jest.mock('@/core/components/shared/SearchInput', () => ({ SearchInput: () => null }))
jest.mock('@/core/components/shared/MultiSelectFilter', () => ({ MultiSelectFilter: () => null }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: (...args: unknown[]) => mockError(...args) } }))

import PatternsListPage from '@/core/components/patterns/pages/PatternsListPage'
import PatternsRoutePage from '../../../../src/routes/dashboard/(main)/patterns/page'
import { setNetworkTexts } from '@/core/lib/api/offline'

beforeEach(() => {
  setNetworkTexts('Sin conexión', 'Sin respuesta')
  mockError.mockClear()
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { setNetworkTexts('', ''); jest.restoreAllMocks() })

test.each([
  ['PatternsListPage', PatternsListPage],
  ['routes/dashboard/(main)/patterns/page', PatternsRoutePage],
])('%s: no answer gives the translated text, an API error its own', async (_name, Page) => {
  mockBulkDelete = undefined as never
  render(<Page />)
  await waitFor(() => expect(mockBulkDelete).toBeDefined())
  for (const [error, shown] of [[new TypeError('Failed to fetch'), 'Sin respuesta'], [new Error('In use'), 'In use']] as const) {
    mockDelete.mockRejectedValueOnce(error)
    await act(async () => { await mockBulkDelete(['p1']).catch(() => {}) })
    expect(mockError).toHaveBeenLastCalledWith(shown)

    // one pattern, from the row's menu (delete is its last action) and the dialog
    mockError.mockClear()
    mockDelete.mockRejectedValueOnce(error)
    act(() => mockDropdownActions.at(-1)!.onClick({ id: 'p1', title: 'One' }))
    await act(async () => { await mockConfirmDelete!() })
    expect(mockError).toHaveBeenLastCalledWith(shown)
  }
})
