import { NextRequest, NextResponse } from 'next/server'
import { createApiError, readJsonObject } from '@nextsparkjs/core/lib/api/error-response'
import { getAuthorizationSession } from '@nextsparkjs/core/lib/auth/authorization-session'
import { queryOneWithRLS, mutateWithRLS, queryOne } from '@nextsparkjs/core/lib/db'
import { profileSchema } from '@nextsparkjs/core/lib/validation'
import { updateProfileSchema } from '@nextsparkjs/core/lib/users/schema'

// The form's rules, with the upper bounds of PATCH /api/v1/users/:id: the names go into the session cookie. Kept here,
// on the server, so the client schema the auth pages share stays the same size.
const profileUpdateSchema = profileSchema.extend({
  firstName: profileSchema.shape.firstName.max(updateProfileSchema.shape.firstName.unwrap().maxLength ?? 100),
  lastName: profileSchema.shape.lastName.max(updateProfileSchema.shape.lastName.unwrap().maxLength ?? 100),
})
import { MetaService, MetaValueTooLargeError } from '@nextsparkjs/core/lib/services/meta.service'
import { accountThemeCookie, toAccountTheme } from '@nextsparkjs/core/lib/theme/account-theme-cookie'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { corsPreflight } from '@nextsparkjs/core/lib/api/cors-response'
import { AUTH_CONFIG } from '@nextsparkjs/core/lib/config'
import { isPasswordLoginEnabled } from '@nextsparkjs/core/lib/auth/auth-methods'

export const GET = withRateLimitTier(async (request: NextRequest) => {
  const url = new URL(request.url)
  const includeMeta = url.searchParams.get('includeMeta') === 'true'
  try {
    const sessionHeaders = request.headers
    const session = await getAuthorizationSession(sessionHeaders)
    
    if (!session?.user) {
      return createApiError('Unauthorized', 401, undefined, 'AUTHENTICATION_REQUIRED')
    }
    
    // Get user profile data including the new fields
    const user = await queryOneWithRLS(
      'SELECT id, email, "firstName", "lastName", country, timezone, language, image, "emailVerified", "createdAt", "updatedAt" FROM "users" WHERE id = $1',
      [session.user.id],
      session.user.id
    )
    
    if (!user) {
      return createApiError('User not found', 404, undefined, 'NOT_FOUND')
    }
    
    // Get auth method (check if user has password or uses OAuth) - using direct query for auth table
    const account = await queryOne<{ providerId: string }>(
      'SELECT "providerId" FROM "account" WHERE "userId" = $1',
      [session.user.id]
    )
    
    const authMethod = account 
      ? account.providerId === 'credential' ? 'Email' : 'Google'
      : 'Email'
    
    // A sign-in by password needs a credential account with a password: a user who signed up with an email code or
    // Google has none, and can set a first one (#644) when the app serves password sign-in
    const credential = await queryOne<{ hasPassword: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' AND password IS NOT NULL) AS "hasPassword"`,
      [session.user.id]
    )
    const hasPassword = credential?.hasPassword === true

    let result: Record<string, unknown> = { 
      ...user,
      authMethod,
      hasPassword,
      canSetPassword: !hasPassword && isPasswordLoginEnabled(AUTH_CONFIG)
    }

    // Include metadata if requested
    if (includeMeta) {
      const metadata = await MetaService.getEntityMetas('user', session.user.id, session.user.id, true)
      result = { ...result, meta: metadata }
    }
    
    return NextResponse.json(result)
  } catch (error) {
    console.error('Error fetching user profile:', error)
    return createApiError('Internal server error', 500, undefined, 'INTERNAL_ERROR')
  }
}, 'read');

/**
 * A saved theme also goes to the readable cookie the areas with a session apply before their first paint (#495;
 * lib/theme/account-theme-cookie), so this browser's next page load starts in it.
 */
function withAccountThemeCookie(meta: unknown, response: NextResponse): NextResponse {
  const theme = toAccountTheme((meta as { uiPreferences?: { theme?: unknown } } | undefined)?.uiPreferences?.theme)
  if (theme) {
    // Secure as the session cookie and the other app cookies are (lib/auth.ts secure: isProd)
    const { name, value, options } = accountThemeCookie(theme, process.env.NODE_ENV === 'production')
    response.cookies.set(name, value, options)
  }
  return response
}

export const PATCH = withRateLimitTier(async (request: NextRequest) => {
  try {
    const sessionHeaders = request.headers
    const session = await getAuthorizationSession(sessionHeaders)
    
    if (!session?.user) {
      return createApiError('Unauthorized', 401, undefined, 'AUTHENTICATION_REQUIRED')
    }
    
    const parsedBody = await readJsonObject(request)
    if (parsedBody.error) return parsedBody.error
    const body = parsedBody.data
    const { meta, ...profileData } = body
    
    // Handle metadata-only updates (nested format)
    if (meta && Object.keys(profileData).length === 0) {
      // Each group (uiPreferences, ...) is merged into the stored one: the
      // theme toggle sends only `theme`, the sidebar only `sidebarCollapsed`.
      await MetaService.mergeEntityMetaGroups('user', session.user.id, meta as Record<string, unknown>, session.user.id)

      return withAccountThemeCookie(meta, NextResponse.json({
        message: 'Settings updated successfully',
        success: true
      }))
    }
    
    // Handle profile data updates
    if (Object.keys(profileData).length > 0) {
      // Validate the request body
      const validationResult = profileUpdateSchema.safeParse(profileData)
      if (!validationResult.success) {
        return createApiError('Invalid data', 400, validationResult.error.issues, 'VALIDATION_ERROR')
      }
      
      const { firstName, lastName, country, timezone, language } = validationResult.data
      
      // Update user profile
      const result = await mutateWithRLS(
        `UPDATE "users"
         SET "firstName" = $1, "lastName" = $2, country = $3, timezone = $4, language = $5, "updatedAt" = CURRENT_TIMESTAMP
         WHERE id = $6
         RETURNING id, email, "firstName", "lastName", country, timezone, language, image, "emailVerified", "createdAt", "updatedAt"`,
        [firstName, lastName, country || null, timezone || null, language, session.user.id],
        session.user.id
      )
      
      const updatedUser = result.rows[0]
      
      if (!updatedUser) {
        return createApiError('User not found', 404, undefined, 'NOT_FOUND')
      }
    }

    // Handle metadata updates if provided (nested format), merged like above
    if (meta) {
      await MetaService.mergeEntityMetaGroups('user', session.user.id, meta as Record<string, unknown>, session.user.id)
    }

    return withAccountThemeCookie(meta, NextResponse.json({
      message: 'Profile updated successfully',
      success: true
    }))
  } catch (error) {
    if (error instanceof MetaValueTooLargeError) {
      return createApiError(error.message, 413, undefined, 'PAYLOAD_TOO_LARGE')
    }
    console.error('Error updating user profile:', error)
    return createApiError('Internal server error', 500, undefined, 'INTERNAL_ERROR')
  }
}, 'write');

export const OPTIONS = corsPreflight
