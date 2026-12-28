/**
 * User Service
 *
 * Provides core user management functions including CRUD operations
 * and metadata management for users.
 *
 * @module UserService
 */

import { queryOneWithRLS, queryWithRLS, mutateWithRLS, getServiceTransactionClient } from '../db'
import { LAST_SUPERADMIN, LIVE_SUPERADMIN_SQL } from '../auth/last-superadmin'
import { MetaService } from './meta.service'
import type { User, UserRole } from '../../types/user.types'
import type { MetaDataType } from '../../types/meta.types'

// Update payload type
export interface UpdateUserPayload {
  firstName?: string
  lastName?: string
  name?: string
  image?: string
  country?: string
  timezone?: string
  language?: string
}

// Database user type (matches database schema)
interface DbUser {
  id: string
  email: string
  name?: string
  firstName?: string
  lastName?: string
  role: UserRole
  image?: string
  emailVerified?: boolean
  createdAt?: Date
  updatedAt?: Date
  country?: string
  timezone?: string
  language?: string
}

export class UserService {
  /**
   * Get user by ID or email
   *
   * @param identifier - User ID or email address
   * @param currentUserId - ID of the user making the request (for RLS)
   * @returns User object or null if not found
   *
   * @example
   * const user = await UserService.getUser('user-id-123', 'current-user-id')
   * const userByEmail = await UserService.getUser('user@example.com', 'current-user-id')
   */
  static async getUser(
    identifier: string,
    currentUserId: string
  ): Promise<User | null> {
    try {
      if (!identifier || identifier.trim() === '') {
        throw new Error('User identifier (ID or email) is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      const user = await queryOneWithRLS<DbUser>(
        `SELECT
          id,
          email,
          name,
          "firstName",
          "lastName",
          image,
          country,
          timezone,
          language,
          role,
          "emailVerified",
          "createdAt",
          "updatedAt"
        FROM "users"
        WHERE id = $1 OR email = $1`,
        [identifier],
        currentUserId
      )

      return user
    } catch (error) {
      console.error('UserService.getUser error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch user'
      )
    }
  }

  /**
   * Get user by email only (convenience method)
   *
   * @param email - User email address
   * @param currentUserId - ID of the user making the request (for RLS)
   * @returns User object or null if not found
   *
   * @example
   * const user = await UserService.getUserByEmail('user@example.com', 'current-user-id')
   */
  static async getUserByEmail(
    email: string,
    currentUserId: string
  ): Promise<User | null> {
    try {
      if (!email || email.trim() === '') {
        throw new Error('Email is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      const user = await queryOneWithRLS<DbUser>(
        `SELECT
          id,
          email,
          name,
          "firstName",
          "lastName",
          image,
          country,
          timezone,
          language,
          role,
          "emailVerified",
          "createdAt",
          "updatedAt"
        FROM "users"
        WHERE email = $1`,
        [email],
        currentUserId
      )

      return user
    } catch (error) {
      console.error('UserService.getUserByEmail error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch user by email'
      )
    }
  }

  /**
   * Get user by ID only (convenience method)
   *
   * @param userId - User ID
   * @param currentUserId - ID of the user making the request (for RLS)
   * @returns User object or null if not found
   *
   * @example
   * const user = await UserService.getUserById('user-id-123', 'current-user-id')
   */
  static async getUserById(
    userId: string,
    currentUserId: string
  ): Promise<User | null> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      const user = await queryOneWithRLS<DbUser>(
        `SELECT
          id,
          email,
          name,
          "firstName",
          "lastName",
          image,
          country,
          timezone,
          language,
          role,
          "emailVerified",
          "createdAt",
          "updatedAt"
        FROM "users"
        WHERE id = $1`,
        [userId],
        currentUserId
      )

      return user
    } catch (error) {
      console.error('UserService.getUserById error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch user by ID'
      )
    }
  }

  /**
   * Get multiple users by IDs (bulk operation)
   *
   * @param userIds - Array of user IDs
   * @param currentUserId - ID of the user making the request (for RLS)
   * @returns Array of user objects
   *
   * @example
   * const users = await UserService.getUsersByIds(['id-1', 'id-2'], 'current-user-id')
   */
  static async getUsersByIds(
    userIds: string[],
    currentUserId: string
  ): Promise<User[]> {
    try {
      if (!userIds || userIds.length === 0) {
        return []
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      // Create placeholders for the IDs
      const placeholders = userIds.map((_, index) => `$${index + 1}`).join(',')

      const users = await queryWithRLS<DbUser>(
        `SELECT
          id,
          email,
          name,
          "firstName",
          "lastName",
          image,
          country,
          timezone,
          language,
          role,
          "emailVerified",
          "createdAt",
          "updatedAt"
        FROM "users"
        WHERE id IN (${placeholders})`,
        userIds,
        currentUserId
      )

      return users
    } catch (error) {
      console.error('UserService.getUsersByIds error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch users by IDs'
      )
    }
  }

  /**
   * Update user information
   *
   * @param userId - ID of the user to update
   * @param updates - Partial user data to update
   * @param currentUserId - ID of the user making the request (for RLS)
   * @returns Updated user object
   *
   * @example
   * const updated = await UserService.updateUser(
   *   'user-id-123',
   *   { firstName: 'John', lastName: 'Doe' },
   *   'current-user-id'
   * )
   */
  static async updateUser(
    userId: string,
    updates: UpdateUserPayload,
    currentUserId: string
  ): Promise<User> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      if (!updates || Object.keys(updates).length === 0) {
        throw new Error('At least one field must be provided for update')
      }

      // Build dynamic update query
      const updateFields: string[] = []
      const values: unknown[] = []
      let paramCount = 1

      // Map of allowed fields to database columns
      const fieldMap: Record<string, string> = {
        firstName: '"firstName"',
        lastName: '"lastName"',
        name: 'name',
        image: 'image',
        country: 'country',
        timezone: 'timezone',
        language: 'language',
      }

      // Build SET clause dynamically
      Object.entries(updates).forEach(([key, value]) => {
        if (key in fieldMap && value !== undefined) {
          updateFields.push(`${fieldMap[key]} = $${paramCount++}`)
          values.push(value)
        }
      })

      if (updateFields.length === 0) {
        throw new Error('No valid fields provided for update')
      }

      // Add updatedAt timestamp
      updateFields.push(`"updatedAt" = CURRENT_TIMESTAMP`)

      // Add userId as the last parameter
      values.push(userId)

      const query = `
        UPDATE "users"
        SET ${updateFields.join(', ')}
        WHERE id = $${paramCount}
        RETURNING
          id,
          email,
          name,
          "firstName",
          "lastName",
          image,
          country,
          timezone,
          language,
          role,
          "emailVerified",
          "createdAt",
          "updatedAt"
      `

      const result = await mutateWithRLS<DbUser>(
        query,
        values,
        currentUserId
      )

      if (!result.rows[0]) {
        throw new Error('User not found or update failed')
      }

      return result.rows[0]
    } catch (error) {
      console.error('UserService.updateUser error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to update user'
      )
    }
  }

  /**
   * Get all metadata for a user
   * Wrapper around MetaService for user-specific metadata
   *
   * @param userId - ID of the user
   * @param currentUserId - ID of the user making the request (for RLS)
   * @param includePrivate - Whether to include private metadata (default: false)
   * @returns Object with metadata key-value pairs
   *
   * @example
   * const metas = await UserService.getUserMetas('user-id-123', 'current-user-id')
   * // Returns: { theme: 'dark', notifications: true, ... }
   */
  static async getUserMetas(
    userId: string,
    currentUserId: string,
    includePrivate = false
  ): Promise<Record<string, unknown>> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      return await MetaService.getEntityMetas(
        'user',
        userId,
        currentUserId,
        includePrivate
      )
    } catch (error) {
      console.error('UserService.getUserMetas error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch user metadata'
      )
    }
  }

  /**
   * Get specific metadata value for a user
   *
   * @param userId - ID of the user
   * @param metaKey - The metadata key to fetch
   * @param currentUserId - ID of the user making the request (for RLS)
   * @returns Metadata value or null if not found
   *
   * @example
   * const theme = await UserService.getUserMeta('user-id-123', 'theme', 'current-user-id')
   * // Returns: 'dark'
   */
  static async getUserMeta(
    userId: string,
    metaKey: string,
    currentUserId: string
  ): Promise<unknown> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!metaKey || metaKey.trim() === '') {
        throw new Error('Meta key is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      return await MetaService.getEntityMeta(
        'user',
        userId,
        metaKey,
        currentUserId
      )
    } catch (error) {
      console.error('UserService.getUserMeta error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch user metadata'
      )
    }
  }

  /**
   * Get specific metadata keys for a user
   *
   * @param userId - ID of the user
   * @param metaKeys - Array of metadata keys to fetch
   * @param currentUserId - ID of the user making the request (for RLS)
   * @returns Object with requested metadata key-value pairs
   *
   * @example
   * const metas = await UserService.getSpecificUserMetas(
   *   'user-id-123',
   *   ['theme', 'language'],
   *   'current-user-id'
   * )
   * // Returns: { theme: 'dark', language: 'en' }
   */
  static async getSpecificUserMetas(
    userId: string,
    metaKeys: string[],
    currentUserId: string
  ): Promise<Record<string, unknown>> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!metaKeys || metaKeys.length === 0) {
        return {}
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      return await MetaService.getSpecificEntityMetas(
        'user',
        userId,
        metaKeys,
        currentUserId
      )
    } catch (error) {
      console.error('UserService.getSpecificUserMetas error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch specific user metadata'
      )
    }
  }

  /**
   * Set or update a single user metadata value
   *
   * @param userId - ID of the user
   * @param metaKey - The metadata key
   * @param metaValue - The metadata value (will be stored as JSON)
   * @param currentUserId - ID of the user making the request (for RLS)
   * @param options - Additional options (isPublic, isSearchable, dataType)
   *
   * @example
   * await UserService.updateUserMeta(
   *   'user-id-123',
   *   'theme',
   *   'dark',
   *   'current-user-id',
   *   { isPublic: false }
   * )
   */
  static async updateUserMeta(
    userId: string,
    metaKey: string,
    metaValue: unknown,
    currentUserId: string,
    options?: { isPublic?: boolean; isSearchable?: boolean; dataType?: MetaDataType }
  ): Promise<void> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!metaKey || metaKey.trim() === '') {
        throw new Error('Meta key is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      await MetaService.setEntityMeta(
        'user',
        userId,
        metaKey,
        metaValue,
        currentUserId,
        options
      )
    } catch (error) {
      console.error('UserService.updateUserMeta error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to update user metadata'
      )
    }
  }

  /**
   * Set or update multiple user metadata values in bulk
   * More efficient than calling updateUserMeta multiple times
   *
   * @param userId - ID of the user
   * @param metas - Object with metadata key-value pairs
   * @param currentUserId - ID of the user making the request (for RLS)
   * @param options - Additional options (isPublic, isSearchable, dataType)
   *
   * @example
   * await UserService.updateUserMetas(
   *   'user-id-123',
   *   { theme: 'dark', language: 'en', notifications: true },
   *   'current-user-id'
   * )
   */
  static async updateUserMetas(
    userId: string,
    metas: Record<string, unknown>,
    currentUserId: string,
    options?: { isPublic?: boolean; isSearchable?: boolean; dataType?: MetaDataType }
  ): Promise<void> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!metas || Object.keys(metas).length === 0) {
        throw new Error('At least one metadata key-value pair is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      await MetaService.setBulkEntityMetas(
        'user',
        userId,
        metas,
        currentUserId,
        options
      )
    } catch (error) {
      console.error('UserService.updateUserMetas error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to update user metadata'
      )
    }
  }

  /**
   * Delete a specific user metadata key
   *
   * @param userId - ID of the user
   * @param metaKey - The metadata key to delete
   * @param currentUserId - ID of the user making the request (for RLS)
   *
   * @example
   * await UserService.deleteUserMeta('user-id-123', 'theme', 'current-user-id')
   */
  static async deleteUserMeta(
    userId: string,
    metaKey: string,
    currentUserId: string
  ): Promise<void> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!metaKey || metaKey.trim() === '') {
        throw new Error('Meta key is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      await MetaService.deleteEntityMeta(
        'user',
        userId,
        metaKey,
        currentUserId
      )
    } catch (error) {
      console.error('UserService.deleteUserMeta error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to delete user metadata'
      )
    }
  }

  /**
   * Delete all metadata for a user
   *
   * @param userId - ID of the user
   * @param currentUserId - ID of the user making the request (for RLS)
   *
   * @example
   * await UserService.deleteAllUserMetas('user-id-123', 'current-user-id')
   */
  static async deleteAllUserMetas(
    userId: string,
    currentUserId: string
  ): Promise<void> {
    try {
      if (!userId || userId.trim() === '') {
        throw new Error('User ID is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      await MetaService.deleteAllEntityMetas(
        'user',
        userId,
        currentUserId
      )
    } catch (error) {
      console.error('UserService.deleteAllUserMetas error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to delete all user metadata'
      )
    }
  }

  /**
   * Anonymize (soft-delete) a user account.
   *
   * A hard DELETE of the users row fails under foreign-key constraints (other
   * tables reference the user) and would orphan that history. Anonymizing
   * instead frees the UNIQUE email for re-registration, strips PII, revokes
   * every session, purges stored credentials, deactivates every API key and
   * removes the user from every team, while preserving referential integrity.
   * `userId` must come from the caller's session — a user may only anonymize
   * their own account.
   *
   * Rows that keep pointing at the anonymized user: the API audit log and
   * login events (history), billing usage events and subscriptions (team
   * billing), invitations they sent and the `invitedBy` of members they invited.
   * Removing the memberships never leaves a team without its owner (an owner
   * cannot delete their account); the last admin of a team simply leaves it.
   *
   * Throws an Error with `.code === 'OWNS_TEAMS'` when the user still owns
   * teams; the caller must surface that so ownership is transferred first.
   * Throws one with `.code === 'LAST_SUPERADMIN'` for the only superadmin: nobody could give the role to another.
   * In `single-user` mode the user can do neither, so their own team is deleted
   * with the account, as TeamService.delete does: a paid subscription
   * (TeamHasPaidSubscriptionError) or a hook (TeamDeleteVetoedError) refuses it.
   *
   * @param userId - ID of the account to anonymize (own account only)
   */
  static async anonymizeAccount(userId: string): Promise<void> {
    if (!userId || userId.trim() === '') {
      throw new Error('User ID is required')
    }

    const ownsTeams = () => Object.assign(
      new Error('Cannot delete account while owning teams. Transfer ownership or delete teams first.'),
      { code: 'OWNS_TEAMS' }
    )
    const { TeamService } = await import('./team.service')
    const teams = await TeamService.deletedWithOwner(userId)
    for (const team of teams) await TeamService.assertDeletable(team, userId)

    // Everything in one transaction on the service (RLS-bypass) pool:
    //    session, account, api_key and other teams' member rows are not the
    //    user's to write under RLS. A deployment whose app role is RLS-enforced
    //    MUST therefore set DATABASE_SERVICE_URL (the same prerequisite as the
    //    team/subscription bootstrap). The sync_user_name BEFORE-UPDATE trigger
    //    recomputes `name` from firstName/lastName, so they get neutral
    //    placeholders (=> name 'Deleted account') rather than NULL. Re-running
    //    it is safe: the email sentinel embeds the id (no UNIQUE conflict).
    const tx = await getServiceTransactionClient()
    let keyHashes: string[]
    try {
      // The lock order of every deletion of a user (see lockTeamOwner). For a superadmin, with every other one and by id,
      // as guardLastSuperadmin: of the last two, the second to leave waits for the first and is then refused
      const locked = await tx.query<{ id: string; role: string }>(
        `SELECT id, role FROM "users"
         WHERE id = $1 OR (${LIVE_SUPERADMIN_SQL} AND (SELECT role FROM "users" WHERE id = $1) = 'superadmin')
         ORDER BY id FOR NO KEY UPDATE`,
        [userId]
      )
      const isSuperadmin = locked.some(user => user.id === userId && user.role === 'superadmin')
      if (isSuperadmin && !locked.some(user => user.id !== userId)) {
        throw Object.assign(
          new Error('You are the only superadmin. Make another user a superadmin before deleting your account.'),
          { code: LAST_SUPERADMIN }
        )
      }
      for (const team of teams) {
        const members = await TeamService.markDeleted(tx, team.id, userId)
        // Somebody joined since deletedWithOwner: the team is not only the user's
        if (members.some(member => member !== userId)) throw ownsTeams()
      }
      await tx.query('DELETE FROM "team_members" WHERE "userId" = $1', [userId])
      await tx.query('DELETE FROM "users_metas" WHERE "userId" = $1', [userId])
      // The sessions and credentials after the memberships and before the UPDATE of the user: a password change writes
      // them and then needs the user's row, so in the other order each would wait for the other
      await tx.query('DELETE FROM "session" WHERE "userId" = $1', [userId])
      await tx.query('DELETE FROM "account" WHERE "userId" = $1', [userId])
      const anonymized = await tx.mutate(
        `UPDATE "users"
           SET email = 'deleted+' || id || '@deleted.invalid',
               "emailVerified" = false,
               "firstName" = 'Deleted',
               "lastName" = 'account',
               image = NULL,
               role = 'member'
         WHERE id = $1`,
        [userId]
      )
      if (anonymized.rowCount === 0) {
        throw new Error('User not found')
      }
      // Block while the user still owns teams (the rollback undoes the above). The UPDATE locked the user: a team being
      // created for them, or transferred to them, committed before this check, and a later one is refused.
      const ownedTeams = await tx.query('SELECT id FROM "teams" WHERE "ownerId" = $1 AND "deletedAt" IS NULL LIMIT 1', [userId])
      if (ownedTeams.length > 0) {
        throw ownsTeams()
      }
      // Again, for a session or a credential inserted since
      await tx.query('DELETE FROM "session" WHERE "userId" = $1', [userId])
      await tx.query('DELETE FROM "account" WHERE "userId" = $1', [userId])
      // Inactive rather than deleted, as suspendUser does: the audit log keeps the keys.
      const keys = await tx.query<{ keyHash: string }>(
        `UPDATE "api_key" SET status = 'inactive', "updatedAt" = NOW()
         WHERE "userId" = $1 AND status IS DISTINCT FROM 'inactive'
         RETURNING "keyHash"`,
        [userId]
      )
      keyHashes = keys.map(k => k.keyHash)
      // Again, for an invitation accepted since the first statement
      await tx.query('DELETE FROM "team_members" WHERE "userId" = $1', [userId])
      await tx.commit()
    } catch (error) {
      await tx.rollback()
      throw error
    }

    // validateApiKey caches a key for 5 minutes in this process: drop the deactivated ones now.
    const { invalidateApiKeyCache } = await import('../api/auth')
    for (const keyHash of keyHashes) invalidateApiKeyCache(keyHash)
    for (const team of teams) await TeamService.afterDelete(team, userId)
  }

  /**
   * Get metadata for multiple users in bulk (solves N+1 query problem)
   *
   * @param userIds - Array of user IDs
   * @param currentUserId - ID of the user making the request (for RLS)
   * @param includePrivate - Whether to include private metadata (default: false)
   * @returns Object mapping user IDs to their metadata
   *
   * @example
   * const metas = await UserService.getBulkUserMetas(
   *   ['user-1', 'user-2'],
   *   'current-user-id'
   * )
   * // Returns: { 'user-1': { theme: 'dark' }, 'user-2': { theme: 'light' } }
   */
  static async getBulkUserMetas(
    userIds: string[],
    currentUserId: string,
    includePrivate = false
  ): Promise<Record<string, Record<string, unknown>>> {
    try {
      if (!userIds || userIds.length === 0) {
        return {}
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      return await MetaService.getBulkEntityMetas(
        'user',
        userIds,
        currentUserId,
        includePrivate
      )
    } catch (error) {
      console.error('UserService.getBulkUserMetas error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to fetch bulk user metadata'
      )
    }
  }

  /**
   * Search users by metadata
   *
   * @param metaKey - The metadata key to search
   * @param metaValue - The metadata value to match
   * @param currentUserId - ID of the user making the request (for RLS)
   * @param limit - Maximum number of results (default: 100)
   * @param offset - Offset for pagination (default: 0)
   * @returns Object with user IDs and total count
   *
   * @example
   * const result = await UserService.searchUsersByMeta(
   *   'theme',
   *   'dark',
   *   'current-user-id',
   *   50,
   *   0
   * )
   * // Returns: { entities: ['user-1', 'user-2'], total: 2 }
   */
  static async searchUsersByMeta(
    metaKey: string,
    metaValue: unknown,
    currentUserId: string,
    limit = 100,
    offset = 0
  ): Promise<{ entities: string[]; total: number }> {
    try {
      if (!metaKey || metaKey.trim() === '') {
        throw new Error('Meta key is required')
      }

      if (!currentUserId || currentUserId.trim() === '') {
        throw new Error('Current user ID is required for authentication')
      }

      return await MetaService.searchByMeta(
        'user',
        metaKey,
        metaValue,
        currentUserId,
        limit,
        offset
      )
    } catch (error) {
      console.error('UserService.searchUsersByMeta error:', error)
      throw new Error(
        error instanceof Error ? error.message : 'Failed to search users by metadata'
      )
    }
  }
}