"use client";

import { useSession } from '../../../lib/auth-client';
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../ui/card';
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { Button } from '../../ui/button';
import { useTranslations } from "next-intl";
import { accessDeniedPath } from '../../../lib/auth/home-route';
import { DASHBOARD_HOME_CONFIG } from '../../../lib/config/public-config-client';
import { getTopbarFeatureConfig } from '../../../lib/config/config-client';
import { FEATURES } from '../../../lib/config/build-features';

interface SuperAdminGuardProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  /**
   * The server already checked the role before rendering `children` (a Cache Components host: core's area layout
   * renders the guard only after area-access passed). Then the children render while the session loads instead of
   * the loading state, so the server render holds the area's segments (Next's dev check reports a route whose
   * segments a client component hides as "dropped"). The checks below still run once the session has loaded.
   */
  serverChecked?: boolean;
}

/**
 * SuperAdminGuard Component
 *
 * Protects components/pages that should only be accessible to superadmin or developer users.
 * Developer users (hierarchy: 100) can access Admin Panel as they have the highest level of access.
 * Provides a fallback UI for unauthorized access attempts.
 *
 * @param children - Components to render if user is superadmin or developer
 * @param fallback - Custom fallback component (optional)
 */
export function SuperAdminGuard({ children, fallback, serverChecked = false }: SuperAdminGuardProps) {
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const t = useTranslations();
  // See DeveloperGuard.tsx for why: SSR always renders the loading state below
  // (it can never resolve the session), but the client's first render may
  // already have it resolved, so gate on `mounted` to keep both renders
  // identical until after hydration (#176).
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Auto-redirect users without superadmin or developer access
  useEffect(() => {
    // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
    if (mounted && !isPending && session && session.user?.role !== 'superadmin' && session.user?.role !== 'developer') {
      router.push(accessDeniedPath(DASHBOARD_HOME_CONFIG, (session as { user?: { role?: string } }).user?.role));
    }
  }, [mounted, session, isPending, router]);

  // Show loading state while checking session
  if (!mounted || isPending) {
    if (serverChecked) return <>{children}</>;
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-pulse">
          <div className="h-8 bg-muted rounded w-48 mb-4"></div>
          <div className="h-4 bg-muted rounded w-32"></div>
        </div>
      </div>
    );
  }

  // No session - should not happen due to middleware, but handle gracefully
  if (!session) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {t('common.status.error')}
            </CardTitle>
            <CardDescription>
              {t('superadmin.guard.sessionNotFound')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => location.reload()} className="w-full">
              {t('superadmin.guard.signIn')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Not a superadmin or developer - show access denied
  // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
  if (session.user?.role !== 'superadmin' && session.user?.role !== 'developer') {
    // Use custom fallback if provided
    if (fallback) {
      return <>{fallback}</>;
    }

    // Default access denied UI
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {t('superadmin.guard.title')}
            </CardTitle>
            <CardDescription>
              {t('superadmin.guard.description')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t('superadmin.guard.body')}
            </p>
            <div className="flex gap-2">
              <Button 
                variant="outline" 
                onClick={() => router.back()}
                className="flex items-center gap-2"
              >
                <ArrowLeft className="h-4 w-4" />
                {t('superadmin.guard.goBack')}
              </Button>
              <Button onClick={() => router.push('/dashboard')}>
                {t('superadmin.guard.dashboard')}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // User is superadmin or developer - render children
  return <>{children}</>;
}

/**
 * Hook to check if current user is superadmin
 * Useful for conditional rendering in components
 *
 * @returns boolean indicating if user is superadmin
 */
export function useIsSuperAdmin(): boolean {
  const { data: session } = useSession();
  // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
  return session?.user?.role === 'superadmin';
}

/**
 * Hook to check if current user can access Admin Panel (superadmin or developer)
 * Useful for conditional rendering in components
 *
 * @returns boolean indicating if user can access Admin Panel
 */
export function useCanAccessAdmin(): boolean {
  const { data: session } = useSession();
  // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
  return session?.user?.role === 'superadmin' || session?.user?.role === 'developer';
}

// #690: this hook is duplicated in ./superadmin-link.ts (the DevTools sidebar must not load this whole module). Keep both identical.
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
