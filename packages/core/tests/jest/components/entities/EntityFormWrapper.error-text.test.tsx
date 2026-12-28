/**
 * @jest-environment jsdom
 *
 * #722 - a failed save shows its message in the project's language: the wrapper translates the code of the error the
 * entity API client throws (entities.errors.<code>), and a code with no catalog text shows the API's own message.
 */
import React from 'react'
import { render, waitFor, fireEvent, screen } from '@testing-library/react'
import esEntities from '../../../../src/messages/es/entities.json'

const mockUpdateEntityData = jest.fn()
const field = (name: string) => ({ name, type: 'text', required: false, display: { label: name, showInForm: true, showInList: true, showInDetail: true, order: 1 }, api: {} })
const CONFIG = { slug: 'tasks', enabled: true, names: { singular: 'Task', plural: 'Tasks' }, access: {}, ui: { dashboard: { filters: [], columns: [] }, features: {} }, fields: [field('title')] }

// `entities` is the namespace of the error texts, `entities.wrapper` the one of the wrapper's own
jest.mock('next-intl', () => {
  const lookup = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], esEntities)
  const translator = (namespace: string) => Object.assign((key: string) => String(lookup(`${namespace === 'entities' ? '' : `${namespace.slice('entities.'.length)}.`}${key}`) ?? key), { has: (key: string) => namespace === 'entities' && typeof lookup(key) === 'string' })
  return { useTranslations: (namespace: string) => translator(namespace), useLocale: () => 'es', useMessages: () => ({}) }
})
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/dashboard/tasks' }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isLoading: false }) }))
jest.mock('@/core/hooks/useEntityConfig', () => ({ useEntityConfig: () => ({ config: CONFIG, error: null, isLoading: false, isOverride: false }) }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 'team-1', isReady: true }) }))
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => ({ currentTeam: { id: 'team-1' }, userTeams: [{ team: { id: 'team-1' }, role: 'member' }] }) }))
jest.mock('@/core/lib/api/entities', () => ({
  getEntityData: async () => ({ id: 't1', title: 'x' }),
  createEntityData: jest.fn(),
  updateEntityData: (...args: unknown[]) => mockUpdateEntityData(...args),
}))
jest.mock('@/core/components/entities/EntityFieldRenderer', () => ({ EntityFieldRenderer: () => null }))
jest.mock('@/core/components/entities/EntityDetailHeader', () => ({ EntityDetailHeader: () => null }))

import { EntityFormWrapper } from '@/core/components/entities/wrappers/EntityFormWrapper'
import { hookError } from '@/core/hooks/hook-error'

async function submitWith(error: unknown) {
  mockUpdateEntityData.mockReset().mockRejectedValue(error)
  const { container } = render(<EntityFormWrapper entityType="tasks" mode="edit" id="t1" onError={() => undefined} />)
  await waitFor(() => expect(container.querySelector('form')).not.toBeNull())
  fireEvent.submit(container.querySelector('form')!)
}

it('shows the Spanish text of the error code', async () => {
  await submitWith(hookError('ENTITY_FORBIDDEN', 'You do not have the necessary permissions to update this item.', { status: 403 }))
  expect(await screen.findByText(esEntities.errors.ENTITY_FORBIDDEN)).toBeTruthy()
})

it('shows the API message of a code with no catalog text', async () => {
  await submitWith(hookError('ENTITY_REQUEST_FAILED', 'Title is taken', { status: 409, serverMessage: 'Title is taken' }))
  expect(await screen.findByText('Title is taken')).toBeTruthy()
})

it('shows the message between the fields and the button, where the person who just pressed it is looking', async () => {
  await submitWith(hookError('ENTITY_REQUEST_FAILED', 'Title is taken', { status: 409, serverMessage: 'Title is taken' }))
  const alert = await screen.findByRole('alert')
  expect(alert.closest('form')).toBeTruthy()
  expect(alert.nextElementSibling?.querySelector('button[type=submit]')).toBeTruthy()
})
