/**
 * Team Member Service
 *
 * Provides team membership management including adding/removing members,
 * role management, and permission checks.
 *
 * @module TeamMemberService
 */

import { APP_CONFIG_MERGED } from '../config/config-sync'
import { queryOneWithRLS, queryWithRLS, mutateWithRLS, getServiceTransactionClient, type RLSOptions } from '../db'
import { TeamService } from './team.service'
import { containsPattern, LIKE_ESCAPE_CLAUSE } from '../utils/like-pattern'
import { lockTeamOwner } from '../teams/owner-lock'
import type { TeamMember, TeamRole } from '../teams/types'

// ===========================================
// TYPES
// ===========================================

export interface TeamMemberWithUser extends TeamMember {
  userName: string | null
  userEmail: string
  userImage: string | null
}

export interface AddMemberOptions {
  invitedBy?: string
}

// ===========================================
// SERVICE
// ===========================================

/**
 * Options of the member writes (#458): the connection, and the role the caller validated the change against. The write
 * only touches the row while it still has that role (the role read here when not given), so a role changed between the
 * caller's check and the write (say, to owner) makes it fail instead of acting on a role nobody checked.
 */
export type TeamMemberWriteOptions = RLSOptions & { expectedRole?: string }

export class TeamMemberService {
  // ===========================================
  // QUERIES
  // ===========================================

  /**
   * Get team member by team and user ID
   *
   * Only resolves memberships of active teams. Team deletion is a soft delete
   * (UPDATE "teams" SET "deletedAt"), which never fires the ON DELETE CASCADE
   * on team_members, so membership rows outlive the team. A member of a
   * soft-deleted team is reported as "not a member" (null), the same shape
   * callers already handle for users who were never on the team (issue #88).
   *
   * @param teamId - Team ID
   * @param userId - User ID
   * @returns Team member or null if not found (or if the team is soft-deleted)
   *
   * @example
   * const member = await TeamMemberService.getByTeamAndUser('team-123', 'user-456')
   */
  static async getByTeamAndUser(
    teamId: string,
    userId: string
  ): Promise<TeamMember | null> {
    if (!teamId || !userId) {
      return null
    }

    return queryOneWithRLS<TeamMember>(
      `SELECT tm.*
         FROM "team_members" tm
         INNER JOIN "teams" t ON t.id = tm."teamId"
        WHERE tm."teamId" = $1 AND tm."userId" = $2 AND t."deletedAt" IS NULL`,
      [teamId, userId],
      userId
    )
  }

  /**
   * List all team members with user details
   *
   * @param teamId - Team ID
   * @param requestingUserId - User ID making the request (for RLS)
   * @returns Array of team members with user information
   *
   * @example
   * const members = await TeamMemberService.listByTeam('team-123', 'user-456')
   */
  static async listByTeam(
    teamId: string,
    requestingUserId: string
  ): Promise<TeamMemberWithUser[]> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    return queryWithRLS<TeamMemberWithUser>(
      `SELECT
        tm.*,
        u.name as "userName",
        u.email as "userEmail",
        u.image as "userImage"
      FROM "team_members" tm
      INNER JOIN "users" u ON tm."userId" = u.id
      WHERE tm."teamId" = $1
      ORDER BY
        CASE tm.role
          WHEN 'owner' THEN 1
          WHEN 'admin' THEN 2
          WHEN 'member' THEN 3
          WHEN 'viewer' THEN 4
          ELSE 5
        END,
        tm."joinedAt" ASC`,
      [teamId],
      requestingUserId
    )
  }

  /**
   * Get user's role in a team
   *
   * Only resolves roles in active teams: a member of a soft-deleted team
   * (teams."deletedAt" set) is reported as not a member (issue #88).
   *
   * @param teamId - Team ID
   * @param userId - User ID
   * @returns The user's role or null if not a member (or if the team is soft-deleted)
   *
   * @example
   * const role = await TeamMemberService.getRole('team-123', 'user-456')
   */
  static async getRole(teamId: string, userId: string): Promise<TeamRole | null> {
    if (!teamId || !userId) {
      return null
    }

    const member = await queryOneWithRLS<{ role: TeamRole }>(
      `SELECT tm.role
         FROM "team_members" tm
         INNER JOIN "teams" t ON t.id = tm."teamId"
        WHERE tm."teamId" = $1 AND tm."userId" = $2 AND t."deletedAt" IS NULL`,
      [teamId, userId],
      userId
    )

    return member?.role ?? null
  }

  // ===========================================
  // MUTATIONS
  // ===========================================

  /**
   * Add a user to a team
   *
   * @param teamId - Team ID
   * @param userId - User ID to add
   * @param role - Role to assign
   * @param options - Additional options (invitedBy)
   * @returns Created team member
   *
   * @example
   * const member = await TeamMemberService.add('team-123', 'user-456', 'member', {
   *   invitedBy: 'owner-user-id'
   * })
   */
  static async add(
    teamId: string,
    userId: string,
    role: TeamRole,
    options: AddMemberOptions = {}
  ): Promise<TeamMember> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    if (!userId || userId.trim() === '') {
      throw new Error('User ID is required')
    }

    if (!role) {
      throw new Error('Role is required')
    }

    // Check if already a member
    const existing = await this.getByTeamAndUser(teamId, userId)
    if (existing) {
      throw new Error('User is already a member of this team')
    }

    // Insert via the SERVICE pool (bypass). The GUC here is the TARGET member
    // being added (not the actor), and the new member is not yet part of the
    // team, so the membership-based team_members insert policy would deny every
    // add under real RLS. The actor's authorization to add members is enforced
    // at the API/action layer (verifyTeamPermission), not by RLS.
    // Only into an active team: the share lock makes a concurrent TeamService.delete wait for this
    // insert, so it cannot leave a membership behind in a team it just deleted.
    const result = await mutateWithRLS<TeamMember>(
      `INSERT INTO "team_members" ("teamId", "userId", role, "invitedBy", "joinedAt")
       SELECT t.id, $2, $3, $4, NOW() FROM "teams" t
       WHERE t.id = $1 AND t."deletedAt" IS NULL
       FOR SHARE OF t
       RETURNING *`,
      [teamId, userId, role, options.invitedBy || null],
      userId,
      { service: true }
    )

    if (!result.rows[0]) {
      throw new Error('Team not found')
    }

    return result.rows[0]
  }

  /**
   * Add user to the global team (for single-tenant invite flow)
   *
   * @param userId - User ID to add
   * @param role - Role to assign (default: APP_CONFIG_MERGED.teams.roles.defaultTeamRole)
   * @param invitedBy - User ID who invited them
   *
   * @example
   * await TeamMemberService.addToGlobal('user-123', undefined, 'owner-id')
   */
  static async addToGlobal(
    userId: string,
    role: TeamRole = APP_CONFIG_MERGED.teams.roles.defaultTeamRole as TeamRole,
    invitedBy?: string
  ): Promise<void> {
    if (!userId || userId.trim() === '') {
      throw new Error('User ID is required')
    }

    const team = await TeamService.getGlobal()
    if (!team) {
      throw new Error('No global team exists')
    }

    // Check if already a member
    const existing = await this.getByTeamAndUser(team.id, userId)
    if (existing) {
      // Already a member, just return
      return
    }

    await this.add(team.id, userId, role, { invitedBy })
  }

  /**
   * Transfer team ownership to another member
   *
   * Only the current owner transfers, and only to a current member of the team. In one transaction on the service
   * connection (the owner row is not writable through RLS): the new owner gets `owner`, the previous owner becomes
   * `admin`, and `teams.ownerId` follows. The caller authenticates `currentOwnerId` (its session user).
   *
   * Throws an Error whose `.code` is `SAME_OWNER`, `NOT_OWNER` (no active team owned by `currentOwnerId`) or
   * `NOT_A_MEMBER` (the new owner is not a member of the team); nothing changes then.
   *
   * @param teamId - Team ID
   * @param newOwnerId - User ID of the new owner (must be existing member)
   * @param currentOwnerId - Current owner's user ID (for verification)
   * @returns Updated team members (both old and new owner)
   *
   * @example
   * await TeamMemberService.transferOwnership('team-123', 'new-owner-id', 'current-owner-id')
   */
  static async transferOwnership(
    teamId: string,
    newOwnerId: string,
    currentOwnerId: string
  ): Promise<{ previousOwner: TeamMember; newOwner: TeamMember }> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    if (!newOwnerId || newOwnerId.trim() === '') {
      throw new Error('New owner ID is required')
    }

    if (!currentOwnerId || currentOwnerId.trim() === '') {
      throw new Error('Current owner ID is required')
    }

    const fail = (code: string, message: string) => Object.assign(new Error(message), { code })

    const tx = await getServiceTransactionClient()
    try {
      // The team row is locked so two transfers of the same team run one after the other.
      const team = await tx.queryOne<{ ownerId: string }>(
        `SELECT "ownerId" FROM "teams" WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`,
        [teamId]
      )
      if (!team || team.ownerId !== currentOwnerId) {
        throw fail('NOT_OWNER', 'Only the current owner can transfer ownership')
      }
      if (newOwnerId === currentOwnerId) {
        throw fail('SAME_OWNER', 'New owner must be different from current owner')
      }
      // Before their member row is touched: the deletion of an account takes both in this order
      await lockTeamOwner(tx, newOwnerId).catch(error => {
        throw error.code === 'ACCOUNT_DELETED' ? fail('NOT_A_MEMBER', 'New owner must be an existing team member') : error
      })

      const [newOwner] = await tx.query<TeamMember>(
        `UPDATE "team_members" SET role = 'owner', "updatedAt" = NOW()
         WHERE "teamId" = $1 AND "userId" = $2
         RETURNING *`,
        [teamId, newOwnerId]
      )
      if (!newOwner) {
        throw fail('NOT_A_MEMBER', 'New owner must be an existing team member')
      }

      const [previousOwner] = await tx.query<TeamMember>(
        `UPDATE "team_members" SET role = 'admin', "updatedAt" = NOW()
         WHERE "teamId" = $1 AND "userId" = $2 AND role = 'owner'
         RETURNING *`,
        [teamId, currentOwnerId]
      )
      if (!previousOwner) {
        throw fail('NOT_OWNER', 'Only the current owner can transfer ownership')
      }

      await tx.query(`UPDATE "teams" SET "ownerId" = $1, "updatedAt" = NOW() WHERE id = $2`, [newOwnerId, teamId])
      await tx.commit()
      return { previousOwner, newOwner }
    } catch (error) {
      await tx.rollback()
      throw error
    }
  }

  /**
   * Remove a user from a team
   *
   * @param teamId - Team ID
   * @param userId - User ID to remove
   * @param actorId - User removing them (RLS context): the team's owner or admin, or `userId` leaving on their own
   * @param options - `{ service: true }` only after the caller checked the permission and the role hierarchy
   *   (removeMember does): the RLS policy knows team roles only, not teams.appRoleBypass (#458). `expectedRole`: the
   *   role the caller checked
   * @throws When no row was removed (not a member, their role changed, or RLS refused it)
   *
   * @example
   * await TeamMemberService.remove('team-123', 'user-456', 'owner-id')
   */
  static async remove(teamId: string, userId: string, actorId: string, options?: TeamMemberWriteOptions): Promise<void> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    if (!userId || userId.trim() === '') {
      throw new Error('User ID is required')
    }

    if (!actorId) {
      throw new Error('Actor ID is required')
    }

    // Check if user is owner (can't remove owner)
    const userRole = await this.getRole(teamId, userId)
    if (userRole === 'owner') {
      throw new Error('Cannot remove team owner. Transfer ownership first.')
    }

    const { expectedRole, ...rlsOptions } = options ?? {}
    const result = await mutateWithRLS(
      'DELETE FROM "team_members" WHERE "teamId" = $1 AND "userId" = $2 AND role = $3',
      [teamId, userId, expectedRole ?? userRole],
      actorId,
      rlsOptions
    )

    // Zero rows is not a success: the caller must not report a removal that did not happen (#458)
    if (result.rowCount === 0) {
      throw new Error('Team member not found, or their role changed')
    }
  }

  /**
   * Update user's role in a team
   *
   * @param teamId - Team ID
   * @param userId - User ID
   * @param role - New role
   * @param actorId - User changing the role (RLS context): the team's owner, or an admin for roles below admin
   * @param options - `{ service: true }` only after the caller checked the permission and the role hierarchy
   *   (updateMemberRole does): the RLS policy knows team roles only, not teams.appRoleBypass (#458). `expectedRole`:
   *   the current role the caller checked
   * @returns Updated team member
   *
   * @example
   * const member = await TeamMemberService.updateRole('team-123', 'user-456', 'admin', 'owner-id')
   */
  static async updateRole(
    teamId: string,
    userId: string,
    role: TeamRole,
    actorId: string,
    options?: TeamMemberWriteOptions
  ): Promise<TeamMember> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    if (!userId || userId.trim() === '') {
      throw new Error('User ID is required')
    }

    if (!actorId) {
      throw new Error('Actor ID is required')
    }

    if (!role) {
      throw new Error('Role is required')
    }

    // Check if user is owner (can't change owner's role)
    const currentRole = await this.getRole(teamId, userId)
    if (currentRole === 'owner' && role !== 'owner') {
      throw new Error('Cannot change owner role. Transfer ownership first.')
    }

    const { expectedRole, ...rlsOptions } = options ?? {}
    const result = await mutateWithRLS<TeamMember>(
      `UPDATE "team_members"
       SET role = $3, "updatedAt" = NOW()
       WHERE "teamId" = $1 AND "userId" = $2 AND role = $4
       RETURNING *`,
      [teamId, userId, role, expectedRole ?? currentRole],
      actorId,
      rlsOptions
    )

    if (!result.rows[0]) {
      throw new Error('Team member not found, or their role changed')
    }

    return result.rows[0]
  }

  // ===========================================
  // PERMISSION CHECKS
  // ===========================================

  /**
   * Check if user is a member of a team
   *
   * Only counts membership in active teams: a member of a soft-deleted team
   * (teams."deletedAt" set) is reported as not a member (issue #88).
   *
   * @param teamId - Team ID
   * @param userId - User ID
   * @returns True if user is a member of an active team
   *
   * @example
   * const isMember = await TeamMemberService.isMember('team-123', 'user-456')
   */
  static async isMember(teamId: string, userId: string): Promise<boolean> {
    if (!teamId || !userId) {
      return false
    }

    const member = await queryOneWithRLS<{ id: string }>(
      `SELECT tm.id
         FROM "team_members" tm
         INNER JOIN "teams" t ON t.id = tm."teamId"
        WHERE tm."teamId" = $1 AND tm."userId" = $2 AND t."deletedAt" IS NULL`,
      [teamId, userId],
      userId
    )

    return !!member
  }

  /**
   * Get count of team members
   *
   * @param teamId - Team ID
   * @returns Number of members
   *
   * @example
   * const count = await TeamMemberService.count('team-123')
   */
  static async count(teamId: string): Promise<number> {
    if (!teamId || teamId.trim() === '') {
      return 0
    }

    const result = await queryOneWithRLS<{ count: string }>(
      'SELECT COUNT(*) as count FROM "team_members" WHERE "teamId" = $1',
      [teamId]
    )

    return parseInt(result?.count ?? '0', 10)
  }

  /**
   * Get count of members by role
   *
   * @param teamId - Team ID
   * @returns Object with role counts
   *
   * @example
   * const counts = await TeamMemberService.countByRole('team-123')
   * // { owner: 1, admin: 2, member: 5, viewer: 3 }
   */
  static async countByRole(teamId: string): Promise<Record<string, number>> {
    if (!teamId || teamId.trim() === '') {
      return {}
    }

    const results = await queryWithRLS<{ role: string; count: string }>(
      `SELECT role, COUNT(*) as count
       FROM "team_members"
       WHERE "teamId" = $1
       GROUP BY role`,
      [teamId]
    )

    const counts: Record<string, number> = {}
    for (const row of results) {
      counts[row.role] = parseInt(row.count, 10)
    }

    return counts
  }

  // ===========================================
  // FILTERING QUERIES
  // ===========================================

  /**
   * List all team memberships for a user
   * Useful for team switcher or user profile
   *
   * @param userId - User ID
   * @returns Array of memberships with team details
   *
   * @example
   * const memberships = await TeamMemberService.listByUser('user-123')
   */
  static async listByUser(userId: string): Promise<Array<TeamMember & {
    teamName: string
    teamSlug: string
  }>> {
    if (!userId || userId.trim() === '') {
      throw new Error('User ID is required')
    }

    return queryWithRLS<TeamMember & { teamName: string; teamSlug: string }>(
      `SELECT
        tm.*,
        t.name as "teamName",
        t.slug as "teamSlug"
      FROM "team_members" tm
      INNER JOIN "teams" t ON tm."teamId" = t.id
      WHERE tm."userId" = $1
      ORDER BY
        CASE tm.role
          WHEN 'owner' THEN 1
          WHEN 'admin' THEN 2
          WHEN 'member' THEN 3
          WHEN 'viewer' THEN 4
          ELSE 5
        END,
        tm."joinedAt" DESC`,
      [userId],
      userId
    )
  }

  /**
   * List team members filtered by role
   *
   * @param teamId - Team ID
   * @param role - Role to filter by
   * @param requestingUserId - User ID making the request (for RLS)
   * @returns Array of members with that role
   *
   * @example
   * const admins = await TeamMemberService.listByRole('team-123', 'admin', 'user-456')
   */
  static async listByRole(
    teamId: string,
    role: TeamRole,
    requestingUserId: string
  ): Promise<TeamMemberWithUser[]> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    if (!role) {
      throw new Error('Role is required')
    }

    return queryWithRLS<TeamMemberWithUser>(
      `SELECT
        tm.*,
        u.name as "userName",
        u.email as "userEmail",
        u.image as "userImage"
      FROM "team_members" tm
      INNER JOIN "users" u ON tm."userId" = u.id
      WHERE tm."teamId" = $1 AND tm.role = $2
      ORDER BY tm."joinedAt" ASC`,
      [teamId, role],
      requestingUserId
    )
  }

  /**
   * Search team members by name or email
   *
   * @param teamId - Team ID
   * @param query - Search query (name or email)
   * @param requestingUserId - User ID making the request (for RLS)
   * @returns Array of matching members
   *
   * @example
   * const results = await TeamMemberService.search('team-123', 'john', 'user-456')
   */
  static async search(
    teamId: string,
    query: string,
    requestingUserId: string
  ): Promise<TeamMemberWithUser[]> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    if (!query || query.trim() === '') {
      return this.listByTeam(teamId, requestingUserId)
    }

    const searchPattern = containsPattern(query.trim().toLowerCase())

    return queryWithRLS<TeamMemberWithUser>(
      `SELECT
        tm.*,
        u.name as "userName",
        u.email as "userEmail",
        u.image as "userImage"
      FROM "team_members" tm
      INNER JOIN "users" u ON tm."userId" = u.id
      WHERE tm."teamId" = $1
        AND (LOWER(u.name) LIKE $2 ${LIKE_ESCAPE_CLAUSE} OR LOWER(u.email) LIKE $2 ${LIKE_ESCAPE_CLAUSE})
      ORDER BY
        CASE tm.role
          WHEN 'owner' THEN 1
          WHEN 'admin' THEN 2
          WHEN 'member' THEN 3
          WHEN 'viewer' THEN 4
          ELSE 5
        END,
        tm."joinedAt" ASC`,
      [teamId, searchPattern],
      requestingUserId
    )
  }

  /**
   * Get recently joined members
   *
   * @param teamId - Team ID
   * @param limit - Maximum number of members to return (default: 10)
   * @param requestingUserId - User ID making the request (for RLS)
   * @returns Array of recently joined members
   *
   * @example
   * const recent = await TeamMemberService.getRecentlyJoined('team-123', 5, 'user-456')
   */
  static async getRecentlyJoined(
    teamId: string,
    limit: number = 10,
    requestingUserId: string
  ): Promise<TeamMemberWithUser[]> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    return queryWithRLS<TeamMemberWithUser>(
      `SELECT
        tm.*,
        u.name as "userName",
        u.email as "userEmail",
        u.image as "userImage"
      FROM "team_members" tm
      INNER JOIN "users" u ON tm."userId" = u.id
      WHERE tm."teamId" = $1
      ORDER BY tm."joinedAt" DESC
      LIMIT $2`,
      [teamId, limit],
      requestingUserId
    )
  }

  /**
   * Get members who were invited by a specific user
   *
   * @param teamId - Team ID
   * @param invitedByUserId - User ID who sent the invitations
   * @param requestingUserId - User ID making the request (for RLS)
   * @returns Array of members invited by the user
   *
   * @example
   * const invited = await TeamMemberService.listInvitedBy('team-123', 'user-456', 'user-789')
   */
  static async listInvitedBy(
    teamId: string,
    invitedByUserId: string,
    requestingUserId: string
  ): Promise<TeamMemberWithUser[]> {
    if (!teamId || teamId.trim() === '') {
      throw new Error('Team ID is required')
    }

    if (!invitedByUserId || invitedByUserId.trim() === '') {
      throw new Error('Invited by user ID is required')
    }

    return queryWithRLS<TeamMemberWithUser>(
      `SELECT
        tm.*,
        u.name as "userName",
        u.email as "userEmail",
        u.image as "userImage"
      FROM "team_members" tm
      INNER JOIN "users" u ON tm."userId" = u.id
      WHERE tm."teamId" = $1 AND tm."invitedBy" = $2
      ORDER BY tm."joinedAt" DESC`,
      [teamId, invitedByUserId],
      requestingUserId
    )
  }
}
