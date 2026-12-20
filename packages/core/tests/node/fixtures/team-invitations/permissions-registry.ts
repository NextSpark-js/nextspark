/**
 * Jest's permissions registry stand-in plus a project role of its own, `coordinator`, that holds team.members.invite
 * without being an owner or an admin.
 */
export * from '../registration-gates/permissions-registry'
import * as base from '../registration-gates/permissions-registry'

export const AVAILABLE_ROLES = [...base.AVAILABLE_ROLES, 'coordinator'] as const
export const ROLE_HIERARCHY: Record<string, number> = { ...base.ROLE_HIERARCHY, coordinator: 40 }
export const ROLE_DISPLAY_NAMES: Record<string, string> = { ...base.ROLE_DISPLAY_NAMES, coordinator: 'Coordinator' }
export const ROLE_DESCRIPTIONS: Record<string, string> = { ...base.ROLE_DESCRIPTIONS, coordinator: 'Invites members' }
export const TEAM_PERMISSIONS_BY_ROLE: Record<string, string[]> = {
  ...base.TEAM_PERMISSIONS_BY_ROLE,
  coordinator: ['team.view', 'team.members.view', 'team.members.invite'],
}
export const ROLE_PERMISSIONS_ARRAY: Record<string, string[]> = { ...base.ROLE_PERMISSIONS_ARRAY, coordinator: TEAM_PERMISSIONS_BY_ROLE.coordinator }
export const PERMISSIONS_BY_ROLE: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(ROLE_PERMISSIONS_ARRAY).map(([role, perms]) => [role, new Set(perms)]),
)
