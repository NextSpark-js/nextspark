/** @jest-environment jsdom */
/**
 * Pages that render in their place in the HTML (#724, #725): a registered route has no Suspense boundary from the layouts,
 * an unregistered one keeps it, and where Next.js's work store cannot be read no page is in place.
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { PageBoundary as LayoutBoundary } from '../../../src/routes/_internal/page-boundary'
import { renderInPlace as register } from '../../../src/lib/render-in-place'

let store: { route?: unknown } | undefined
jest.mock('next/dist/server/app-render/work-async-storage.external', () => ({ workAsyncStorage: { getStore: () => store } }))

/** A fresh registry: the module keeps its routes at module level. */
function load() {
  let lib!: typeof import('../../../src/lib/render-in-place')
  let boundary!: typeof import('../../../src/routes/_internal/page-boundary')
  jest.isolateModules(() => {
    lib = require('../../../src/lib/render-in-place')
    boundary = require('../../../src/routes/_internal/page-boundary')
  })
  return { ...lib, ...boundary }
}

beforeEach(() => { store = undefined })

test('a registered route is rendered in place, another one is not', () => {
  const { renderInPlace, isRenderedInPlace } = load()
  renderInPlace('/posts/[slug]')
  store = { route: '/posts/[slug]' }
  expect(isRenderedInPlace()).toBe(true)
  store = { route: '/posts/page/[page]' }
  expect(isRenderedInPlace()).toBe(false)
})

test('the layouts put the boundary around a page unless its route is registered', () => {
  const { renderInPlace, PageBoundary } = load()
  renderInPlace('/blog')
  store = { route: '/blog' }
  expect(PageBoundary({ children: 'page' }).props.inPlace).toBe(true)
  store = { route: '/dashboard' }
  expect(PageBoundary({ children: 'page' }).props.inPlace).toBe(false)
  store = undefined // outside a render (no work store)
  expect(PageBoundary({ children: 'page' }).props.inPlace).toBe(false)
})

test('the shape of the boundary is the one the layout was entered with: a refresh on another route does not remount what is below', () => {
  register('/blog')
  const Form = () => {
    const [text, setText] = React.useState('')
    return <input aria-label="title" value={text} onChange={event => setText(event.target.value)} />
  }
  // `PageBoundary` is read per render: the layout stays mounted while the route in progress changes (client navigation, then a refresh)
  const Layout = () => <LayoutBoundary><Form /></LayoutBoundary>
  store = { route: '/blog' }
  const { rerender } = render(<Layout />)
  fireEvent.change(screen.getByLabelText('title'), { target: { value: 'unsaved text' } })
  store = { route: '/dashboard/posts/create' }
  rerender(<Layout />)
  expect((screen.getByLabelText('title') as HTMLInputElement).value).toBe('unsaved text')
  // and the reverse: entered behind the boundary, then a refresh on a registered route
  const second = render(<Layout />)
  second.unmount()
  store = { route: '/dashboard' }
  const again = render(<Layout />)
  fireEvent.change(screen.getAllByLabelText('title').at(-1)!, { target: { value: 'kept' } })
  store = { route: '/blog' }
  again.rerender(<Layout />)
  expect((screen.getAllByLabelText('title').at(-1) as HTMLInputElement).value).toBe('kept')
})

test('without the route in the work store (the field is not there) every page keeps its boundary', () => {
  const { renderInPlace, isRenderedInPlace } = load()
  renderInPlace('/blog')
  for (const value of [{}, { route: undefined }, { route: 42 }, undefined]) {
    store = value
    expect(isRenderedInPlace()).toBe(false)
  }
})

test('without the Next.js module (it moved or was removed) every page keeps its boundary and nothing throws', () => {
  jest.resetModules()
  jest.doMock('next/dist/server/app-render/work-async-storage.external', () => { throw new Error("Cannot find module 'next/dist/server/app-render/work-async-storage.external'") })
  const lib = require('../../../src/lib/render-in-place') as typeof import('../../../src/lib/render-in-place')
  lib.renderInPlace('/blog')
  expect(lib.isRenderedInPlace()).toBe(false)
  jest.dontMock('next/dist/server/app-render/work-async-storage.external')
})
