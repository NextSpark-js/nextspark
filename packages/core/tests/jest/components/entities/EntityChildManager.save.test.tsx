/**
 * @jest-environment jsdom
 *
 * The dialog of a child record closes once the record is saved. When the save fails it stays open, with what was typed
 * and the reason.
 */
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'

jest.mock('next-intl', () => {
  const translators = new Map<string, unknown>()
  return {
    useLocale: () => 'en',
    useMessages: () => ({}),
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, Object.assign((key: string) => `${namespace}.${key}`, { has: () => false }))
      return translators.get(namespace)
    },
  }
})
jest.mock('@/core/components/entities/EntityFieldRenderer', () => ({
  EntityFieldRenderer: ({ field, value, onChange, mode }: { field: { name: string }; value: unknown; onChange?: (value: string) => void; mode: string }) =>
    mode === 'form' ? <input aria-label={field.name} value={String(value ?? '')} onChange={event => onChange?.(event.target.value)} /> : <span>{String(value)}</span>,
}))

import { EntityChildManager } from '@/core/components/entities/EntityChildManager'
import { setNetworkTexts } from '@/core/lib/api/offline'
import type { ChildEntityDefinition, EntityConfig } from '@/core/lib/entities/types'

const parent = { slug: 'projects', names: { singular: 'Project', plural: 'Projects' }, icon: () => null, fields: [] } as unknown as EntityConfig
const child = {
  fields: [{ name: 'title', type: 'text', required: false, display: { label: 'Title', showInList: true, showInForm: true, showInDetail: true, order: 1 } }],
  display: { title: 'Tasks', mode: 'table' },
} as unknown as ChildEntityDefinition

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => {}); jest.spyOn(console, 'log').mockImplementation(() => {}) })
afterEach(() => jest.restoreAllMocks())

function open(onChildAdd: jest.Mock, props: Partial<React.ComponentProps<typeof EntityChildManager>> = {}) {
  render(<EntityChildManager parentEntityConfig={parent} parentEntityId="p1" childEntityName="tasks" childEntityConfig={child} childData={[]} onChildAdd={onChildAdd} {...props} />)
  fireEvent.click(screen.getByText('entities.childManager.addFirst'))
}
/** Types a title and saves: the answer comes when the test gives it. */
function save(title: string) {
  fireEvent.change(screen.getByLabelText('title'), { target: { value: title } })
  fireEvent.submit(screen.getByLabelText('title').closest('form')!)
}

test('a failed save keeps the dialog open with the text and the reason, and the next one closes it', async () => {
  const onChildAdd = jest.fn().mockRejectedValueOnce(new Error('Failed to create tasks: 500')).mockResolvedValueOnce(undefined)
  open(onChildAdd)
  await act(async () => save('Buy milk'))

  expect(screen.getByRole('dialog')).toBeTruthy()
  expect((screen.getByLabelText('title') as HTMLInputElement).value).toBe('Buy milk')
  expect(screen.getByText('Failed to create tasks: 500').closest('form')).toBeTruthy()

  await act(async () => save('Buy milk'))
  expect(onChildAdd).toHaveBeenLastCalledWith({ title: 'Buy milk' })
  expect(screen.queryByRole('dialog')).toBeNull()

  fireEvent.click(screen.getByText('entities.childManager.addFirst'))
  expect(screen.queryByText('Failed to create tasks: 500')).toBeNull()
})

test('without a connection it says so', async () => {
  setNetworkTexts('You are offline', 'The server did not answer')
  open(jest.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  await act(async () => save('Buy milk'))
  expect(screen.getByRole('dialog').textContent).toContain('The server did not answer')
})

test('it stays open while the save has no answer', async () => {
  let answer!: () => void
  open(jest.fn(() => new Promise<void>(resolve => { answer = resolve })))
  await act(async () => save('Buy milk'))
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.getByRole('dialog')).toBeTruthy()
  await act(async () => answer())
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a form of the project gets the reason, and the same empty data on every render', async () => {
  const seen: Array<Record<string, unknown>> = []
  const Custom = (props: { onSubmit: (data: unknown) => Promise<void>; error?: string | null; initialData: unknown }) => {
    seen.push(props)
    return <button onClick={() => { props.onSubmit({ title: 'x' }).catch(() => {}) }}>custom save</button>
  }
  open(jest.fn().mockRejectedValue(new Error('No room left')), { customFormComponent: Custom })
  await act(async () => { fireEvent.click(screen.getByText('custom save')) })
  expect(seen.at(-1)?.error).toBe('No room left')
  expect(new Set(seen.map(props => props.initialData)).size).toBe(1)
})

test('a delete that fails says why, and the record stays', async () => {
  const onChildDelete = jest.fn().mockRejectedValue(new Error('Not allowed'))
  render(<EntityChildManager parentEntityConfig={parent} parentEntityId="p1" childEntityName="tasks" childEntityConfig={child} childData={[{ id: 'c1', title: 'Buy milk' }]} onChildAdd={jest.fn()} onChildDelete={onChildDelete} />)
  fireEvent.keyDown(screen.getByText('Buy milk').closest('tr')!.querySelector('button')!, { key: 'Enter' })
  fireEvent.click(await screen.findByText('entities.childManager.delete'))
  const dialog = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog'))
  await act(async () => { fireEvent.click([...dialog.querySelectorAll('button')].find(button => /delete/i.test(button.textContent ?? ''))!) })
  expect(onChildDelete).toHaveBeenCalledWith('c1')
  expect(screen.getByText('Not allowed')).toBeTruthy()
  expect(screen.getByText('Buy milk')).toBeTruthy()

  // The notice is about the delete: it goes when the user moves on to another record
  fireEvent.click(document.querySelector('[data-cy="projects-tasks-add"]')!)
  expect(screen.queryByText('Not allowed')).toBeNull()
})
