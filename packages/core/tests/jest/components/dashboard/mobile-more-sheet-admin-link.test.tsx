/**
 * The mobile "more" sheet links the admin panel by the same rule as the top bar (#679): superadmin, and developer when
 * `topbar.superadminAccess.showToDevelopers` is on, and nobody with `enabled: false`.
 */
import React from 'react'
import { render, screen } from '@testing-library/react'

let role = 'member'
let access: { enabled: boolean; showToDevelopers?: boolean } = { enabled: true, showToDevelopers: true }
jest.mock('@/core/lib/auth-client', () => ({ useSession: () => ({ data: { user: { role } }, isPending: false }) }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { email: 'u@x', firstName: 'U' }, signOut: jest.fn() }) }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/core/components/teams/TeamSwitcherCompact', () => ({ TeamSwitcherCompact: () => null }))
jest.mock('@/core/lib/config/config-client', () => ({ MOBILE_NAV_CONFIG: { moreSheetItems: [] }, getTopbarFeatureConfig: () => access }))
jest.mock('@/core/lib/permissions/hooks', () => ({ usePermission: () => true }))
jest.mock('@/core/components/ui/sheet', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  return { Sheet: Pass, SheetContent: Pass, SheetHeader: Pass, SheetTitle: Pass, SheetDescription: Pass }
})

import { MobileMoreSheet } from '@/core/components/dashboard/mobile/MobileMoreSheet'

it.each([
  ['superadmin', { enabled: true, showToDevelopers: true }, true],
  ['developer', { enabled: true, showToDevelopers: true }, true],
  ['developer', { enabled: true }, false],
  ['member', { enabled: true, showToDevelopers: true }, false],
  ['superadmin', { enabled: false }, false],
  ['developer', { enabled: false, showToDevelopers: true }, false],
] as const)('as a %s with %j, the admin panel link: %s', (r, cfg, shown) => {
  role = r
  access = cfg
  render(<MobileMoreSheet isOpen onOpenChange={() => {}} />)
  expect(screen.queryByText('mobileNav.superAdminPanel') !== null).toBe(shown)
})
