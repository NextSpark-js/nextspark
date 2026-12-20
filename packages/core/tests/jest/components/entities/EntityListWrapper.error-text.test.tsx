/**
 * @jest-environment jsdom
 *
 * #722 - a failed load or delete of the list shows the error in the project's language: the wrapper translates the
 * code of the error the entity API client throws (entities.errors.<code>), not the English message it carries.
 */
import React from 'react'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import esEntities from '../../../../src/messages/es/entities.json'

const mockToastError = jest.fn()
const mockList = jest.fn()
const mockDelete = jest.fn()
const field = (name: string) => ({ name, type: 'text', required: false, display: { label: name, showInForm: true, showInList: true, showInDetail: true, order: 1 }, api: {} })
const CONFIG = { slug: 'tasks', enabled: true, names: { singular: 'Task', plural: 'Tasks' }, access: {}, ui: { dashboard: { filters: [], columns: [] }, features: { bulkOperations: false, searchable: false } }, fields: [field('title')] }

// `entities` is the namespace of the error texts, `entities.wrapper` the one of the wrapper's own
jest.mock('next-intl', () => {
  const lookup = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], esEntities)
  const translator = (namespace: string) => Object.assign((key: string, values?: Record<string, unknown>) => {
    const text = String(lookup(`${namespace === 'entities' ? '' : `${namespace.slice('entities.'.length)}.`}${key}`) ?? key)
    return text.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ''))
  }, { has: (key: string) => namespace === 'entities' && typeof lookup(key) === 'string' })
  return { useTranslations: (namespace: string) => translator(namespace), useLocale: () => 'es', useMessages: () => ({}) }
})
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/dashboard/tasks' }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
jest.mock('@/core/hooks/useEntityText', () => ({ useLocalizedEntityConfig: (config: unknown) => config }))
jest.mock('@/core/hooks/useEntityConfig', () => ({ useEntityConfig: () => ({ config: CONFIG, error: null, isLoading: false, isOverride: false }), clearEntityConfigCache: jest.fn() }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isLoading: false }) }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 'team-1', isReady: true }) }))
jest.mock('@/core/hooks/useUrlFilters', () => ({ useUrlFilters: () => ({ filters: {}, setFilter: jest.fn() }) }))
jest.mock('@/core/lib/permissions/hooks', () => ({ usePermission: () => true }))
jest.mock('@/core/lib/api/entities', () => ({
  entityMutations: 0,
  listEntityData: (...args: unknown[]) => mockList(...args),
  deleteEntityData: (...args: unknown[]) => mockDelete(...args),
  duplicateEntityData: jest.fn(),
}))
jest.mock('@/core/components/entities/EntityTable', () => ({
  EntityTable: ({ onDelete }: { onDelete: (id: string) => Promise<void> }) => <button onClick={() => onDelete('t1').catch(() => undefined)}>delete-row</button>,
}))
jest.mock('@/core/components/entities/EntityBulkActions', () => ({ EntityBulkActions: () => null }))
jest.mock('@/core/components/shared/SearchInput', () => ({ SearchInput: () => null }))
jest.mock('@/core/components/shared/MultiSelectFilter', () => ({ MultiSelectFilter: () => null }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: (...args: unknown[]) => mockToastError(...args) } }))

import { EntityListWrapper } from '@/core/components/entities/wrappers/EntityListWrapper'
import { hookError } from '@/core/hooks/hook-error'

const forbidden = () => hookError('ENTITY_FORBIDDEN', 'You do not have the necessary permissions to list these items.', { status: 403 })

it('a failed load shows the Spanish text of the error code', async () => {
  mockList.mockReset().mockRejectedValue(forbidden())
  render(<EntityListWrapper entityType="tasks" />)
  expect(await screen.findByText(`Error al cargar los datos: ${esEntities.errors.ENTITY_FORBIDDEN}`)).toBeTruthy()
})

it('a failed delete shows the Spanish text of the error code in the toast', async () => {
  mockList.mockReset().mockResolvedValue({ data: [], info: { total: 0 } })
  mockDelete.mockReset().mockRejectedValue(forbidden())
  render(<EntityListWrapper entityType="tasks" />)
  fireEvent.click(await screen.findByText('delete-row'))
  await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(`Error al eliminar: ${esEntities.errors.ENTITY_FORBIDDEN}`))
})
