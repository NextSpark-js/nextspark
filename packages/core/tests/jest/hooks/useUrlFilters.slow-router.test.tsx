/**
 * #664: the filters reach the URL through a debounce, and the router hands the new query back some time later. What
 * comes back is the echo of what the hook wrote: it must not overwrite what the user did meanwhile (clearing the
 * filter, typing one more character). A change that did not come from the hook (back and forward) still updates it.
 */
import React, { useMemo, useSyncExternalStore } from 'react'
import { renderHook, act } from '@testing-library/react'

const LATENCY = 500 // slower than the debounce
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

describe('useUrlFilters, router slower than the debounce', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    store.search = ''
    store.replaced = []
    store.listeners.clear()
  })
  afterEach(() => jest.useRealTimers())

  it('a filter cleared back to the URL value while the router answers still reaches the URL', () => {
    const { result } = renderHook(() => useUrlFilters(schema))
    act(() => result.current.setFilter('status', ['todo']))
    advance(300) // write status=todo; the router answers at +500
    expect(store.replaced).toEqual(['status=todo'])
    act(() => result.current.clearFilter('status'))
    advance(300) // the debounced clear fires before the answer
    advance(500); advance(500); advance(500)
    expect(result.current.filters.status).toEqual([])
    expect(store.search).toBe('')
  })

  it('back to the original search text while the router answers still reaches the URL', () => {
    const { result } = renderHook(() => useUrlFilters(schema))
    act(() => result.current.setFilter('search', 'a'))
    advance(300)
    act(() => result.current.setFilter('search', ''))
    advance(300); advance(500); advance(500); advance(500)
    expect(result.current.filters.search).toBe('')
    expect(store.search).toBe('')
  })
})
