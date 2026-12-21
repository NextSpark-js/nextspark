'use client'

import { useState, useCallback, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card'
import { Badge } from '@nextsparkjs/core/components/ui/badge'
import { Switch } from '@nextsparkjs/core/components/ui/switch'
import { Alert, AlertDescription } from '@nextsparkjs/core/components/ui/alert'
import { Skeleton } from '@nextsparkjs/core/components/ui/skeleton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nextsparkjs/core/components/ui/dialog'
import { toast } from 'sonner'
import { AlertTriangle, Clock, Loader2, Monitor, Save, Smartphone, Wifi, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { formatLocaleDate } from '@nextsparkjs/core/lib/i18n/format'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { useUserWithMetaSettings } from '@nextsparkjs/core/hooks/useUserSettings'
import { SecurityPageSkeleton } from '@nextsparkjs/core/components/settings/SettingsPageSkeleton'
import { ConnectedApps } from '@nextsparkjs/core/components/settings/ConnectedApps'
import { sel } from '@nextsparkjs/core/lib/selectors'

interface SessionRow {
  id: string
  browser: string | null
  os: string | null
  ipAddress: string | null
  createdAt: string
  current: boolean
}

interface SessionsData {
  sessions: SessionRow[]
  cookieCacheMinutes: number
}

const SESSIONS_KEY = ['user-sessions'] as const
const SESSIONS_URL = '/api/v1/users/me/sessions'

async function fetchSessions(): Promise<SessionsData> {
  const response = await fetch(withBasePath(SESSIONS_URL), { credentials: 'include' })
  if (!response.ok) throw new Error(String(response.status))
  return (await response.json()).data
}

async function revokeSessions(id?: string): Promise<void> {
  const response = await fetch(withBasePath(id ? `${SESSIONS_URL}/${encodeURIComponent(id)}` : SESSIONS_URL), { method: 'DELETE', credentials: 'include' })
  if (!response.ok) throw new Error(String(response.status))
}

function SecurityPage() {
  const t = useTranslations('settings')
  const locale = useLocale()
  const queryClient = useQueryClient()

  // The user's meta (session authentication)
  const {
    data: userData,
    isLoading: isLoadingUser,
    updateEntity: updateUserMeta,
    isUpdating
  } = useUserWithMetaSettings()

  const [loginAlertsEnabled, setLoginAlertsEnabled] = useState(true)
  const [statusMessage, setStatusMessage] = useState('')
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

  useEffect(() => {
    const securityPrefs = userData?.meta?.securityPreferences as Record<string, unknown> | undefined
    if (securityPrefs) {
      if (securityPrefs.loginAlertsEnabled !== undefined) {
        setLoginAlertsEnabled(securityPrefs.loginAlertsEnabled as boolean)
      }
      setHasUnsavedChanges(false)
    }
  }, [userData?.meta])

  const handleLoginAlertsToggle = useCallback((enabled: boolean) => {
    setLoginAlertsEnabled(enabled)
    setStatusMessage(enabled ? t('security.messages.alertsEnabled') : t('security.messages.alertsDisabled'))
    setHasUnsavedChanges(true)
  }, [t])

  const handleSaveSettings = useCallback(async () => {
    try {
      await updateUserMeta({ meta: { securityPreferences: { loginAlertsEnabled } } })
      setHasUnsavedChanges(false)
      toast.success(t('security.messages.saveSuccess'), {
        description: t('security.messages.saveSuccessDescription'),
      })
    } catch (error) {
      console.error('Error saving security settings:', error)
      toast.error(t('security.messages.saveError'), {
        description: t('security.messages.saveErrorDescription'),
      })
    }
  }, [loginAlertsEnabled, updateUserMeta, t])

  // The signed-in sessions: read through the server, which never sends a session token to the page
  const sessionsQuery = useQuery({ queryKey: SESSIONS_KEY, queryFn: fetchSessions })
  const [confirming, setConfirming] = useState<SessionRow | 'others' | null>(null)
  const revoke = useMutation({
    mutationFn: (target: SessionRow | 'others') => revokeSessions(target === 'others' ? undefined : target.id),
    onSuccess: (_data, target) => {
      setStatusMessage(target === 'others' ? t('security.messages.othersTerminated') : t('security.messages.sessionTerminated'))
      toast.success(target === 'others' ? t('security.messages.othersTerminated') : t('security.messages.sessionTerminated'))
    },
    onError: () => toast.error(t('security.messages.revokeError')),
    onSettled: () => {
      setConfirming(null)
      return queryClient.invalidateQueries({ queryKey: SESSIONS_KEY })
    },
  })

  const sessions = sessionsQuery.data?.sessions ?? []
  const others = sessions.filter(session => !session.current)
  const deviceLabel = (session: SessionRow) =>
    session.browser && session.os ? t('security.sessions.deviceBrowserOs', { browser: session.browser, os: session.os })
      : session.browser ?? session.os ?? t('security.sessions.unknownDevice')

  if (isLoadingUser) {
    return <SecurityPageSkeleton />
  }

  return (
    <>
      {/* MANDATORY: Screen reader announcements */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {statusMessage}
      </div>

      <div className="max-w-4xl" data-cy={sel('settings.security.container')}>
        <div className="space-y-6">
          <header>
            <h1 className="text-2xl font-bold" id="security-heading" data-cy={sel('settings.security.header')}>
              {t('security.title')}
            </h1>
            <p className="text-muted-foreground mt-1">{t('security.description')}</p>
          </header>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5" />
                {t('security.alerts.title')}
              </CardTitle>
              <CardDescription>{t('security.alerts.mandatoryNote')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-6 items-center">
                <div className="space-y-1 md:col-span-3">
                  <h4 className="font-medium" id="login-alerts-label">{t('security.alerts.loginTitle')}</h4>
                  <p className="text-sm text-muted-foreground" id="login-alerts-description">
                    {t('security.alerts.loginDescription')}
                  </p>
                </div>
                <div className="flex justify-end md:col-span-1">
                  <Switch
                    checked={loginAlertsEnabled}
                    onCheckedChange={handleLoginAlertsToggle}
                    aria-label={loginAlertsEnabled ? t('security.alerts.ariaEnabled') : t('security.alerts.ariaDisabled')}
                    aria-describedby="login-alerts-description"
                    data-cy={sel('settings.security.loginAlerts.toggle')}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-6 border-t border-muted">
                <Button
                  onClick={handleSaveSettings}
                  disabled={!hasUnsavedChanges || isUpdating || isLoadingUser}
                  className="min-w-[120px]"
                >
                  {isUpdating ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      {t('security.buttons.saving')}
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4 mr-2" />
                      {t('security.buttons.save')}
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Applications connected by MCP browser sign-in; nothing in a project built without it */}
          <ConnectedApps />

          <Card data-cy={sel('settings.security.sessions.container')}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Monitor className="h-5 w-5" />
                {t('security.sessions.title')}
              </CardTitle>
              <CardDescription>{t('security.sessions.description')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {sessionsQuery.isPending ? (
                <div className="space-y-3" aria-busy="true">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : sessionsQuery.isError ? (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription className="flex items-center justify-between gap-4">
                    {t('security.sessions.loadError')}
                    <Button variant="outline" size="sm" onClick={() => sessionsQuery.refetch()}>
                      {t('security.sessions.retry')}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : (
                <>
                  <ul className="space-y-3" data-cy={sel('settings.security.sessions.list')}>
                    {sessions.map(session => (
                      <li
                        key={session.id}
                        className="p-4 border border-muted/40 rounded-lg space-y-3"
                        data-cy={sel('settings.security.sessions.row.container', { id: session.id })}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            {session.os === 'iOS' || session.os === 'Android' ? <Smartphone className="h-4 w-4 shrink-0" /> : <Monitor className="h-4 w-4 shrink-0" />}
                            <p className="font-medium truncate" data-cy={sel('settings.security.sessions.row.device', { id: session.id })}>
                              {deviceLabel(session)}
                            </p>
                            {session.current && (
                              <Badge variant="default" className="text-xs shrink-0" data-cy={sel('settings.security.sessions.row.currentBadge', { id: session.id })}>
                                {t('security.sessions.current')}
                              </Badge>
                            )}
                          </div>
                          {!session.current && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="shrink-0"
                              aria-label={t('security.sessions.terminateAriaLabel', { device: deviceLabel(session) })}
                              onClick={() => setConfirming(session)}
                              data-cy={sel('settings.security.sessions.row.revokeButton', { id: session.id })}
                            >
                              <X className="h-4 w-4 mr-1" />
                              {t('security.sessions.terminate')}
                            </Button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          {session.ipAddress && (
                            <span className="flex items-center gap-1" data-cy={sel('settings.security.sessions.row.ip', { id: session.id })}>
                              <Wifi className="h-3 w-3 shrink-0" />
                              {session.ipAddress}
                            </span>
                          )}
                          <span className="flex items-center gap-1" data-cy={sel('settings.security.sessions.row.signedIn', { id: session.id })}>
                            <Clock className="h-3 w-3 shrink-0" />
                            {t('security.sessions.signedIn', { date: formatLocaleDate(session.createdAt, locale, 'dateTime') })}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {others.length > 0 ? (
                    <div className="flex justify-end">
                      <Button
                        variant="outline"
                        onClick={() => setConfirming('others')}
                        data-cy={sel('settings.security.sessions.revokeAllButton')}
                      >
                        {t('security.sessions.revokeOthers')}
                      </Button>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t('security.sessions.onlyThisDevice')}</p>
                  )}

                  {(sessionsQuery.data?.cookieCacheMinutes ?? 0) > 0 && (
                    <p className="text-xs text-muted-foreground" data-cy={sel('settings.security.sessions.cacheNotice')}>
                      {t('security.sessions.cacheNotice', { minutes: sessionsQuery.data!.cookieCacheMinutes })}
                    </p>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={confirming !== null} onOpenChange={open => { if (!open && !revoke.isPending) setConfirming(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirming === 'others' ? t('security.sessions.revokeOthersDialog.title') : t('security.sessions.terminateDialog.title')}
            </DialogTitle>
            <DialogDescription>
              {confirming === 'others'
                ? t('security.sessions.revokeOthersDialog.description')
                : confirming ? t('security.sessions.terminateDialog.description', { device: deviceLabel(confirming) }) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={revoke.isPending} onClick={() => setConfirming(null)}>
              {t('security.sessions.terminateDialog.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() => confirming && revoke.mutate(confirming)}
              data-cy={sel('settings.security.sessions.confirmButton')}
            >
              {revoke.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {confirming === 'others' ? t('security.sessions.revokeOthersDialog.confirm') : t('security.sessions.terminateDialog.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export default SecurityPage
