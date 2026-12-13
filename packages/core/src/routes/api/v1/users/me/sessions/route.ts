/**
 * GET /api/v1/users/me/sessions - the signed-in sessions of the caller (#711)
 * DELETE /api/v1/users/me/sessions - sign out every other session of the caller
 *
 * Session cookie only: an API key is refused. A session's `token` is the cookie's value, so it is never in a response:
 * the list carries each session's `id`, a device label, the address and the sign-in time, and `current` for the
 * session of this request.
 */
import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@nextsparkjs/core/lib/auth'
import { createApiResponse, createApiError, withApiLogging, handleCorsPreflightRequest, addCorsHeaders } from '@nextsparkjs/core/lib/api/helpers'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { cookieCacheMinutes, listUserSessions } from '@nextsparkjs/core/lib/auth/user-sessions'

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request)
}

export const GET = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
  try {
    const authResult = await authenticateRequest(req)
    if (!authResult.success) return createAuthFailureResponse(authResult)
    if (authResult.type !== 'session' || authResult.actingAs) {
      return addCorsHeaders(createApiError('This endpoint needs a signed-in session', 403, null, 'SESSION_REQUIRED'), req)
    }

    const sessions = await listUserSessions(authResult.user!.id, authResult.sessionId)
    return addCorsHeaders(createApiResponse({ sessions, cookieCacheMinutes: cookieCacheMinutes() }), req)
  } catch (error) {
    console.error('[sessions] list failed:', error)
    return addCorsHeaders(createApiError('Failed to list sessions', 500, null, 'SESSIONS_LIST_FAILED'), req)
  }
}), 'read')

export const DELETE = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
  try {
    const authResult = await authenticateRequest(req)
    if (!authResult.success) return createAuthFailureResponse(authResult)
    if (authResult.type !== 'session' || authResult.actingAs) {
      return addCorsHeaders(createApiError('This endpoint needs a signed-in session', 403, null, 'SESSION_REQUIRED'), req)
    }

    const others = (await listUserSessions(authResult.user!.id, authResult.sessionId)).filter(session => !session.current).length
    // Better Auth deletes every other session of the user of the request's cookie
    await auth.api.revokeOtherSessions({ headers: req.headers })
    return addCorsHeaders(createApiResponse({ revoked: others, cookieCacheMinutes: cookieCacheMinutes() }), req)
  } catch (error) {
    console.error('[sessions] revoke others failed:', error)
    return addCorsHeaders(createApiError('Failed to sign out the other sessions', 500, null, 'SESSIONS_REVOKE_FAILED'), req)
  }
}), 'write')
