/**
 * DELETE /api/v1/users/me/sessions/:id - sign out one other session of the caller (#711)
 *
 * `:id` is `session.id`, never the token. A session that is not the caller's answers 404 as one that does not exist.
 * The session of this request is refused (400): signing out of it is the sign-out button.
 */
import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@nextsparkjs/core/lib/auth'
import { createApiResponse, createApiError, withApiLogging, handleCorsPreflightRequest, addCorsHeaders } from '@nextsparkjs/core/lib/api/helpers'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { cookieCacheMinutes, findUserSessionToken } from '@nextsparkjs/core/lib/auth/user-sessions'

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request)
}

export const DELETE = withRateLimitTier(withApiLogging(async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> => {
  try {
    const authResult = await authenticateRequest(req)
    if (!authResult.success) return createAuthFailureResponse(authResult)
    if (authResult.type !== 'session' || authResult.actingAs) {
      return addCorsHeaders(createApiError('This endpoint needs a signed-in session', 403, null, 'SESSION_REQUIRED'), req)
    }

    const { id } = await params
    if (id === authResult.sessionId) {
      return addCorsHeaders(createApiError('This is the session you are using; sign out instead', 400, null, 'CURRENT_SESSION'), req)
    }

    // The token is looked up by id AND user: another user's session id finds nothing
    const token = await findUserSessionToken(authResult.user!.id, id)
    if (!token) return addCorsHeaders(createApiError('Session not found', 404, null, 'SESSION_NOT_FOUND'), req)

    const result = await auth.api.revokeSession({ headers: req.headers, body: { token } })
    // Better Auth answers `{ status: false }` when the session is still there
    if (!result?.status) throw new Error('Better Auth did not revoke the session')
    return addCorsHeaders(createApiResponse({ revoked: true, id, cookieCacheMinutes: cookieCacheMinutes() }), req)
  } catch (error) {
    console.error('[sessions] revoke failed:', error)
    return addCorsHeaders(createApiError('Failed to sign out the session', 500, null, 'SESSION_REVOKE_FAILED'), req)
  }
}), 'write')
