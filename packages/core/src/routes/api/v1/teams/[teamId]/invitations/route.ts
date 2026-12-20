import { NextRequest, NextResponse } from 'next/server'
import { queryWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db'
import {
  createApiResponse,
  createApiError,
  createPaginationMeta,
  parsePaginationParams,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
} from '@nextsparkjs/core/lib/api/helpers'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { MembershipService } from '@nextsparkjs/core/lib/services'
import { invitationStatusSchema } from '@nextsparkjs/core/lib/teams/schema'
import type { TeamInvitation } from '@nextsparkjs/core/lib/teams/types'

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request)
}

// GET /api/v1/teams/:teamId/invitations - List pending invitations for a team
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

      // Listing invitations — including who invited whom, to what role, and
      // when it expires — is gated by the same 'team.members.invite'
      // permission that already protects creating/cancelling one, not bare
      // membership: an invitation's raw acceptance token grants whoever holds
      // it the invitee's role, so a low-privilege member (member/viewer, who
      // typically lack 'team.members.invite') must not be able to read it
      // (see GHSA-rw2j-9mxg-rx98).
      const membership = await MembershipService.get(authResult.user!.id, teamId)
      const actionResult = membership.canPerformAction('team.members.invite')

      if (!actionResult.allowed) {
        const response = createApiError('Team not found or access denied', 404, null, 'TEAM_NOT_FOUND')
        return addCorsHeaders(response, req)
      }

      // Parse query parameters
      const { searchParams } = new URL(req.url)
      const { page, limit, offset } = parsePaginationParams(req, 50)
      const parsedStatus = invitationStatusSchema.safeParse(searchParams.get('status') || 'pending')
      if (!parsedStatus.success) {
        const response = createApiError('Validation error', 400, parsedStatus.error.issues, 'VALIDATION_ERROR')
        return addCorsHeaders(response, req)
      }
      const status = parsedStatus.data

      // Fetch team invitations — explicit column list, deliberately excluding
      // "token": it is a bearer credential that grants the invitee's role to
      // whoever holds it, and has no business leaving this endpoint at all
      // (see GHSA-rw2j-9mxg-rx98). The accept flow re-derives it server-side
      // from the URL param it already has; nothing legitimate reads it back
      // from this list response.
      const invitations = await queryWithRLS<
        Omit<TeamInvitation, 'token'> & {
          inviterName: string | null
          inviterEmail: string
        }
      >(
        `SELECT
          ti.id, ti."teamId", ti.email, ti.role, ti.status, ti."invitedBy",
          ti."expiresAt", ti."acceptedAt", ti."declinedAt", ti."createdAt", ti."updatedAt",
          u.name as "inviterName",
          u.email as "inviterEmail"
        FROM "team_invitations" ti
        INNER JOIN "users" u ON ti."invitedBy" = u.id
        WHERE ti."teamId" = $1 AND ti.status = $2
        ORDER BY ti."createdAt" DESC
        LIMIT $3 OFFSET $4`,
        [teamId, status, limit, offset],
        authResult.user!.id,
        // Service connection, after the permission check above: any role that holds team.members.invite lists the
        // invitations of the team, as the select policy of team_invitations is for the invitee and the owners and admins
        { service: true }
      )

      // Get total count for pagination
      const totalResult = await queryWithRLS<{ count: string }>(
        `SELECT COUNT(*) as count
         FROM "team_invitations" ti
         WHERE ti."teamId" = $1 AND ti.status = $2`,
        [teamId, status],
        authResult.user!.id,
        { service: true }
      )

      const total = parseInt(totalResult[0]?.count || '0', 10)
      const paginationMeta = createPaginationMeta(page, limit, total)

      const response = createApiResponse(invitations, paginationMeta)
      return addCorsHeaders(response, req)
    } catch (error) {
      console.error('Error fetching team invitations:', error)
      const response = createApiError('Internal server error', 500)
      return addCorsHeaders(response, req)
    }
  }
), 'read')

// DELETE /api/v1/teams/:teamId/invitations/:invitationId - Cancel/revoke an invitation
export const DELETE = withRateLimitTier(withApiLogging(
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

      // Get invitation ID from URL
      const url = new URL(req.url)
      const invitationId = url.searchParams.get('id')

      if (!invitationId) {
        const response = createApiError('Invitation ID is required', 400, null, 'MISSING_INVITATION_ID')
        return addCorsHeaders(response, req)
      }

      // Check if user has permission to manage invitations using MembershipService
      const membership = await MembershipService.get(authResult.user!.id, teamId)
      const actionResult = membership.canPerformAction('team.members.invite')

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

      // Delete the pending invitation. Service connection, and only here, after the permission check above: the
      // delete policy of team_invitations admits owners and admins only, so it would refuse a user whose app role
      // teams.appRoleBypass lets skip team permissions, or a role the project grants team.members.invite (#458)
      const result = await mutateWithRLS(
        `DELETE FROM "team_invitations"
         WHERE id = $1 AND "teamId" = $2 AND status = 'pending'
         RETURNING *`,
        [invitationId, teamId],
        authResult.user!.id,
        { service: true }
      )

      if (result.rowCount === 0) {
        const response = createApiError('Invitation not found or already processed', 404, null, 'INVITATION_NOT_FOUND')
        return addCorsHeaders(response, req)
      }

      const response = createApiResponse({ deleted: true, id: invitationId })
      return addCorsHeaders(response, req)
    } catch (error) {
      console.error('Error cancelling invitation:', error)
      const response = createApiError('Internal server error', 500)
      return addCorsHeaders(response, req)
    }
  }
), 'write')
