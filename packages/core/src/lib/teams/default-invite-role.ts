import { ROLE_HIERARCHY } from '@nextsparkjs/registries/permissions-registry'

/**
 * The role the invite dialog starts on, among the roles the inviter can give: `member` where it is among them, else the
 * lowest one in the hierarchy (a role missing from it counts 0, the first of equals wins). Least privilege by default.
 */
export function getDefaultInviteRole<T extends string>(roles: T[]): T {
  if (roles.includes('member' as T)) return 'member' as T
  const hierarchy = ROLE_HIERARCHY as Record<string, number>
  return roles.reduce((lowest, role) => ((hierarchy[role] ?? 0) < (hierarchy[lowest] ?? 0) ? role : lowest), roles[0])
}
