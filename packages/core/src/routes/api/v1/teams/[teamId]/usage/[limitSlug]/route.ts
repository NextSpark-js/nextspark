/**
 * Team Usage API
 *
 * GET /api/v1/teams/[teamId]/usage/[limitSlug] - Get quota info
 * POST /api/v1/teams/[teamId]/usage/[limitSlug] - Track usage
 */

import { NextRequest, NextResponse } from 'next/server'
import { validateAndAuthenticateRequest, createApiResponse, createApiError, readJsonObject } from '@nextsparkjs/core/lib/api/helpers'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { corsPreflight } from '@nextsparkjs/core/lib/api/cors-response'
import { SubscriptionService, UsageService, MembershipService } from '@nextsparkjs/core/lib/services'
import * as z from 'zod'
import { trackUsageSchema } from '@nextsparkjs/core/lib/billing/schema'

// Over HTTP usage only goes up; giving quota back is for the server code that knows what was freed (UsageService.track)
const reportUsageSchema = trackUsageSchema.extend({ delta: z.number().int().positive() })

interface RouteParams {
  params: Promise<{ teamId: string; limitSlug: string }>
}

export const GET = withRateLimitTier(async function GET(request: NextRequest, props: RouteParams) {
  // Authenticate request; the API-key scope is declared at the entry point,
  // which fails closed for keys that lack it (#93).
  const { auth, rateLimitResponse, errorResponse } = await validateAndAuthenticateRequest(request, { requiredScope: 'billing:read' })
  if (rateLimitResponse) return rateLimitResponse
  if (!auth) return errorResponse ?? createApiError('Authentication required', 401, undefined, 'AUTHENTICATION_REQUIRED')

  const { teamId, limitSlug } = await props.params

  try {
    // Check if user has permission to view usage using MembershipService
    const membership = await MembershipService.get(auth.userId, teamId)
    const actionResult = membership.canPerformAction('team.billing.view')

    if (!actionResult.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: actionResult.message,
          reason: actionResult.reason,
          meta: actionResult.meta,
        },
        { status: 403 }
      )
    }

    const quota = await SubscriptionService.checkQuota(teamId, limitSlug)
    return createApiResponse(quota)
  } catch (error) {
    console.error('[Billing API] Error checking quota:', error)
    return createApiError('Failed to check quota', 500)
  }
}, 'read')

export const POST = withRateLimitTier(async function POST(request: NextRequest, props: RouteParams) {
  // Authenticate request; the API-key scope is declared at the entry point,
  // which fails closed for keys that lack it (#93).
  const { auth, rateLimitResponse, errorResponse } = await validateAndAuthenticateRequest(request, { requiredScope: 'billing:write' })
  if (rateLimitResponse) return rateLimitResponse
  if (!auth) return errorResponse ?? createApiError('Authentication required', 401, undefined, 'AUTHENTICATION_REQUIRED')

  const { teamId, limitSlug } = await props.params

  try {
    // Check if user has permission to track usage using MembershipService
    const membership = await MembershipService.get(auth.userId, teamId)
    const actionResult = membership.canPerformAction('team.billing.manage')

    if (!actionResult.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: actionResult.message,
          reason: actionResult.reason,
          meta: actionResult.meta,
        },
        { status: 403 }
      )
    }

    const parsedBody = await readJsonObject(request)
    if (parsedBody.error) return parsedBody.error
    const data = reportUsageSchema.parse({
      ...parsedBody.data,
      limitSlug,
    })

    const result = await UsageService.track({
      ...data,
      teamId,
      userId: auth.userId,
    })

    return createApiResponse(result, { created: true }, 201)
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'ZodError') {
      return createApiError('Validation error', 400, (error as { issues?: unknown[] }).issues, 'VALIDATION_ERROR')
    }
    console.error('[Billing API] Error tracking usage:', error)
    return createApiError('Failed to track usage', 500, undefined, 'INTERNAL_ERROR')
  }
}, 'write')

export const OPTIONS = corsPreflight
