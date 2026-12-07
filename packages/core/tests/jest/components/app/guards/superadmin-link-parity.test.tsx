/**
 * `useShowSuperadminLink` lives twice (#690): in SuperAdminGuard.tsx and in superadmin-link.ts, so the DevTools sidebar
 * does not load the guard module. Both must answer the same for every session and config.
 */
import { renderHook } from '@testing-library/react'

let role: string | undefined
let access: { enabled: boolean; showToDevelopers?: boolean } | undefined
let superadminFeature = true
jest.mock('@/core/lib/auth-client', () => ({ useSession: () => ({ data: role ? { user: { role } } : null, isPending: false }) }))
jest.mock('@/core/lib/config/config-client', () => ({ getTopbarFeatureConfig: () => access }))
jest.mock('@/core/lib/config/build-features', () => ({ FEATURES: { get superadmin() { return superadminFeature } } }))
jest.mock('@/core/lib/config/public-config-client', () => ({ DASHBOARD_HOME_CONFIG: {} }))
jest.mock('@/core/lib/auth/home-route', () => ({ accessDeniedPath: () => '/' }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }))
jest.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }))

import { useShowSuperadminLink as inGuard } from '@/core/components/app/guards/SuperAdminGuard'
import { useShowSuperadminLink as inLink } from '@/core/components/app/guards/superadmin-link'

type Case = [boolean, boolean, boolean | undefined, string | undefined]
const cases: Case[] = []
for (const feature of [true, false])
  for (const enabled of [true, false])
    for (const dev of [true, false, undefined])
      for (const r of ['superadmin', 'developer', 'member', undefined]) cases.push([feature, enabled, dev, r])

it.each(cases)('FEATURES.superadmin %s, enabled %s, showToDevelopers %s, role %s: both copies agree', (feature, enabled, showToDevelopers, r) => {
  superadminFeature = feature
  access = { enabled, showToDevelopers }
  role = r
  const a = renderHook(() => inGuard()).result.current
  const b = renderHook(() => inLink()).result.current
  expect(b).toBe(a)
  expect(a).toBe(feature && enabled && (r === 'superadmin' || (r === 'developer' && !!showToDevelopers)))
})
