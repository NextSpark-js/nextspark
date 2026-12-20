import { NextRequest, NextResponse } from 'next/server'
import { queryOneWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db'
import {
  createApiResponse,
  createApiError,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
  readJsonObject,
} from '@nextsparkjs/core/lib/api/helpers'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { updateTeamSchema } from '@nextsparkjs/core/lib/teams/schema'
import { TeamService, TeamDeleteVetoedError, TeamHasPaidSubscriptionError, MembershipService } from '@nextsparkjs/core/lib/services'
import { TEAM_COLUMNS_SQL, canSeeTeamMetadata, withTeamMetadata } from '@nextsparkjs/core/lib/teams/response'
import type { Team, TeamRole } from '@nextsparkjs/core/lib/teams/types'

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request)
}

// GET /api/v1/teams/:teamId - Get team details
export const GET = withRateLimitTier(withApiLogging(
  async (req: NextRequest, { params }: { params: Promise<{ teamId: string }> }): Promise<NextResponse> => {
    try {
      // Authenticate using dual auth; the API-key scope is declared at the entry
      // point, which fails closed for keys that lack it (#93).
      const authResult = await authenticateRequest(req, { requiredScope: 'teams:read' })

      if (!authResult.success) {
        return createAuthFailureResponse(authResult)
      }

      if (authResult.rateLimitResponse) {
        return authResult.rateLimitResponse as NextResponse
      }

      const { teamId } = await params

      // Validate that teamId is not empty
      if (!teamId || teamId.trim() === '') {
        const response = createApiError('Team ID is required', 400, null, 'MISSING_TEAM_ID')
        return addCorsHeaders(response, req)
      }

      // Check if user is a member of the team
      const userRole = await queryOneWithRLS<{ role: TeamRole }>(
        'SELECT role FROM "team_members" WHERE "teamId" = $1 AND "userId" = $2',
        [teamId, authResult.user!.id],
        authResult.user!.id
      )

      if (!userRole) {
        const response = createApiError('Team not found or access denied', 404, null, 'TEAM_NOT_FOUND')
        return addCorsHeaders(response, req)
      }

      // Fetch team with member count
      const team = await queryOneWithRLS<Team & { memberCount: string; userRole: TeamRole }>(
        `SELECT
          ${TEAM_COLUMNS_SQL},
          COUNT(DISTINCT tm.id) as "memberCount",
          $2::text as "userRole"
        FROM "teams" t
        LEFT JOIN "team_members" tm ON t.id = tm."teamId"
        WHERE t.id = $1 AND t."deletedAt" IS NULL
        GROUP BY t.id`,
        [teamId, userRole.role],
        authResult.user!.id
      )

      if (!team) {
        const response = createApiError('Team not found', 404, null, 'TEAM_NOT_FOUND')
        return addCorsHeaders(response, req)
      }

      // `metadata` goes only to a member who can edit the team (#564)
      const responseData = {
        ...withTeamMetadata(team, canSeeTeamMetadata(authResult.user!.role, userRole.role)),
        memberCount: parseInt(team.memberCount, 10),
      }

      const response = createApiResponse(responseData)
      return addCorsHeaders(response, req)
    } catch (error) {
      console.error('Error fetching team:', error)
      const response = createApiError('Internal server error', 500)
      return addCorsHeaders(response, req)
    }
  }
), 'read')

// PATCH /api/v1/teams/:teamId - Update team (owners/admins only)
export const PATCH = withRateLimitTier(withApiLogging(
  async (req: NextRequest, { params }: { params: Promise<{ teamId: string }> }): Promise<NextResponse> => {
    try {
      // Authenticate using dual auth; the API-key scope is declared at the entry
      // point, which fails closed for keys that lack it (#93).
      const authResult = await authenticateRequest(req, { requiredScope: 'teams:write' })

      if (!authResult.success) {
        return createAuthFailureResponse(authResult)
      }

      if (authResult.rateLimitResponse) {
        return authResult.rateLimitResponse as NextResponse
      }

      const { teamId } = await params

      // Validate that teamId is not empty
      if (!teamId || teamId.trim() === '') {
        const response = createApiError('Team ID is required', 400, null, 'MISSING_TEAM_ID')
        return addCorsHeaders(response, req)
      }

      // Check if user has permission to edit team using MembershipService
      const membership = await MembershipService.get(authResult.user!.id, teamId)
      const actionResult = membership.canPerformAction('team.edit')

      if (!actionResult.allowed) {
        const response = NextResponse.json(
          {
            success: false,
            error: actionResult.message,
            reason: actionResult.reason,
            meta: actionResult.meta,
          },
          { status: 403 }
        )
        return addCorsHeaders(response, req)
      }

      const parsedBody = await readJsonObject(req)
      if (parsedBody.error) return addCorsHeaders(parsedBody.error, req)
      const body = parsedBody.data
      const validatedData = updateTeamSchema.parse(body)

      // Check if slug is being changed and if it's available
      if (validatedData.slug) {
        const slugAvailable = await TeamService.isSlugAvailable(validatedData.slug, teamId)
        if (!slugAvailable) {
          const response = createApiError('Team slug already exists', 409, null, 'SLUG_EXISTS')
          return addCorsHeaders(response, req)
        }
      }

      // Build dynamic update query
      const updates = []
      const values = []
      let paramCount = 1

      if (validatedData.name !== undefined) {
        updates.push(`name = $${paramCount++}`)
        values.push(validatedData.name)
      }

      if (validatedData.slug !== undefined) {
        updates.push(`slug = $${paramCount++}`)
        values.push(validatedData.slug)
      }

      if (validatedData.description !== undefined) {
        updates.push(`description = $${paramCount++}`)
        values.push(validatedData.description)
      }

      if (validatedData.avatarUrl !== undefined) {
        updates.push(`"avatarUrl" = $${paramCount++}`)
        values.push(validatedData.avatarUrl)
      }

      if (validatedData.settings !== undefined) {
        updates.push(`settings = $${paramCount++}`)
        values.push(JSON.stringify(validatedData.settings))
      }

      if (updates.length === 0) {
        const response = createApiError('No fields to update', 400, null, 'NO_FIELDS')
        return addCorsHeaders(response, req)
      }

      updates.push(`"updatedAt" = CURRENT_TIMESTAMP`)
      values.push(teamId)

      const query = `
        UPDATE "teams"
        SET ${updates.join(', ')}
        WHERE id = $${paramCount} AND "deletedAt" IS NULL
        RETURNING id
      `

      const result = await mutateWithRLS(query, values, authResult.user!.id)

      if (result.rows.length === 0) {
        const response = createApiError('Team not found', 404, null, 'TEAM_NOT_FOUND')
        return addCorsHeaders(response, req)
      }

      // Fetch team with member count
      const teamWithCount = await queryOneWithRLS<Team & { memberCount: string }>(
        `SELECT
          ${TEAM_COLUMNS_SQL},
          COUNT(DISTINCT tm.id) as "memberCount"
        FROM "teams" t
        LEFT JOIN "team_members" tm ON t.id = tm."teamId"
        WHERE t.id = $1 AND t."deletedAt" IS NULL
        GROUP BY t.id`,
        [teamId],
        authResult.user!.id
      )

      const responseData = {
        ...teamWithCount,
        memberCount: parseInt(teamWithCount?.memberCount || '0', 10),
      }

      const response = createApiResponse(responseData)
      return addCorsHeaders(response, req)
    } catch (error) {
      if (error instanceof Error && error.name === 'ZodError') {
        const zodError = error as { issues?: unknown[] }
        const response = createApiError('Validation error', 400, zodError.issues, 'VALIDATION_ERROR')
        return addCorsHeaders(response, req)
      }

      console.error('Error updating team:', error)
      const response = createApiError('Internal server error', 500)
      return addCorsHeaders(response, req)
    }
  }
), 'write')

// DELETE /api/v1/teams/:teamId - Delete team (owners only, NOT personal teams)
export const DELETE = withRateLimitTier(withApiLogging(
  async (req: NextRequest, { params }: { params: Promise<{ teamId: string }> }): Promise<NextResponse> => {
    try {
      // Authenticate using dual auth; the API-key scope is declared at the entry
      // point, which fails closed for keys that lack it (#93).
      const authResult = await authenticateRequest(req, { requiredScope: 'teams:delete' })

      if (!authResult.success) {
        return createAuthFailureResponse(authResult)
      }

      if (authResult.rateLimitResponse) {
        return authResult.rateLimitResponse as NextResponse
      }

      const { teamId } = await params

      // Validate that teamId is not empty
      if (!teamId || teamId.trim() === '') {
        const response = createApiError('Team ID is required', 400, null, 'MISSING_TEAM_ID')
        return addCorsHeaders(response, req)
      }

      // Use the TeamService.delete (handles owner check and personal team protection)
      try {
        await TeamService.delete(teamId, authResult.user!.id)

        const response = createApiResponse({ deleted: true, id: teamId })
        return addCorsHeaders(response, req)
      } catch (error) {
        if (error instanceof Error && error.message === 'Only team owner can delete the team') {
          const response = createApiError(
            'Insufficient permissions. Only team owner can delete the team.',
            403,
            null,
            'INSUFFICIENT_PERMISSIONS'
          )
          return addCorsHeaders(response, req)
        }

        if (error instanceof TeamDeleteVetoedError) {
          const response = createApiError(error.message, 409, null, error.code)
          return addCorsHeaders(response, req)
        }

        if (error instanceof TeamHasPaidSubscriptionError) {
          const response = createApiError(error.message, 409, null, error.code)
          return addCorsHeaders(response, req)
        }

        if (error instanceof Error && error.message === 'Team not found') {
          const response = createApiError('Team not found', 404, null, 'TEAM_NOT_FOUND')
          return addCorsHeaders(response, req)
        }

        if (error instanceof Error && error.message === 'The global team cannot be deleted') {
          const response = createApiError(error.message, 403, null, 'GLOBAL_TEAM_DELETE_FORBIDDEN')
          return addCorsHeaders(response, req)
        }

        if (error instanceof Error && error.message === 'The system admin team cannot be deleted') {
          const response = createApiError(error.message, 403, null, 'SYSTEM_TEAM_DELETE_FORBIDDEN')
          return addCorsHeaders(response, req)
        }

        if (error instanceof Error && error.message === 'Personal teams cannot be deleted') {
          const response = createApiError('Personal teams cannot be deleted', 403, null, 'PERSONAL_TEAM_DELETE_FORBIDDEN')
          return addCorsHeaders(response, req)
        }

        throw error
      }
    } catch (error) {
      console.error('Error deleting team:', error)
      const response = createApiError('Internal server error', 500)
      return addCorsHeaders(response, req)
    }
  }
), 'write')
