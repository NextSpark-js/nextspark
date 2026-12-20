/**
 * @jest-environment jsdom
 *
 * #598: on a phone-sized viewport the superadmin header has a menu button that opens the navigation the sidebar
 * renders (one list, `SuperadminNav`), as the devtools header does (#505), and the menu closes when the page changes.
 * The rows that were wider than a 375 px screen wrap (the layout itself is checked in a browser).
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'

let mockPathname = '/superadmin'
let mockRole = 'developer'

jest.mock('next-intl', () => {
  const read = (namespace: string, key: string) =>
    `${namespace}.${key}`.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), require('../../../../src/messages/en/index').default)
  return {
    useLocale: () => 'en',
    useMessages: () => require('../../../../src/messages/en/index').default,
    useTranslations: (namespace: string) => (key: string) => {
      const value = read(namespace, key)
      if (typeof value !== 'string') throw new Error(`missing ${namespace}.${key}`)
      return value
    },
  }
})
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname }))
jest.mock('@nextsparkjs/registries/plugin-registry.client', () => ({ getPluginNavItems: () => [] }))
jest.mock('@nextsparkjs/core/lib/auth-client', () => ({ useSession: () => ({ data: { user: { id: 'viewer', role: mockRole } } }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: React.ComponentProps<'a'>) => <a href={href as string} {...rest}>{children}</a> }))

import { SuperadminMobileHeader } from '@/core/components/superadmin/layouts/SuperadminMobileHeader'
import { SuperadminSidebar } from '@/core/components/superadmin/layouts/SuperadminSidebar'
import { PaginationControls } from '@/core/components/superadmin/filters/PaginationControls'
import en from '@/core/messages/en/index'

// jsdom has the element but not its methods: the `open` attribute is what a browser's showModal() and close() toggle
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open') }
})

afterEach(() => {
  cleanup()
  mockPathname = '/superadmin'
  mockRole = 'developer'
})

const menu = () => document.querySelector('[data-cy="superadmin-mobile-menu"]') as HTMLDialogElement
const hrefsOf = (root: ParentNode) => [...root.querySelectorAll('a')].map((link) => link.getAttribute('href')).filter(Boolean)

describe('SuperadminMobileHeader (#598)', () => {
  test('a menu button opens a drawer with every link of the sidebar', () => {
    const sidebar = render(<SuperadminSidebar pluginItems={[]} />)
    const sidebarHrefs = hrefsOf(sidebar.container)
    sidebar.unmount()

    render(<SuperadminMobileHeader pluginItems={[]} />)
    expect(menu().open).toBe(false)
    fireEvent.click(screen.getByLabelText(en.common.a11y.openNavigationMenu))

    expect(menu().open).toBe(true)
    expect(sidebarHrefs).toEqual(expect.arrayContaining(['/superadmin', '/superadmin/users', '/superadmin/teams', '/dashboard', '/devtools']))
    expect(hrefsOf(menu())).toEqual(sidebarHrefs)
  })

  test('the devtools link follows the role, plugin pages are in the menu', () => {
    mockRole = 'superadmin'
    render(<SuperadminMobileHeader pluginItems={[{ href: '/superadmin/plugins/x', label: 'Plugin X', description: 'x' } as never]} />)
    fireEvent.click(screen.getByLabelText(en.common.a11y.openNavigationMenu))
    expect(within(menu()).getByText('Plugin X').closest('a')).toHaveAttribute('href', '/superadmin/plugins/x')
    expect(menu().querySelector('a[href="/devtools"]')).toBeNull()
  })

  test('the sidebar and the closed drawer on one page: each data-cy of the links is there once (Cypress clicks them)', () => {
    render(<><SuperadminSidebar pluginItems={[{ href: '/superadmin/plugins/x', label: 'Plugin X', description: 'x' } as never]} /><SuperadminMobileHeader pluginItems={[{ href: '/superadmin/plugins/x', label: 'Plugin X', description: 'x' } as never]} /></>)
    const ids = [...document.querySelectorAll('a[data-cy]')].map((link) => link.getAttribute('data-cy'))
    expect(ids).toEqual(expect.arrayContaining(['superadmin-nav-users', 'superadmin-sidebar-exit', 'superadmin-sidebar-go-to-devtools', 'superadmin-plugin-nav-x']))
    expect(ids.length).toBe(new Set(ids).size)
  })

  test('the header shows the shield of the sidebar, not a filled square', () => {
    render(<SuperadminMobileHeader pluginItems={[]} />)
    const header = document.querySelector('[data-cy="superadmin-mobile-header"]') as HTMLElement
    expect(header.querySelector('svg.lucide-shield')).not.toBeNull()
  })

  test('the menu closes when the page changes, and with its close button', () => {
    const { rerender } = render(<SuperadminMobileHeader pluginItems={[]} />)
    fireEvent.click(screen.getByLabelText(en.common.a11y.openNavigationMenu))
    expect(menu().open).toBe(true)

    mockPathname = '/superadmin/users'
    rerender(<SuperadminMobileHeader pluginItems={[]} />)
    expect(menu().open).toBe(false)

    fireEvent.click(screen.getByLabelText(en.common.a11y.openNavigationMenu))
    fireEvent.click(within(menu()).getByLabelText(en.common.buttons.close))
    expect(menu().open).toBe(false)
  })

  test('tapping the link of the page already open closes the menu too (#608)', () => {
    mockPathname = '/superadmin/users'
    render(<SuperadminMobileHeader pluginItems={[]} />)
    fireEvent.click(screen.getByLabelText(en.common.a11y.openNavigationMenu))
    expect(menu().open).toBe(true)

    fireEvent.click(menu().querySelector('a[href="/superadmin/users"]') as HTMLElement) // same pathname: no effect runs
    expect(menu().open).toBe(false)
  })

  test('the menu closes when the window grows to the desktop layout', () => {
    let listener: (() => void) | undefined
    const query = { matches: false, addEventListener: (_: string, fn: () => void) => { listener = fn }, removeEventListener: jest.fn() }
    window.matchMedia = jest.fn(() => query) as never
    render(<SuperadminMobileHeader pluginItems={[]} />)
    fireEvent.click(screen.getByLabelText(en.common.a11y.openNavigationMenu))

    query.matches = true
    listener?.()
    expect(menu().open).toBe(false)
  })
})

describe('rows that wrap on a phone (#598)', () => {
  test('the pagination row wraps instead of widening the page', () => {
    const { container } = render(<PaginationControls page={1} totalPages={1} total={2} limit={20} onPageChange={() => {}} onLimitChange={() => {}} />)
    const rows = [...container.querySelectorAll('div')].filter((div) => div.classList.contains('flex'))
    expect(rows.length).toBeGreaterThanOrEqual(2)
    expect(rows.filter((div) => div.classList.contains('flex-wrap')).length).toBeGreaterThanOrEqual(2)
  })

  test('the header of the user page wraps: back button, title, refresh and the actions menu do not fit 375 px in a row', () => {
    const source = readFileSync(path.join(__dirname, '../../../../src/routes/superadmin/users/[userId]/page.tsx'), 'utf8')
    expect(source).toMatch(/\{\/\* Header \*\/\}\s*<div className="flex flex-wrap items-center gap-4">/)
  })
})
