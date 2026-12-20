'use client'

import { useState } from 'react'
import { MoreHorizontal, Crown, Shield, Eye, UserMinus, Loader2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { formatLocaleRelative } from '../../lib/i18n/format'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '../ui/table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../ui/dropdown-menu'
import { Button } from '../ui/button'
import { STACKED, STACKED_ROLES } from './stacked-table'
import { Badge } from '../ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar'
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
import { toast } from 'sonner'
import { useTeamMembers } from '../../hooks/useTeamMembers'
import { hookErrorMessage } from '../../hooks/hook-error-message'
import { useTeam } from '../../hooks/useTeam'
import { useAuth } from '../../hooks/useAuth'
import { InviteMemberDialog } from './InviteMemberDialog'
import { TeamRole } from '../../lib/teams/types'
import { APP_CONFIG_MERGED } from '../../lib/config/config-client'
import { canManageRole, hierarchyRoleFor, validateRoleTransition } from '../../lib/teams/permissions'
import { hasTeamPermission } from '../../lib/permissions/app-role-bypass'
import { useTeamContext } from '../../contexts/TeamContext'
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

interface TeamMembersListProps {
  /**
   * Optional teamId to use instead of context teamId.
   * Useful when displaying in entity detail page where teamId comes from URL.
   */
  teamId?: string
  /**
   * When true, hides all management actions (invite, change role, remove).
   * Used for read-only views like in admin panel.
   */
  readOnly?: boolean
}

export function TeamMembersList({ teamId: propTeamId, readOnly = false }: TeamMembersListProps = {}) {
  const t = useTranslations('teams')
  const locale = useLocale()
  const { user } = useAuth()
  const { team } = useTeam()
  const { appRole } = useTeamContext()
  // Use prop teamId if provided, otherwise fall back to context
  const { members, isLoading, updateMemberRole, removeMember, transferOwnershipAsync, isTransferringOwnership } = useTeamMembers({ teamId: propTeamId })
  const [showInviteDialog, setShowInviteDialog] = useState(false)
  // The member the owner is about to hand the team to (confirmation dialog)
  const [transferTarget, setTransferTarget] = useState<{ userId: string; name: string } | null>(null)

  const showError = (error: unknown) => toast.error(hookErrorMessage(error, t, t('errors.permissionDenied')))

  const confirmTransfer = async () => {
    if (!transferTarget) return
    try {
      await transferOwnershipAsync(transferTarget.userId)
      toast.success(t('transferOwnership.success', { name: transferTarget.name }))
    } catch (error) {
      toast.error(hookErrorMessage(error, t, t('errors.permissionDenied')))
    } finally {
      setTransferTarget(null)
    }
  }

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center p-8 gap-3">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        <div className="text-sm text-muted-foreground">
          {t('messages.loading')}
        </div>
      </div>
    )
  }

  const currentUserMember = members.find((m: any) => m.userId === user?.id || m.user_id === user?.id)
  const currentUserRole: string | null = currentUserMember?.role ?? null
  // The checks the member routes make (#458): the permission, by the same rule as usePermission (this list may show a
  // team other than the current one, so it reads this team's role), then the role hierarchy, where an app role that
  // teams.appRoleBypass lets skip team permissions ranks as the owner. In readOnly mode, no one can manage members.
  const can = (permission: string) => !readOnly && hasTeamPermission(appRole, currentUserRole, permission as Permission)
  const canInvite = can('team.members.invite')
  const canUpdateRole = can('team.members.update_role')
  const canRemove = can('team.members.remove')
  const hierarchyRole = hierarchyRoleFor(appRole, currentUserRole) ?? ''
  const canManageMembers = canUpdateRole || canRemove

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-semibold">
          {t('members.heading', { count: members.length })}
        </h3>
        {canInvite && (
          <Button
            onClick={() => setShowInviteDialog(true)}
            data-cy="invite-member-button"
          >
            {t('actions.invite')}
          </Button>
        )}
      </div>

      <div className="border rounded-md">
        <Table className={STACKED.table} {...STACKED_ROLES.table}>
          <TableHeader className={STACKED.head} {...STACKED_ROLES.head}>
            <TableRow {...STACKED_ROLES.row}>
              <TableHead {...STACKED_ROLES.header}>{t('members.name')}</TableHead>
              <TableHead {...STACKED_ROLES.header}>{t('invite.roleLabel')}</TableHead>
              <TableHead {...STACKED_ROLES.header}>{t('fields.joinedAt')}</TableHead>
              {canManageMembers && <TableHead className="w-10" {...STACKED_ROLES.header}><span className="sr-only">{t('members.actions')}</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody className={STACKED.body} {...STACKED_ROLES.body}>
            {members.map((member: any) => {
              const memberRole = member.role as TeamRole
              const RoleIcon = getRoleIcon(memberRole)
              const isOwner = memberRole === 'owner'
              const isCurrentUser = member.userId === user?.id || member.user_id === user?.id
              // Roles this member can be given (the route's validateRoleTransition), and whether they can be removed
              const assignableRoles = canUpdateRole
                ? APP_CONFIG_MERGED.teams.roles.availableTeamRoles.filter((role: string) =>
                    role !== memberRole && validateRoleTransition(memberRole, role, hierarchyRole).allowed
                  )
                : []
              const canRemoveMember = canRemove && !isOwner && canManageRole(hierarchyRole, memberRole)
              const canTransfer = currentUserRole === 'owner'

              return (
                <TableRow key={member.id} className={STACKED.row} data-cy={`member-row-${member.userId || member.user_id}`} {...STACKED_ROLES.row}>
                  <TableCell className={`${STACKED.cell} ${STACKED.first}`} {...STACKED_ROLES.cell}>
                    <div className="flex items-center gap-3">
                      <Avatar className="h-8 w-8">
                        <AvatarImage src={member.user?.avatarUrl || member.user?.avatar_url} alt={member.user?.name} />
                        <AvatarFallback>
                          {(member.user?.name?.[0] || member.user?.email?.[0] || '?').toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="font-medium break-words">{member.user?.name || t('members.unknown')}</div>
                        <div className="text-sm text-muted-foreground break-all">
                          {member.user?.email}
                        </div>
                      </div>
                    </div>
                  </TableCell>

                  <TableCell className={STACKED.cell} {...STACKED_ROLES.cell}>
                    <Badge variant={getRoleColor(memberRole)}>
                      {RoleIcon && <RoleIcon className="h-3 w-3 mr-1" aria-hidden="true" />}
                      {t(`roles.${memberRole}`)}
                    </Badge>
                  </TableCell>

                  <TableCell className={`${STACKED.cell} ${STACKED.labelled}`} data-label={`${t('fields.joinedAt')}:`} {...STACKED_ROLES.cell}>
                    <span className="text-sm text-muted-foreground">
                      {formatLocaleRelative(member.joinedAt || member.joined_at, locale)}
                    </span>
                  </TableCell>

                  {canManageMembers && (
                    <TableCell className={`${STACKED.cell} ${STACKED.last}`} {...STACKED_ROLES.cell}>
                      {!isOwner && !isCurrentUser && (assignableRoles.length > 0 || canRemoveMember || canTransfer) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label={t('members.actions')} data-cy={`member-actions-${member.id}`}>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {/* Dynamic role options from merged config */}
                            {assignableRoles
                              .map((role: string) => {
                                // Get role label with fallback to capitalized role name
                                const roleLabel = t(`roles.${role}`, { defaultValue: role.charAt(0).toUpperCase() + role.slice(1) })
                                return (
                                  <DropdownMenuItem
                                    key={role}
                                    onClick={() => updateMemberRole({
                                      memberId: member.id,
                                      role: role as TeamRole
                                    }, { onError: showError })}
                                    data-cy={`make-${role}-action`}
                                  >
                                    {t('actions.makeRole', { role: roleLabel })}
                                  </DropdownMenuItem>
                                )
                              })
                            }
                            {canTransfer && (
                              <DropdownMenuItem
                                onClick={() => setTransferTarget({
                                  userId: member.userId || member.user_id,
                                  name: member.user?.name || member.user?.email || ''
                                })}
                                data-cy="transfer-ownership-action"
                              >
                                <Crown className="h-4 w-4 mr-2" aria-hidden="true" />
                                {t('actions.transferOwnership')}
                              </DropdownMenuItem>
                            )}
                            {canRemoveMember && (
                              <DropdownMenuItem
                                onClick={() => removeMember(member.id, { onError: showError })}
                                className="text-destructive"
                                data-cy="remove-member-action"
                              >
                                <UserMinus className="h-4 w-4 mr-2" aria-hidden="true" />
                                {t('actions.removeMember')}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {!readOnly && (
        <AlertDialog open={transferTarget !== null} onOpenChange={(open) => !open && setTransferTarget(null)}>
          <AlertDialogContent data-cy="transfer-ownership-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>{t('transferOwnership.title')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('transferOwnership.description', { name: transferTarget?.name ?? '' })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isTransferringOwnership}>{t('actions.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => { event.preventDefault(); void confirmTransfer() }}
                disabled={isTransferringOwnership}
                data-cy="transfer-ownership-confirm"
              >
                {t('transferOwnership.confirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {!readOnly && (
        <InviteMemberDialog
          open={showInviteDialog}
          onOpenChange={setShowInviteDialog}
          teamId={propTeamId}
          currentUserRole={hierarchyRole as TeamRole}
        />
      )}
    </div>
  )
}
