import { NextRequest, NextResponse } from 'next/server'
import { queryWithRLS, getServiceTransactionClient, queryRows } from '@nextsparkjs/core/lib/db'
import {
  createApiResponse,
  createApiError,
  createPaginationMeta,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
  readJsonObject,
} from '@nextsparkjs/core/lib/api/helpers'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { isSuperAdmin } from '@nextsparkjs/core/lib/api/auth/permissions'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { containsPattern, LIKE_ESCAPE_CLAUSE } from '@nextsparkjs/core/lib/utils/like-pattern'
import { searchTermTooLongError } from '@nextsparkjs/core/lib/api/error-response'
import { createTeamSchema, teamListQuerySchema } from '@nextsparkjs/core/lib/teams/schema'
import { TeamService } from '@nextsparkjs/core/lib/services'
import { TEAM_COLUMNS_SQL, canSeeTeamMetadata, withTeamMetadata } from '@nextsparkjs/core/lib/teams/response'
import { subscribeNewTeam } from '@nextsparkjs/core/lib/billing/default-plan'
import { lockTeamOwner } from '@nextsparkjs/core/lib/teams/owner-lock'
import type { Team } from '@nextsparkjs/core/lib/teams/types'
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config/config-sync'
import { ACTIVE_TEAM_COOKIE, activeTeamIdForSession } from '@nextsparkjs/core/lib/teams/active-team-cookie'

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request)
}

// GET /api/v1/teams - List user's teams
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

    // Parse query parameters (filter out null values so Zod defaults work)
    const { searchParams } = new URL(req.url)
    const queryParams = Object.fromEntries(
      Object.entries({
        page: searchParams.get('page'),
        limit: searchParams.get('limit'),
        search: searchParams.get('search'),
        sort: searchParams.get('sort'),
        order: searchParams.get('order'),
        scope: searchParams.get('scope'),
      }).filter(([, value]) => value !== null && value !== '')
    )

    const validatedQuery = teamListQuerySchema.parse(queryParams)
    const { page, limit, search, sort, order, scope } = validatedQuery
    const offset = (page - 1) * limit

    const tooLong = searchTermTooLongError(search)
    if (tooLong) return addCorsHeaders(tooLong, req)

    // Check if scope=all is requested (requires superadmin or developer)
    const requestAllTeams = scope === 'all'
    if (requestAllTeams && !isSuperAdmin(authResult)) {
      const response = createApiError(
        'Insufficient permissions. Superadmin access required for scope=all.',
        403
      )
      return addCorsHeaders(response, req)
    }

    // Build WHERE clause based on filters
    // If scope=all (superadmin or developer), don't filter by user.
    // For a user's own list, exclude soft-deleted teams: a member (e.g. the former
    // owner of a discarded personal team) keeps their team_members row, so without
    // this filter a stale active-team pointer to a deleted team resurfaces in the
    // list and the client team resolver (which matches on membership, not deletedAt)
    // re-selects it. scope=all stays unfiltered so admins can still see deleted teams.
    let whereClause = requestAllTeams ? 'WHERE 1=1' : 'WHERE tm."userId" = $1 AND t."deletedAt" IS NULL'
    const queryValues: unknown[] = requestAllTeams ? [] : [authResult.user!.id]
    let paramCount = requestAllTeams ? 1 : 2

    if (search) {
      whereClause += ` AND (t.name ILIKE $${paramCount} ${LIKE_ESCAPE_CLAUSE} OR t.description ILIKE $${paramCount} ${LIKE_ESCAPE_CLAUSE})`
      queryValues.push(containsPattern(search))
      paramCount++
    }

    // Build ORDER BY clause
    const orderByMap: Record<string, string> = {
      createdAt: 't."createdAt"',
      updatedAt: 't."updatedAt"',
      name: 't.name',
    }
    const orderByClause = `${orderByMap[sort]} ${order.toUpperCase()}`

    // Add pagination params
    queryValues.push(limit, offset)

    let teams: (Team & { userRole: string | null; joinedAt?: string; memberCount: string })[]
    let totalResult: { count: string }[]

    if (requestAllTeams) {
      // Superadmin query: get all teams without user membership filter
      teams = await queryRows<Team & { userRole: string | null; memberCount: string }>(
        `SELECT
          ${TEAM_COLUMNS_SQL},
          NULL as "userRole",
          COUNT(DISTINCT tm.id) as "memberCount"
        FROM "teams" t
        LEFT JOIN "team_members" tm ON t.id = tm."teamId"
        ${whereClause}
        GROUP BY t.id
        ORDER BY ${orderByClause}
        LIMIT $${paramCount++} OFFSET $${paramCount++}`,
        queryValues
      )

      // Get total count for pagination (superadmin)
      totalResult = await queryRows<{ count: string }>(
        `SELECT COUNT(DISTINCT t.id) as count
         FROM "teams" t
         ${whereClause}`,
        queryValues.slice(0, -2) // Remove limit and offset
      )
    } else {
      // Regular user query: filter by membership
      // tm."joinedAt" is unambiguous here (not an aggregation concern): the
      // WHERE clause already pins tm."userId" = the caller, so tm is exactly
      // this user's own membership row in each team — the same "joinedAt"
      // dual-auth.ts's getUserDefaultTeamId() uses to pick a default team.
      // Its absence here (never selected, even though the client sorted by
      // it) made TeamContext's #115 fix a no-op in production: every
      // `joinedAt` came back undefined, so `new Date(undefined).getTime()`
      // compared NaN to NaN and the client silently kept the API's row
      // order instead of the earliest-joined team.
      teams = await queryWithRLS<Team & { userRole: string; joinedAt: string; memberCount: string }>(
        `SELECT
          ${TEAM_COLUMNS_SQL},
          tm.role as "userRole",
          tm."joinedAt" as "joinedAt",
          COUNT(DISTINCT tm2.id) as "memberCount"
        FROM "teams" t
        INNER JOIN "team_members" tm ON t.id = tm."teamId"
        LEFT JOIN "team_members" tm2 ON t.id = tm2."teamId"
        ${whereClause}
        GROUP BY t.id, tm.role, tm."joinedAt"
        ORDER BY ${orderByClause}
        LIMIT $${paramCount++} OFFSET $${paramCount++}`,
        queryValues,
        authResult.user!.id
      )

      // Get total count for pagination (regular user)
      totalResult = await queryWithRLS<{ count: string }>(
        `SELECT COUNT(DISTINCT t.id) as count
         FROM "teams" t
         INNER JOIN "team_members" tm ON t.id = tm."teamId"
         ${whereClause}`,
        queryValues.slice(0, -2), // Remove limit and offset
        authResult.user!.id
      )
    }

    const total = parseInt(totalResult[0]?.count || '0', 10)
    const paginationMeta = createPaginationMeta(page, limit, total)

    // Transform data
    // `metadata` goes only to a member who can edit the team (#564); scope=all is already superadmin-only.
    const appRole = authResult.user!.role
    // The team this session's activeTeamId cookie names (none for an API key): TeamProvider does not write it again
    const activeTeamId = activeTeamIdForSession(req.cookies.get(ACTIVE_TEAM_COOKIE)?.value, authResult.sessionId)
    const teamsWithMembers = teams.map((team) => ({
      ...withTeamMetadata(team, requestAllTeams || canSeeTeamMetadata(appRole, team.userRole)),
      memberCount: parseInt(team.memberCount, 10),
      isActive: team.id === activeTeamId,
    }))

    const response = createApiResponse(teamsWithMembers, paginationMeta)
    return addCorsHeaders(response, req)
  } catch (error) {
    if (error instanceof Error && error.name === 'ZodError') {
      const zodError = error as { issues?: unknown[] }
      const response = createApiError('Validation error', 400, zodError.issues, 'VALIDATION_ERROR')
      return addCorsHeaders(response, req)
    }
    console.error('Error fetching teams:', error)
    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, req)
  }
}), 'read')

// POST /api/v1/teams - Create new team
export const POST = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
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

    const parsedBody = await readJsonObject(req)
    if (parsedBody.error) return addCorsHeaders(parsedBody.error, req)
    const body = parsedBody.data
    const validatedData = createTeamSchema.parse(body)

    const { mode, options } = APP_CONFIG_MERGED.teams
    const userId = authResult.user!.id

    // Validate if the mode allows creating teams
    if (mode !== 'multi-tenant') {
      const response = createApiError(
        'Team creation is not allowed in this mode',
        403,
        null,
        'TEAM_CREATION_DISABLED'
      )
      return addCorsHeaders(response, req)
    }

    // Validate allowCreateTeams option
    const allowCreateTeams = options?.allowCreateTeams ?? true
    if (!allowCreateTeams) {
      // Check if user is already owner of any team
      const ownedTeams = await queryWithRLS<{ count: string }>(
        `SELECT COUNT(*) as count FROM "team_members"
         WHERE "userId" = $1 AND role = 'owner'`,
        [userId],
        userId
      )

      if (parseInt(ownedTeams[0]?.count || '0', 10) > 0) {
        const response = createApiError(
          'You are already owner of a team. Creating additional teams is not allowed.',
          403,
          null,
          'MAX_TEAMS_REACHED'
        )
        return addCorsHeaders(response, req)
      }
    }

    // Check if slug is available
    const slugAvailable = await TeamService.isSlugAvailable(validatedData.slug)
    if (!slugAvailable) {
      const response = createApiError('Team slug already exists', 409, null, 'SLUG_EXISTS')
      return addCorsHeaders(response, req)
    }

    // The checks above authorize the creation; the team and its owner row are written on the service connection, as
    // TeamService.create does (the creator is not a member yet). One transaction.
    const tx = await getServiceTransactionClient()

    try {
      await lockTeamOwner(tx, userId)

      // maxTeamsPerUser: the teams the user owns. The per-user lock puts two creations of one user one after the other
      const maxTeamsPerUser = options?.maxTeamsPerUser
      if (typeof maxTeamsPerUser === 'number' && maxTeamsPerUser >= 0) {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`teams:create:${userId}`])
        const owned = await tx.queryOne<{ count: string }>(
          'SELECT COUNT(*) AS count FROM "teams" WHERE "ownerId" = $1 AND "deletedAt" IS NULL',
          [userId]
        )
        if (parseInt(owned?.count ?? '0', 10) >= maxTeamsPerUser) {
          await tx.rollback()
          const response = createApiError(
            `You can own at most ${maxTeamsPerUser} teams`,
            403,
            { limit: maxTeamsPerUser },
            'MAX_TEAMS_REACHED'
          )
          return addCorsHeaders(response, req)
        }
      }

      // Create team WITHOUT type column
      const [team] = await tx.query<Team>(
        `INSERT INTO "teams" (name, slug, description, "ownerId")
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [
          validatedData.name,
          validatedData.slug,
          validatedData.description || null,
          userId,
        ]
      )

      if (!team) {
        throw new Error('Failed to create team')
      }

      // Add creator as owner
      await tx.query(
        `INSERT INTO "team_members" ("teamId", "userId", role, "joinedAt")
         VALUES ($1, $2, 'owner', NOW())`,
        [team.id, authResult.user!.id]
      )

      await subscribeNewTeam(tx, team.id)

      await tx.commit()

      // Fetch team with member count
      const teamWithCount = await queryWithRLS<Team & { memberCount: string }>(
        `SELECT
          ${TEAM_COLUMNS_SQL},
          COUNT(DISTINCT tm.id) as "memberCount"
        FROM "teams" t
        LEFT JOIN "team_members" tm ON t.id = tm."teamId"
        WHERE t.id = $1
        GROUP BY t.id`,
        [team.id],
        authResult.user!.id
      )

      const responseData = {
        ...teamWithCount[0],
        memberCount: parseInt(teamWithCount[0]?.memberCount || '1', 10),
      }

      const response = createApiResponse(responseData, { created: true }, 201)
      return addCorsHeaders(response, req)
    } catch (error) {
      await tx.rollback()
      // The account was deleted while this request was running
      if ((error as { code?: string }).code === 'ACCOUNT_DELETED') {
        return addCorsHeaders(createApiError('Authentication required', 401, null, 'AUTHENTICATION_REQUIRED'), req)
      }
      // Two requests for one slug both pass the availability check above: the loser meets the unique index
      if ((error as { code?: string }).code === '23505' && (error as { constraint?: string }).constraint === 'teams_slug_key') {
        return addCorsHeaders(createApiError('Team slug already exists', 409, null, 'SLUG_EXISTS'), req)
      }
      throw error
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'ZodError') {
      const zodError = error as { issues?: unknown[] }
      const response = createApiError('Validation error', 400, zodError.issues, 'VALIDATION_ERROR')
      return addCorsHeaders(response, req)
    }

    console.error('Error creating team:', error)
    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, req)
  }
}), 'write')
