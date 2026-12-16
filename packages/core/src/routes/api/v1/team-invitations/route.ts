import { NextRequest, NextResponse } from 'next/server'
import { queryWithRLS } from '@nextsparkjs/core/lib/db'
import {
  createApiResponse,
  createApiError,
  createPaginationMeta,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
} from '@nextsparkjs/core/lib/api/helpers'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { invitationListQuerySchema } from '@nextsparkjs/core/lib/teams/schema'
import type { TeamInvitation } from '@nextsparkjs/core/lib/teams/types'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'

// The list carries the tokens of the caller's invitations: no cache keeps it
const respond = (response: NextResponse, req: NextRequest) => {
  response.headers.set('Cache-Control', 'private, no-store')
  return addCorsHeaders(response, req)
}

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request)
}

// GET /api/v1/team-invitations - List pending invitations for current user
export const GET = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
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

    // The invitee, from the session or the API key, never from the request
    const userEmail = authResult.user!.email

    // Parse query parameters (filter out null values so Zod defaults work)
    const { searchParams } = new URL(req.url)
    const queryParams = Object.fromEntries(
      Object.entries({
        page: searchParams.get('page'),
        limit: searchParams.get('limit'),
        status: searchParams.get('status'),
      }).filter(([, value]) => value !== null && value !== '')
    )

    const validatedQuery = invitationListQuerySchema.parse(queryParams)
    const { page, limit, status } = validatedQuery
    const offset = (page - 1) * limit

    // An account without an email has no invitations (the empty string must not match anything)
    if (!userEmail) {
      return respond(createApiResponse([], createPaginationMeta(page, limit, 0)), req)
    }

    // The invitee is not a member of the team yet, so RLS shows them neither the team nor who invited them: the rows
    // are read on the service connection, bound to the caller's own email, compared without case as accepting does
    // and as the pending-invitation index is built. Pending unless the caller asks for another status. The list is of
    // an account whose email is verified.
    const from = `FROM "team_invitations" ti
      INNER JOIN "teams" t ON ti."teamId" = t.id
      INNER JOIN "users" u ON ti."invitedBy" = u.id
      WHERE lower(ti.email) = lower($1) AND ti.status = $2 AND t."deletedAt" IS NULL
        AND EXISTS (SELECT 1 FROM "users" me WHERE me.id = $3 AND me."emailVerified")`
    const filters = [userEmail, status ?? 'pending', authResult.user!.id]

    // The token is what accepting or declining takes. A session (the invitee's own browser) gets it, as the hook needs
    // it; an API key that may only read the list does not.
    const token = authResult.type === 'session' ? 'ti.token,' : ''

    const invitations = await queryWithRLS<
      Omit<TeamInvitation, 'token'> & {
        token?: string
        teamName: string
        teamSlug: string
        inviterName: string | null
        inviterEmail: string
      }
    >(
      `SELECT
        ti.id, ti."teamId", ti.email, ti.role, ti.status, ${token}
        ti."invitedBy", ti."expiresAt", ti."acceptedAt", ti."declinedAt", ti."createdAt", ti."updatedAt",
        t.name as "teamName",
        t.slug as "teamSlug",
        u.name as "inviterName",
        u.email as "inviterEmail"
      ${from}
      ORDER BY ti."createdAt" DESC, ti.id
      LIMIT $4 OFFSET $5`,
      [...filters, limit, offset],
      authResult.user!.id,
      { service: true }
    )

    // Get total count for pagination
    const totalResult = await queryWithRLS<{ count: string }>(
      `SELECT COUNT(*) as count ${from}`,
      filters,
      authResult.user!.id,
      { service: true }
    )

    const total = parseInt(totalResult[0]?.count || '0', 10)
    const paginationMeta = createPaginationMeta(page, limit, total)

    return respond(createApiResponse(invitations, paginationMeta), req)
  } catch (error) {
    if (error instanceof Error && error.name === 'ZodError') {
      const zodError = error as { issues?: unknown[] }
      const response = createApiError('Validation error', 400, zodError.issues, 'VALIDATION_ERROR')
      return addCorsHeaders(response, req)
    }
    console.error('Error fetching invitations:', error)
    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, req)
  }
}), 'read');
