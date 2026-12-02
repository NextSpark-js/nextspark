/**
 * #495: the account theme is mounted by the layouts of the areas with a session (dashboard, devtools, superadmin),
 * not by DashboardProviders, which a public page can load too (the upgrade link of /403 wraps it). ThemeArea applies
 * it (#546), so each area renders one ThemeArea, outside DashboardProviders.
 */
import React from 'react'
import { renderToString } from 'react-dom/server'

const Passthrough = ({ children }: { children?: React.ReactNode }) => <>{children}</>

// #510: each area is wrapped in ThemeArea, where the visitor's theme applies
jest.mock('@/core/providers/theme-area', () => ({ ThemeArea: ({ children }: { children?: React.ReactNode }) => <b data-testid="theme-area">{children}</b> }))
jest.mock('@nextsparkjs/core/providers/theme-area', () => ({ ThemeArea: ({ children }: { children?: React.ReactNode }) => <b data-testid="theme-area">{children}</b> }))
const Dashboard = ({ children }: { children?: React.ReactNode }) => <u data-testid="dashboard-providers">{children}</u>
jest.mock('@/core/providers/DashboardProviders', () => ({ DashboardProviders: Dashboard }))
jest.mock('@nextsparkjs/core/providers/DashboardProviders', () => ({ DashboardProviders: Dashboard }))
jest.mock('@nextsparkjs/core/components/app/guards/SuperAdminGuard', () => ({ SuperAdminGuard: Passthrough }))
jest.mock('@nextsparkjs/core/components/app/guards/DeveloperGuard', () => ({ DeveloperGuard: Passthrough }))
jest.mock('@nextsparkjs/core/components/superadmin/layouts/SuperadminSidebar', () => ({ SuperadminSidebar: () => null }))
jest.mock('@nextsparkjs/core/components/superadmin/layouts/SuperadminMobileHeader', () => ({ SuperadminMobileHeader: () => null }))
jest.mock('@nextsparkjs/core/components/devtools/DevtoolsSidebar', () => ({ DevtoolsSidebar: () => null }))
jest.mock('@nextsparkjs/core/components/devtools/DevtoolsMobileHeader', () => ({ DevtoolsMobileHeader: () => null }))
jest.mock('@nextsparkjs/core/lib/plugins/nav-items', () => ({ getAllPluginNavItems: () => [] }))
jest.mock('next-intl', () => ({ NextIntlClientProvider: Passthrough, useTranslations: () => (key: string) => key }))
jest.mock('next-intl/server', () => ({ getMessages: async () => ({}), getTranslations: async () => (key: string) => key }))
jest.mock('next/navigation', () => ({ redirect: jest.fn(), useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: null, isLoading: true }) }))
jest.mock('@/core/hooks/useEnsureUserMetadata', () => ({ useEnsureUserMetadata: jest.fn() }))
jest.mock('@/core/hooks/useAuthMethodDetector', () => ({ useAuthMethodDetector: jest.fn() }))

import { AuthenticatedDashboardLayout } from '@/core/components/dashboard/layouts/AuthenticatedDashboardLayout'
import { DevLayout, guardDevtoolsLayout } from '../../../src/routes/_internal/devtools-layout'
import { SuperadminLayout, guardSuperadminLayout } from '../../../src/routes/_internal/superadmin-layout'

const ProjectLayout = ({ children }: { children?: React.ReactNode }) => <main>{children}</main>
const GuardedDevtools = guardDevtoolsLayout(ProjectLayout)
const GuardedSuperadmin = guardSuperadminLayout(ProjectLayout)

const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1

describe('the areas with a session mount one ThemeArea, around DashboardProviders', () => {
  it.each([
    ['the dashboard', <AuthenticatedDashboardLayout key="d">page</AuthenticatedDashboardLayout>],
    ['devtools', <DevLayout key="dt">page</DevLayout>],
    ['devtools around a project layout', <GuardedDevtools key="gdt">page</GuardedDevtools>],
    ['superadmin', <SuperadminLayout key="s">page</SuperadminLayout>],
    ['superadmin around a project layout', <GuardedSuperadmin key="gs">page</GuardedSuperadmin>],
  ])('%s', (_area, element) => {
    const html = renderToString(element)
    expect(count(html, 'theme-area')).toBe(1)
    expect(count(html, 'dashboard-providers')).toBe(1)
    expect(html.indexOf('data-testid="theme-area"')).toBeLessThan(html.indexOf('data-testid="dashboard-providers"'))
  })
})
