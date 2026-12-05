/**
 * #664: the filters reach the URL through a debounce, and the router hands the new query back some time later. What
 * comes back is the echo of what the hook wrote: it must not overwrite what the user did meanwhile (clearing the
 * filter, typing one more character). A change that did not come from the hook (back and forward) still updates it.
 */
import React, { useMemo, useSyncExternalStore } from 'react'
import { renderHook, act } from '@testing-library/react'

const LATENCY = 50
const store = { search: '', listeners: new Set<() => void>(), replaced: [] as string[] }
const setSearch = (search: string) => {
  store.search = search
  store.listeners.forEach((listener) => listener())
}

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/tasks',
  useRouter: () => ({
    // the router answers later, as a navigation does: the new query is what useSearchParams then returns
    replace: (url: string) => {
      const query = url.includes('?') ? url.split('?')[1] : ''
      store.replaced.push(query)
      setTimeout(() => setSearch(query), LATENCY)
    },
  }),
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => {
        store.listeners.add(listener)
        return () => store.listeners.delete(listener)
      },
      () => store.search
    )
    return useMemo(() => new URLSearchParams(search), [search])
  },
}))

import { useUrlFilters } from '@nextsparkjs/core/hooks/useUrlFilters'

const schema = {
  status: { type: 'multiSelect', urlParam: 'status' },
  search: { type: 'search', urlParam: 'search' },
} as const

const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms) })

describe('useUrlFilters, the router answering after the debounce (#664)', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    store.search = ''
    store.replaced = []
    store.listeners.clear()
  })
  afterEach(() => jest.useRealTimers())

  it('keeps a filter cleared while the router is still answering the choice', () => {
    const { result } = renderHook(() => useUrlFilters(schema))
    act(() => result.current.setFilter('status', ['todo']))
    advance(300) // the debounce fires: the URL is written, and the router has not answered yet
    expect(store.replaced).toEqual(['status=todo'])

    act(() => result.current.clearFilter('status'))
    advance(LATENCY) // the answer to the first write arrives
    expect(result.current.filters.status).toEqual([])

    advance(300); advance(LATENCY)
    expect(store.replaced).toEqual(['status=todo', ''])
    expect(store.search).toBe('')
    expect(result.current.filters.status).toEqual([])
  })

  it('keeps the characters typed while the router is still answering the first ones', () => {
    const { result } = renderHook(() => useUrlFilters(schema))
    act(() => result.current.setFilter('search', 'a'))
    advance(300)
    act(() => result.current.setFilter('search', 'ab'))
    advance(LATENCY) // the answer for "a" arrives while "ab" is typed
    expect(result.current.filters.search).toBe('ab')

    advance(300); advance(LATENCY)
    expect(store.search).toBe('search=ab')
    expect(result.current.filters.search).toBe('ab')
  })

  it('keeps every character of a fast burst across two writes in flight', () => {
    const { result } = renderHook(() => useUrlFilters(schema))
    act(() => result.current.setFilter('search', 'a'))
    advance(300)
    act(() => result.current.setFilter('search', 'ab'))
    advance(300) // the second write goes out before the answer to the first one is processed
    act(() => result.current.setFilter('search', 'abc'))
    advance(LATENCY); advance(LATENCY)
    expect(result.current.filters.search).toBe('abc')
    advance(300); advance(LATENCY)
    expect(store.search).toBe('search=abc')
  })

  it('still follows a change of the URL that the hook did not write (back and forward)', () => {
    const { result } = renderHook(() => useUrlFilters(schema))
    act(() => setSearch('status=done'))
    expect(result.current.filters.status).toEqual(['done'])
    advance(300); advance(LATENCY)
    expect(store.replaced).toEqual([]) // adopting the URL does not write it back
  })

  it('writes a change made right after adopting a URL change', () => {
    const { result } = renderHook(() => useUrlFilters(schema))
    act(() => setSearch('status=done'))
    advance(300); advance(LATENCY)
    act(() => result.current.setFilter('search', 'x'))
    advance(300); advance(LATENCY)
    expect(store.search).toContain('search=x')
  })
})
