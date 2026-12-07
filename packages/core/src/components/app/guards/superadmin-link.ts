"use client";

import { useSession } from '../../../lib/auth-client';
import { getTopbarFeatureConfig } from '../../../lib/config/config-client';
import { FEATURES } from '../../../lib/config/build-features';

// #690: duplicated in ./SuperAdminGuard.tsx so the DevTools sidebar does not load the guard module. Keep both identical.
/**
 * Whether the link to the superadmin area is shown (#679): the top bar and the mobile "more" sheet follow this one rule.
 * With `features.superadmin: false` the area is not served (#425); `topbar.superadminAccess` says whether the link is
 * on at all (`enabled`) and whether developers get it too (`showToDevelopers`); a superadmin always gets it when on.
 */
export function useShowSuperadminLink(): boolean {
  const { data: session } = useSession();
  const role = (session as { user?: { role?: string } } | null)?.user?.role;
  const config = getTopbarFeatureConfig<{ enabled: boolean; showToDevelopers?: boolean }>('superadminAccess');
  return Boolean(FEATURES.superadmin && config?.enabled && (role === 'superadmin' || (role === 'developer' && config.showToDevelopers)));
}
