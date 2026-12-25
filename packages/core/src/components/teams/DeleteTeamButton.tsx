'use client'

import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Button, buttonVariants } from '../ui/button'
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
import { withBasePath } from '../../lib/base-path'
import { useTeamGone } from './useTeamGone'

/** The route's refusal codes with a message of their own in the `teams` catalog */
const REFUSAL_MESSAGES = new Map<unknown, string>([
  ['TEAM_HAS_PAID_SUBSCRIPTION', 'errors.cannotDeletePaid'],
  ['GLOBAL_TEAM_DELETE_FORBIDDEN', 'errors.cannotDeleteSystemTeam'],
  ['SYSTEM_TEAM_DELETE_FORBIDDEN', 'errors.cannotDeleteSystemTeam'],
  // every superadmin has the owner role in the system admin team, and only one of them is its owner
  ['INSUFFICIENT_PERMISSIONS', 'errors.cannotDeleteSystemTeam'],
])

/**
 * "Delete team" with a confirmation, through DELETE /api/v1/teams/:teamId. Render it for the owner only: the route
 * refuses anyone else.
 */
export function DeleteTeamButton({ teamId, teamName }: { teamId: string; teamName: string }) {
  const t = useTranslations('teams')
  const teamGone = useTeamGone()
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const remove = async () => {
    setDeleting(true)
    // The API's own `error` is English, so it is not shown, except the reason a `team.before_delete` hook of the project
    // gave: that text is the project's.
    let failure: string | null = null
    try {
      const response = await fetch(withBasePath(`/api/v1/teams/${teamId}`), { method: 'DELETE' })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        const key = REFUSAL_MESSAGES.get(body?.code)
        failure = key ? t(key) : (body?.code === 'TEAM_DELETE_VETOED' && body.error) || t('delete.error')
      }
    } catch {
      failure = t('delete.error')
    }
    setDeleting(false)
    if (failure) {
      toast.error(failure)
      return
    }
    setOpen(false)
    toast.success(t('delete.success', { name: teamName }))
    await teamGone(teamId)
  }

  return (
    <>
      <Button variant="outline" className="text-destructive" onClick={() => setOpen(true)} data-cy="delete-team-button">
        <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" />
        {t('actions.delete')}
      </Button>
      <AlertDialog open={open} onOpenChange={value => !deleting && setOpen(value)}>
        <AlertDialogContent data-cy="delete-team-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete.title', { name: teamName })}</AlertDialogTitle>
            <AlertDialogDescription>{t('delete.description')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={event => { event.preventDefault(); void remove() }}
              disabled={deleting}
              data-cy="delete-team-confirm"
            >
              {t('delete.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
