'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Check, Clock, Loader2, Mail, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '../ui/alert-dialog'
import { useTeamInvitations } from '../../hooks/useTeamInvitations'
import { hookErrorMessage } from '../../hooks/hook-error-message'
import { formatLocaleRelative } from '../../lib/i18n/format'

/**
 * The invitations other people sent to the signed-in user: team, role, who invited and when it expires, with Accept and
 * Decline (declining asks first). It renders nothing while loading and when there are none, so the page of teams stays
 * as it was. An expired invitation cannot be accepted, only declined. Accepting fetches the user's teams again, so the list
 * and the team selector show the new team without a reload.
 */
export function TeamInvitationsForYou() {
  const t = useTranslations('teams')
  const locale = useLocale()
  const { invitations, acceptInvitationAsync, declineInvitationAsync } = useTeamInvitations()
  const [busy, setBusy] = useState<{ token: string; action: 'accept' | 'decline' } | null>(null)
  const [declining, setDeclining] = useState<{ token: string; teamName: string } | null>(null)
  // the button that opened the answer, and where the focus goes once the buttons are enabled again: a failed answer gives it
  // back to the button, a good one to the title of this card or, when it was the last invitation, to the title of the page
  const focusBack = useRef<HTMLElement | null>(null)
  const focusNext = useRef<(() => HTMLElement | null) | null>(null)

  useEffect(() => {
    if (busy !== null || !focusNext.current) return
    const target = focusNext.current()
    focusNext.current = null
    if (target) {
      if (!target.matches('button')) target.tabIndex = -1
      target.focus({ preventScroll: true }) // a row far down the page does not move the page
    }
  }, [busy])

  if (invitations.length === 0) return null

  const run = async (invitation: { id: string; token: string; teamName: string }, action: 'accept' | 'decline') => {
    setBusy({ token: invitation.token, action })
    const last = invitations.length === 1
    const afterAnswer = () => (last ? document.querySelector('h1') : document.getElementById('invitations-for-you-title'))
    try {
      if (action === 'accept') {
        await acceptInvitationAsync(invitation.token)
        toast.success(t('invitations.received.acceptSuccess', { team: invitation.teamName }))
      } else {
        await declineInvitationAsync(invitation.token)
        toast.success(t('invitations.received.declineSuccess', { team: invitation.teamName }))
      }
      focusBack.current = null // the button leaves with its row
      focusNext.current = afterAnswer
    } catch (error) {
      // a toast, not text in the row: the list is fetched again and the row may be gone (cancelled, answered elsewhere)
      toast.error(hookErrorMessage(error, t as never, t(action === 'accept' ? 'errors.TEAM_INVITATION_ACCEPT_FAILED' : 'errors.TEAM_INVITATION_DECLINE_FAILED')))
      // the button, or the place after a good answer when its row is gone (cancelled or answered elsewhere)
      focusNext.current = () => (focusBack.current?.isConnected ? focusBack.current : afterAnswer())
    } finally {
      setBusy(null)
      setDeclining(null)
    }
  }

  return (
    <>
      <Card data-cy="invitations-for-you" role="region" aria-labelledby="invitations-for-you-title">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Mail className="h-5 w-5" aria-hidden="true" />
            <CardTitle id="invitations-for-you-title" className="text-base">
              {t('invitations.received.title')} ({invitations.length})
            </CardTitle>
          </div>
          <CardDescription>{t('invitations.received.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {invitations.map((invitation: {
              id: string; token: string; role: string; teamName: string; inviterName: string | null; inviterEmail: string; expiresAt: string
            }) => {
              const expired = new Date(invitation.expiresAt) < new Date()
              const rowBusy = busy?.token === invitation.token
              return (
                <li
                  key={invitation.id}
                  className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
                  data-cy={`invitation-for-you-${invitation.id}`}
                  aria-busy={rowBusy}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium [overflow-wrap:anywhere]">{invitation.teamName}</span>
                      <Badge variant="secondary">{t.has(`roles.${invitation.role}`) ? t(`roles.${invitation.role}`) : invitation.role}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground break-words">
                      {t('invitations.received.from', { name: invitation.inviterName || invitation.inviterEmail })}
                    </p>
                    <p className={`flex items-center gap-1 text-sm ${expired ? 'text-destructive dark:text-red-400' : 'text-muted-foreground'}`}>
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {expired ? t('invitations.received.expired') : t('invitations.expires', { date: formatLocaleRelative(invitation.expiresAt, locale) })}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={event => {
                        focusBack.current = event.currentTarget
                        void run(invitation, 'accept')
                      }}
                      disabled={expired || busy !== null}
                      aria-label={t('invitations.received.acceptLabel', { team: invitation.teamName })}
                      data-cy={`accept-invitation-for-you-${invitation.id}`}
                    >
                      {rowBusy && busy?.action === 'accept' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="mr-2 h-4 w-4" aria-hidden="true" />}
                      {t('invitations.received.accept')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={event => {
                        focusBack.current = event.currentTarget
                        setDeclining({ token: invitation.token, teamName: invitation.teamName })
                      }}
                      disabled={busy !== null}
                      aria-label={t('invitations.received.declineLabel', { team: invitation.teamName })}
                      data-cy={`decline-invitation-for-you-${invitation.id}`}
                    >
                      <X className="mr-2 h-4 w-4" aria-hidden="true" />
                      {t('invitations.received.decline')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </CardContent>
      </Card>

      <AlertDialog open={declining !== null} onOpenChange={open => !open && busy === null && setDeclining(null)}>
        <AlertDialogContent
          data-cy="decline-invitation-dialog"
          onCloseAutoFocus={event => {
            event.preventDefault()
            focusBack.current?.focus({ preventScroll: true })
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t('invitations.received.declineTitle', { team: declining?.teamName ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('invitations.received.declineDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== null}>{t('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy !== null}
              onClick={event => {
                event.preventDefault()
                const invitation = invitations.find((i: { token: string }) => i.token === declining?.token)
                if (invitation) void run(invitation, 'decline')
              }}
              data-cy="decline-invitation-confirm"
            >
              {busy?.action === 'decline' && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {t('invitations.received.declineConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
