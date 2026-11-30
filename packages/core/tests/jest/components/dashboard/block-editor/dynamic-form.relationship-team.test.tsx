/**
 * @jest-environment jsdom
 */

// #587: the items of a relationship field are the active team's: the request waits for the team and the team is in the key.

import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DynamicForm } from '@/core/components/dashboard/block-editor/dynamic-form'
import type { FieldDefinition } from '@/core/types/blocks'

let mockTeam: { isReady: boolean; currentTeam: { id: string } | null } | undefined
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => mockTeam }))
const mockFetch = jest.fn<(url: string) => Promise<Response>>()
jest.mock('@/core/lib/api/entities', () => ({ fetchWithTeam: (url: string) => mockFetch(url) }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key, useLocale: () => 'en' }))
jest.mock('@/core/lib/test', () => ({ sel: (path: string) => path }))
jest.mock('@/core/components/ui/image-upload', () => ({ ImageUpload: () => null }))
jest.mock('@/core/components/ui/rich-text-editor', () => ({ RichTextEditor: () => null }))
jest.mock('@/core/components/media/MediaLibrary', () => ({ MediaLibrary: () => null }))
jest.mock('@/core/components/dashboard/block-editor/array-field', () => ({ ArrayField: () => null }))

const fields = [
  { name: 'author', type: 'relationship', label: 'Author', targetEntity: 'authors', displayField: 'name', relationshipType: 'manyToMany' },
] as unknown as FieldDefinition[]

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const ui = () => (
    <QueryClientProvider client={client}>
      <DynamicForm fieldDefinitions={fields} values={{ author: [] }} onChange={() => {}} flushRef={{ current: null }} />
    </QueryClientProvider>
  )
  const view = render(ui())
  return { rerender: () => view.rerender(ui()) }
}

beforeEach(() => {
  mockFetch.mockReset()
  mockFetch.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: [{ id: 'a1', name: 'Ada' }] }))))
})

describe('relationship field', () => {
  test('requests nothing until the team is ready, and shows loading meanwhile', async () => {
    mockTeam = { isReady: false, currentTeam: null }
    const { rerender } = setup()
    expect(mockFetch).not.toHaveBeenCalled()
    expect(screen.getByText('loadingEntity')).toBeInTheDocument()

    mockTeam = { isReady: true, currentTeam: { id: 't1' } }
    rerender()
    expect(await screen.findByText('Ada')).toBeInTheDocument()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  test('asks again when the team changes', async () => {
    mockTeam = { isReady: true, currentTeam: { id: 't1' } }
    const { rerender } = setup()
    await screen.findByText('Ada')

    mockTeam = { isReady: true, currentTeam: { id: 't2' } }
    rerender()
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
  })
})
