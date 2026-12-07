/**
 * The devtools sidebar links the superadmin area by the rule of the top bar (#679): `topbar.superadminAccess.enabled:
 * false` hides it for a developer here too.
 */
import { render } from '@testing-library/react'

let access: { enabled: boolean; showToDevelopers?: boolean } | undefined = { enabled: true, showToDevelopers: true }
// #690: the sidebar loads only the small hook module, never the whole guard (Card, Button, router...)
jest.mock('@/core/components/app/guards/SuperAdminGuard', () => { throw new Error('DevtoolsSidebar must not load SuperAdminGuard') })
jest.mock('@/core/lib/auth-client', () => ({ useSession: () => ({ data: { user: { role: 'developer' } }, isPending: false }) }))
jest.mock('@/core/lib/config/config-client', () => ({ MOBILE_NAV_CONFIG: { moreSheetItems: [] }, getTopbarFeatureConfig: () => access }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@nextsparkjs/registries/plugin-registry.client', () => ({ getPluginNavItems: () => [] }))
jest.mock('@/core/components/devtools/DevtoolsNav', () => ({ DevtoolsNav: () => null }))
jest.mock('@/core/components/teams/TeamSwitcherCompact', () => ({ TeamSwitcherCompact: () => null }))
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: null, signOut: jest.fn() }) }))
jest.mock('@/core/lib/permissions/hooks', () => ({ usePermission: () => true }))

import { DevtoolsSidebar } from '@/core/components/devtools/DevtoolsSidebar'

it.each([
  [{ enabled: true, showToDevelopers: true }, true],
  [{ enabled: true }, false],
  [{ enabled: false, showToDevelopers: true }, false],
  [undefined, false],
] as const)('with topbar.superadminAccess %j the link: %s', (cfg, shown) => {
  access = cfg
  render(<DevtoolsSidebar pluginItems={[]} />)
  expect(document.querySelector('[data-cy="devtools-sidebar-go-to-superadmin"]') !== null).toBe(shown)
})
