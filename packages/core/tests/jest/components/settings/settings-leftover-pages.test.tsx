/**
 * A project's config from before the notification preferences page was removed still has `settings.pages.notifications`
 * enabled. Core has no page for it, so neither the sidebar nor the overview may list it (#711).
 */
import React from 'react'
import { render, screen } from '@testing-library/react'
import { DEFAULT_DASHBOARD_CONFIG } from '../../../../src/lib/config/dashboard.config'

const mockPages: { current: Array<{ key: string; order: number }> } = { current: [] }

jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard/settings' }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@nextsparkjs/core/lib/permissions/hooks', () => ({ usePermission: () => true }))
jest.mock('../../../../src/lib/permissions/hooks', () => ({ usePermission: () => true }))
jest.mock('../../../../src/hooks/useUserProfile', () => ({ useUserProfile: () => ({ hasPassword: true, canSetPassword: true }) }))
jest.mock('../../../../src/hooks/usePrefetch', () => ({ usePrefetchSettings: () => ({ prefetchProfile: jest.fn(), prefetchTeams: jest.fn() }) }))
jest.mock('@nextsparkjs/core/lib/config/config-client', () => ({ getEnabledSettingsPages: () => mockPages.current }))
jest.mock('../../../../src/lib/config/config-client', () => ({ getEnabledSettingsPages: () => mockPages.current }))

import { SettingsSidebar } from '../../../../src/components/settings/layouts/SettingsSidebar'
import SettingsPage from '../../../../src/routes/dashboard/settings/page'

const projectConfig = {
  settings: { pages: { ...DEFAULT_DASHBOARD_CONFIG.settings.pages, notifications: { enabled: true, order: 4, label: 'x' } } },
}
const enabled = () => (DEFAULT_DASHBOARD_CONFIG as any).getEnabledSettingsPages.call(projectConfig) as Array<{ key: string; order: number }>

test('getEnabledSettingsPages drops a page key core has no page for', () => {
  const keys = enabled().map(page => page.key)
  expect(keys).not.toContain('notifications')
  expect(keys).toEqual(expect.arrayContaining(['profile', 'security', 'password']))
})

describe.each([
  ['sidebar', () => <SettingsSidebar />],
  ['overview', () => <SettingsPage />],
])('%s with the leftover key in the project config', (_name, ui) => {
  test('does not link to a page that does not exist', () => {
    mockPages.current = enabled()
    render(ui())
    const hrefs = screen.getAllByRole('link').map(a => a.getAttribute('href'))
    expect(hrefs).not.toContain('/dashboard/settings/notifications')
    expect(hrefs).toContain('/dashboard/settings/profile')
  })
})

test('the sidebar draws a page without an icon of its own', () => {
  mockPages.current = [{ key: 'profile', order: 1 }, { key: 'unknown-page', order: 2 }]
  render(<SettingsSidebar />)
  expect(screen.getAllByRole('link').map(a => a.getAttribute('href'))).toContain('/dashboard/settings/unknown-page')
})
