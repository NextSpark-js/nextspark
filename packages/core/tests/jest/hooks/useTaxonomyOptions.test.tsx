/** @jest-environment jsdom */
/**
 * The category selector's options are the active team's (#585): the request waits for the team, and the team is in the key.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

let mockTeam: { isReady: boolean; currentTeam: { id: string } | null } | undefined
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => mockTeam }))
const mockFetch = jest.fn<(url: string) => Promise<Response>>()
jest.mock('@/core/lib/api/entities', () => ({ fetchWithTeam: (url: string) => mockFetch(url) }))

import { useTaxonomyOptions } from '@/core/hooks/useTaxonomyOptions'

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  return { wrapper }
}

describe('useTaxonomyOptions', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    mockFetch.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: [{ id: 'c1' }] }))))
  })

  test('requests nothing until the team is ready, and reports loading meanwhile', async () => {
    mockTeam = { isReady: false, currentTeam: null }
    const { wrapper } = setup()
    const { result, rerender } = renderHook(() => useTaxonomyOptions('post-categories', true), { wrapper })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(true)

    mockTeam = { isReady: true, currentTeam: { id: 't1' } }
    rerender()
    await waitFor(() => expect(result.current.data).toEqual({ data: [{ id: 'c1' }] }))
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  test('asks again when the team changes', async () => {
    mockTeam = { isReady: true, currentTeam: { id: 't1' } }
    const { wrapper } = setup()
    const { result, rerender } = renderHook(() => useTaxonomyOptions('post-categories', true), { wrapper })
    await waitFor(() => expect(result.current.data).toBeDefined())

    mockTeam = { isReady: true, currentTeam: { id: 't2' } }
    rerender()
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
  })

  test('with no TeamProvider it requests at once', async () => {
    mockTeam = undefined
    const { wrapper } = setup()
    renderHook(() => useTaxonomyOptions('post-categories', true), { wrapper })
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith('/api/v1/post-categories'))
  })
})
