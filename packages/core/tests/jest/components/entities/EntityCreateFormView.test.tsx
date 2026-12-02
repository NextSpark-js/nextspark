/**
 * @jest-environment jsdom
 *
 * The create page of an entity without a builder (#586): the form view renders the entity's form once, and answers
 * notFound() for an entity the registry does not know, one that is disabled or one hidden from the dashboard.
 */
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'

const mockPush = jest.fn()
const notFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND') })
const wrapperRenders = jest.fn()
let mockConfig: unknown

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }), notFound: () => notFound() }))
jest.mock('@nextsparkjs/core/lib/entities/registry.client', () => ({ clientEntityRegistry: { get: () => mockConfig } }))
jest.mock('@nextsparkjs/core/lib/entities/client-config', () => ({ toClientEntityConfig: (c: unknown) => c }))
jest.mock('@nextsparkjs/core/components/entities/wrappers/EntityFormWrapper', () => ({
  EntityFormWrapper: ({ entityType, mode }: { entityType: string; mode: string }) => {
    wrapperRenders()
    return <form data-testid="form" data-entity={entityType} data-mode={mode} />
  },
}))

import { EntityCreateFormView } from '../../../../src/routes/_internal/entity-create-form-view'

const served = { slug: 'tasks', displayName: 'Task', features: { enabled: true, showInMenu: true } }

beforeEach(() => {
  notFound.mockClear()
  wrapperRenders.mockClear()
  mockConfig = served
})

it('renders the create form of the entity once', async () => {
  render(<EntityCreateFormView entity="tasks" />)
  const form = await screen.findByTestId('form')
  expect(form.dataset).toMatchObject({ entity: 'tasks', mode: 'create' })
  expect(wrapperRenders).toHaveBeenCalledTimes(1)
  expect(notFound).not.toHaveBeenCalled()
})

it.each([
  ['unknown to the registry', undefined],
  ['disabled', { ...served, features: { enabled: false, showInMenu: true } }],
  ['hidden from the dashboard', { ...served, features: { enabled: true, showInMenu: false } }],
])('answers notFound() for an entity that is %s', async (_label, entity) => {
  // notFound() throws while React renders and nothing here catches it: React reports it on the console
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
  mockConfig = entity
  try {
    expect(() => render(<EntityCreateFormView entity="tasks" />)).toThrow('NEXT_NOT_FOUND')
    await waitFor(() => expect(notFound).toHaveBeenCalled())
    expect(wrapperRenders).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
  }
})
