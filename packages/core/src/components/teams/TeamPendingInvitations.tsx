'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
import { formatLocaleRelative } from '../../lib/i18n/format'
import { Trash2, Mail, Clock, Shield, Eye, Crown } from 'lucide-react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '../ui/table'
import { Button } from '../ui/button'
import { STACKED, STACKED_ROLES } from './stacked-table'
import { Badge } from '../ui/badge'
import { Skeleton } from '../ui/skeleton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { toast } from 'sonner'
import type { TeamInvitation, TeamRole } from '../../lib/teams/types'
import { useTeamMembers } from '../../hooks/useTeamMembers'
import { useAuth } from '../../hooks/useAuth'
import { withBasePath } from '../../lib/base-path'
import { useOptionalTeamContext } from '../../contexts/TeamContext'
import { hasTeamPermission } from '../../lib/permissions/app-role-bypass'
import type { Permission } from '../../lib/permissions/types'

// Role icons map - core roles only, custom roles use fallback
const roleIconsMap: Record<string, typeof Crown | null> = {
  owner: Crown,
  admin: Shield,
  member: null,
  viewer: Eye,
}

// Role colors map - core roles only, custom roles use fallback
const roleColorsMap: Record<string, 'destructive' | 'default' | 'secondary' | 'outline'> = {
  owner: 'destructive',
  admin: 'default',
  member: 'secondary',
  viewer: 'outline',
}

// Type-safe helpers - fallback handles any custom theme roles
const getRoleIcon = (role: TeamRole) => roleIconsMap[role] ?? Eye
const getRoleColor = (role: TeamRole) => roleColorsMap[role] ?? 'outline'

interface TeamPendingInvitationsProps {
  teamId: string
}

interface InvitationWithInviter extends TeamInvitation {
  inviterName: string | null
  inviterEmail: string
}

export function TeamPendingInvitations({ teamId }: TeamPendingInvitationsProps) {
  const t = useTranslations('teams')
  const locale = useLocale()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const { members } = useTeamMembers({ teamId })
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  // Cancelling an invitation takes team.members.invite on the invitations route; the same rule as usePermission
  // (#458), with this team's role (it may not be the current team)
  const teamContext = useOptionalTeamContext()
  const currentUserMember = members.find((m: any) => m.userId === user?.id || m.user_id === user?.id)
  // The members come in pages: a user who is not in the first one is found in the list of their teams
  const teamRole = currentUserMember?.role ?? teamContext?.userTeams?.find(membership => membership.team.id === teamId)?.role
  const canManageInvitations = hasTeamPermission(teamContext?.appRole, teamRole, 'team.members.invite' as Permission)

  // Fetch pending invitations
  const { data: invitations = [], isLoading } = useQuery<InvitationWithInviter[]>({
    queryKey: ['team-invitations', teamId],
    queryFn: async () => {
      const response = await fetch(withBasePath(`/api/v1/teams/${teamId}/invitations?status=pending`))
      if (!response.ok) throw new Error(t('invitations.fetchError'))
      const json = await response.json()
      return json.data || []
    },
    // The route answers 404 to a role that may not manage them
    enabled: !!teamId && canManageInvitations
  })

  // Cancel invitation mutation
  const cancelMutation = useMutation({
    mutationFn: async (invitationId: string) => {
      const response = await fetch(withBasePath(`/api/v1/teams/${teamId}/invitations?id=${invitationId}`), {
        method: 'DELETE'
      })
      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || t('invitations.cancelError'))
      }
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team-invitations', teamId] })
      toast.success(t('invitations.cancelSuccess'))
      setCancellingId(null)
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t('errors.permissionDenied'))
      setCancellingId(null)
    }
  })

  if (isLoading) {
    return (
      <div className="space-y-4 mt-6" aria-busy="true">
        <div className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-muted-foreground" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="border rounded-md">
          <div className="p-4 space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="flex items-center gap-4">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-5 w-20 rounded-full" />
                <Skeleton className="h-4 w-24 ml-auto" />
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (invitations.length === 0) {
    return null // Don't show section if no pending invitations
  }

  return (
    <div className="space-y-4 mt-6">
      <div className="flex items-center gap-2">
        <Mail className="h-4 w-4 text-muted-foreground" />
        <h4 className="text-sm font-medium">
          {t('invitations.pending')} ({invitations.length})
        </h4>
      </div>

      <div className="border rounded-md">
        <Table className={STACKED.table} {...STACKED_ROLES.table}>
          <TableHeader className={STACKED.head} {...STACKED_ROLES.head}>
            <TableRow {...STACKED_ROLES.row}>
              <TableHead {...STACKED_ROLES.header}>{t('fields.email')}</TableHead>
              <TableHead {...STACKED_ROLES.header}>{t('invite.roleLabel')}</TableHead>
              <TableHead {...STACKED_ROLES.header}>{t('invitations.invitedBy')}</TableHead>
              <TableHead {...STACKED_ROLES.header}>{t('invitations.expiresAt')}</TableHead>
              {canManageInvitations && <TableHead className="w-10" {...STACKED_ROLES.header}><span className="sr-only">{t('invitations.cancel')}</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody className={STACKED.body} {...STACKED_ROLES.body}>
            {invitations.map((invitation) => {
              const invitationRole = invitation.role as TeamRole
              const RoleIcon = getRoleIcon(invitationRole)
              const isExpired = new Date(invitation.expiresAt) < new Date()

              return (
                <TableRow key={invitation.id} className={STACKED.row} data-cy={`invitation-row-${invitation.id}`} {...STACKED_ROLES.row}>
                  <TableCell className={`${STACKED.cell} ${STACKED.first}`} {...STACKED_ROLES.cell}>
                    <div className="flex items-center gap-2">
                      <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="font-medium break-all">{invitation.email}</span>
                    </div>
                  </TableCell>

                  <TableCell className={STACKED.cell} {...STACKED_ROLES.cell}>
                    <Badge variant={getRoleColor(invitationRole)}>
                      {RoleIcon && <RoleIcon className="h-3 w-3 mr-1" aria-hidden="true" />}
                      {t(`roles.${invitationRole}`)}
                    </Badge>
                  </TableCell>

                  <TableCell className={`${STACKED.cell} ${STACKED.labelled}`} data-label={`${t('invitations.invitedBy')}:`} {...STACKED_ROLES.cell}>
                    <span className="text-sm text-muted-foreground break-all">
                      {invitation.inviterName || invitation.inviterEmail}
                    </span>
                  </TableCell>

                  <TableCell className={`${STACKED.cell} ${STACKED.labelled}`} data-label={`${t('invitations.expiresAt')}:`} {...STACKED_ROLES.cell}>
                    <div className="flex items-center gap-1 max-sm:inline-flex">
                      <Clock className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                      <span className={`text-sm ${isExpired ? 'text-destructive dark:text-red-400' : 'text-muted-foreground'}`}>
                        {isExpired
                          ? t('invitations.expired')
                          : formatLocaleRelative(invitation.expiresAt, locale)}
                      </span>
                    </div>
                  </TableCell>

                  {canManageInvitations && (
                    <TableCell className={`${STACKED.cell} ${STACKED.last}`} {...STACKED_ROLES.cell}>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('invitations.cancel')}
                        onClick={() => setCancellingId(invitation.id)}
                        disabled={cancelMutation.isPending}
                        data-cy={`cancel-invitation-${invitation.id}`}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {/* Cancel Confirmation Dialog */}
      <Dialog open={!!cancellingId} onOpenChange={() => setCancellingId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('invitations.cancelTitle')}</DialogTitle>
            <DialogDescription>
              {t('invitations.cancelDescription')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCancellingId(null)}
              disabled={cancelMutation.isPending}
            >
              {t('actions.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => cancellingId && cancelMutation.mutate(cancellingId)}
              disabled={cancelMutation.isPending}
            >
              {cancelMutation.isPending ? t('messages.cancelling') : t('invitations.cancelConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
