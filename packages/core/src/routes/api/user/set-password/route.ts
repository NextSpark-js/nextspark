import { NextRequest, NextResponse } from 'next/server'
import { createApiError, readJsonObject } from '@nextsparkjs/core/lib/api/error-response'
import { auth } from '@nextsparkjs/core/lib/auth'
import { getAuthorizationSession } from '@nextsparkjs/core/lib/auth/authorization-session'
import { isPasswordLoginEnabled } from '@nextsparkjs/core/lib/auth/auth-methods'
import { AUTH_CONFIG } from '@nextsparkjs/core/lib/config'
import * as z from 'zod'
import { changePasswordSchema } from '@nextsparkjs/core/lib/validation'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { corsPreflight } from '@nextsparkjs/core/lib/api/cors-response'

/** The first password: the rules of the new password of a change (kept here, off the client's lib/validation). */
const setPasswordSchema = z.object({ newPassword: changePasswordSchema.shape.newPassword })

/**
 * Sets the first password of the signed-in user whose account has none (a sign-up by email code or by Google). Better
 * Auth's `setPassword` is server-only; it links a credential account, and refuses an account that has a password
 * (that user changes it with the current one). Answers `code` for the page to say it in the language of the interface.
 */
export const POST = withRateLimitTier(async (request: NextRequest) => {
  try {
    const session = await getAuthorizationSession(request.headers)
    if (!session?.user) {
      return createApiError('Unauthorized', 401, undefined, 'AUTHENTICATION_REQUIRED')
    }
    // An app on the passwordless preset serves no password sign-in: a password set here could not be used
    if (!isPasswordLoginEnabled(AUTH_CONFIG)) {
      return createApiError('Password sign-in is not enabled', 403, undefined, 'PASSWORD_LOGIN_DISABLED')
    }

    const body = await readJsonObject(request)
    if (body.error) return body.error
    const parsed = setPasswordSchema.safeParse(body.data)
    if (!parsed.success) {
      return createApiError('Validation error', 400, parsed.error.issues, 'VALIDATION_ERROR')
    }

    try {
      await auth.api.setPassword({ body: { newPassword: parsed.data.newPassword }, headers: request.headers })
    } catch (error) {
      const code = (error as { body?: { code?: string } })?.body?.code
      if (code === 'PASSWORD_ALREADY_SET') {
        return createApiError('This account already has a password', 409, undefined, 'PASSWORD_ALREADY_SET')
      }
      throw error
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error setting the first password:', error)
    return createApiError('Internal server error', 500, undefined, 'INTERNAL_ERROR')
  }
}, 'strict')

export const OPTIONS = corsPreflight
