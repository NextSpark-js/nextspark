/**
 * Pages that render in their place in the HTML (#724, #725): a registered route has no Suspense boundary from the layouts,
 * an unregistered one keeps it, and where Next.js's work store cannot be read no page is in place.
 */
import React, { Suspense } from 'react'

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
  expect(PageBoundary({ children: 'page' }).type).toBe(React.Fragment)
  store = { route: '/dashboard' }
  expect(PageBoundary({ children: 'page' }).type).toBe(Suspense)
  store = undefined // outside a render (no work store)
  expect(PageBoundary({ children: 'page' }).type).toBe(Suspense)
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
