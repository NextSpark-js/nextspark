/**
 * @jest-environment jsdom
 *
 * #699: a <Link> prefetches the route it points to, which downloads that route's layout chunks. The DevTools pages link
 * `/superadmin` and `/dashboard`, whose layouts load the superadmin guard, so the links must not prefetch (they load on click).
 */
import React from 'react'
import { render } from '@testing-library/react'

jest.mock('@/core/components/app/guards/SuperAdminGuard', () => { throw new Error('DevTools must not load SuperAdminGuard') })
jest.mock('@/core/components/app/guards/superadmin-link', () => ({ useShowSuperadminLink: () => true }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, prefetch }: { href: string; children?: React.ReactNode; prefetch?: boolean }) => <a href={href} data-prefetch={String(prefetch)}>{children}</a> }))
jest.mock('next/navigation', () => ({ usePathname: () => '/devtools' }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@nextsparkjs/registries/plugin-registry.client', () => ({ getPluginNavItems: () => [] }))
jest.mock('@/core/components/devtools/DevtoolsNav', () => ({ DevtoolsNav: () => null }))
jest.mock('@/core/components/teams/TeamSwitcherCompact', () => ({ TeamSwitcherCompact: () => null }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: null, signOut: jest.fn() }) }))
jest.mock('@/core/lib/permissions/hooks', () => ({ usePermission: () => true }))

import { DevtoolsSidebar } from '@/core/components/devtools/DevtoolsSidebar'
import { DevtoolsMobileHeader } from '@/core/components/devtools/DevtoolsMobileHeader'

// jsdom has the element but not its methods
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open') }
})

it.each([
  ['sidebar', () => <DevtoolsSidebar pluginItems={[]} />],
  ['mobile header', () => <DevtoolsMobileHeader pluginItems={[]} />],
])('the %s links to /superadmin and to /dashboard do not prefetch them', (_name, element) => {
  const { container } = render(element())
  const links = [...container.querySelectorAll('a[href="/superadmin"], a[href="/dashboard"]')]
  expect(links.map(l => l.getAttribute('href')).sort()).toEqual(['/dashboard', '/superadmin'])
  for (const link of links) expect(link.getAttribute('data-prefetch')).toBe('false')
})
