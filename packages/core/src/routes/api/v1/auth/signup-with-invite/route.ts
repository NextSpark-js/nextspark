import { NextRequest, NextResponse } from 'next/server'
import * as z from 'zod'
import { auth } from '@nextsparkjs/core/lib/auth'
import { queryOneWithRLS, mutateWithRLS, getTransactionClient } from '@nextsparkjs/core/lib/db'
import {
  createApiResponse,
  createApiError,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
  readJsonObject,
} from '@nextsparkjs/core/lib/api/helpers'
import { canInviteMembers } from '@nextsparkjs/core/lib/teams/helpers'
import { lockTeamForSeats, checkSeatCapacity, seatLimitRefusal } from '@nextsparkjs/core/lib/teams/seat-capacity'
import type { TeamInvitation, TeamMember } from '@nextsparkjs/core/lib/teams/types'
import { AUTH_CONFIG, I18N_CONFIG, TEAMS_CONFIG } from '@nextsparkjs/core/lib/config'
import { isPasswordLoginEnabled } from '@nextsparkjs/core/lib/auth/auth-methods'
import { withSignupContext } from '@nextsparkjs/core/lib/auth-context'
import { isRegistrationRefusal } from '@nextsparkjs/core/lib/auth/registration-errors'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { withAuthClientIp } from '@nextsparkjs/core/lib/api/client-ip'
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url'

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request)
}

// Types only: a missing field keeps its own MISSING_FIELDS answer below. Nothing is looked up before this passes.
const signupWithInviteSchema = z.object({
  email: z.string().max(254).optional(),
  /** Ignored when password login is off: the account then signs in with an email code. */
  password: z.string().optional(),
  // The upper bounds of PATCH /api/v1/users/:id: the names go into the session cookie
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  inviteToken: z.string().optional(),
})

/**
 * Removes the account this request just created when it could not join the team (the last seat was taken, or the
 * team deleted, after the check before creating it), so the refusal leaves nothing behind: the invitation stays
 * pending and the person signs up again once a seat is free. The guard of the sign-up team failure (#324): a user
 * that already belongs to or owns a team is never removed. A failed removal keeps the account, which can sign in and
 * accept the invitation later.
 */
async function removeUnjoinedAccount(userId: string): Promise<void> {
  try {
    await mutateWithRLS(
      `DELETE FROM "users" WHERE id = $1
         AND NOT EXISTS (SELECT 1 FROM "team_members" WHERE "userId" = $1)
         AND NOT EXISTS (SELECT 1 FROM "teams" WHERE "ownerId" = $1)`,
      [userId],
      undefined,
      { service: true }
    )
  } catch (error) {
    console.error(`[signup-with-invite] Failed to remove account ${userId} after the team refused it:`, error)
  }
}

// POST /api/v1/auth/signup-with-invite - Create account and auto-accept invitation
export const POST = withRateLimitTier(withApiLogging(
  async (req: NextRequest): Promise<NextResponse> => {
    try {
      // With password login off the account is created without a password
      // (OTP-only): the invitee signs in with an email code.
      const passwordLogin = isPasswordLoginEnabled(AUTH_CONFIG)

      const parsedBody = await readJsonObject(req)
      if (parsedBody.error) return addCorsHeaders(parsedBody.error, req)
      const parsedFields = signupWithInviteSchema.safeParse(parsedBody.data)
      if (!parsedFields.success) {
        const response = createApiError('Invalid request body', 400, parsedFields.error.issues, 'VALIDATION_ERROR')
        return addCorsHeaders(response, req)
      }
      const { email, password, firstName, lastName, inviteToken } = parsedFields.data

      // Validate required fields
      if (!email || (passwordLogin && !password) || !inviteToken) {
        const response = createApiError(
          passwordLogin ? 'Email, password, and invitation token are required' : 'Email and invitation token are required',
          400,
          null,
          'MISSING_FIELDS'
        )
        return addCorsHeaders(response, req)
      }

      // Validate email format
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      if (!emailRegex.test(email)) {
        const response = createApiError('Invalid email format', 400, null, 'INVALID_EMAIL')
        return addCorsHeaders(response, req)
      }

      // Validate password length (min 8 characters as per Better Auth config)
      if (passwordLogin && password!.length < 8) {
        const response = createApiError(
          'Password must be at least 8 characters',
          400,
          null,
          'INVALID_PASSWORD'
        )
        return addCorsHeaders(response, req)
      }

      // Step 1: Validate the invitation token via the service pool (RLS bypass).
      // The invitee has no session yet, so the unguessable token IS the
      // credential. Passing a 'system' string as the userId does NOT bypass RLS
      // — it sets a bogus RLS context on the gated pool, so under enforced RLS
      // the row is invisible and the lookup returns null (false "not found").
      const invitation = await queryOneWithRLS<TeamInvitation>(
        'SELECT * FROM "team_invitations" WHERE token = $1',
        [inviteToken],
        undefined,
        { service: true }
      )

      if (!invitation) {
        const response = createApiError('Invitation not found', 404, null, 'INVITATION_NOT_FOUND')
        return addCorsHeaders(response, req)
      }

      // Verify invitation is for the correct email
      if (invitation.email.toLowerCase() !== email.toLowerCase()) {
        const response = createApiError(
          'This invitation was sent to a different email address',
          403,
          null,
          'EMAIL_MISMATCH'
        )
        return addCorsHeaders(response, req)
      }

      // single-user is a team of one: an invitation sent before the mode changed does not add a second member
      if (!canInviteMembers(TEAMS_CONFIG?.mode)) {
        const response = createApiError('Invitations are not available in single-user mode', 403, null, 'INVITATIONS_DISABLED')
        return addCorsHeaders(response, req)
      }

      // Check if invitation is pending
      if (invitation.status !== 'pending') {
        const response = createApiError(
          `Invitation has already been ${invitation.status}`,
          409,
          null,
          'INVITATION_NOT_PENDING'
        )
        return addCorsHeaders(response, req)
      }

      // Check if invitation has expired
      const expiresAt = new Date(invitation.expiresAt)
      if (expiresAt < new Date()) {
        const response = createApiError('Invitation has expired', 410, null, 'INVITATION_EXPIRED')
        return addCorsHeaders(response, req)
      }

      // A full team refuses before the account exists (checked again, under the team lock, when the member row is written)
      const preCheck = await getTransactionClient(undefined, { service: true })
      try {
        if (await lockTeamForSeats(preCheck, invitation.teamId)) {
          const capacity = await checkSeatCapacity(preCheck, invitation.teamId, 'join')
          if (!capacity.allowed) {
            const refusal = seatLimitRefusal(capacity)
            return addCorsHeaders(createApiError(refusal.error, refusal.status, refusal.details, refusal.code), req)
          }
        }
      } finally {
        await preCheck.rollback()
      }

      // Step 2: Create the user. Wrapped in the signup context to skip automatic
      // team creation (the user is added to the invited team instead) and to create
      // the account verified, without a verification email: the invitation proves
      // email ownership. A team that refuses the join in step 3 (full or deleted)
      // removes the account again; any other later failure leaves it able to sign in
      // and accept the invitation, which is still pending.
      let userId: string | undefined
      const signupContext = { skipTeamCreation: true, invitedTeamId: invitation.teamId, emailVerified: true }
      const name = firstName && lastName ? `${firstName} ${lastName}` : firstName || ''
      // An address that already has an account signs in and accepts the invitation from there. Asked before any
      // sign-up: with email verification on, Better Auth answers a sign-up for an existing address with a stand-in user
      // that has no row, and nothing here may touch the existing account.
      const { internalAdapter } = await auth.$context
      if (await internalAdapter.findUserByEmail(email.toLowerCase())) {
        const response = createApiError(
          'An account with this email already exists. Please sign in instead.',
          409,
          null,
          'USER_ALREADY_EXISTS'
        )
        return addCorsHeaders(response, req)
      }
      if (passwordLogin) {
        // Better Auth's sign-up creates the user and its password account
        const signUpRequest = new Request(`${resolveAppUrl()}${withBasePath('/api/auth/sign-up/email')}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email,
            password,
            name,
            firstName,
            lastName,
            language: I18N_CONFIG.defaultLocale,
          }),
        })

        const signUpResponse = await withSignupContext(signupContext, () => auth.handler(withAuthClientIp(signUpRequest, req.headers))) as Response

        if (!signUpResponse.ok) {
          const errorData = await signUpResponse.json() as { message?: string; code?: string }

          // Check if user already exists
          if (errorData.message?.includes('already exists') || errorData.code === 'USER_ALREADY_EXISTS') {
            const response = createApiError(
              'An account with this email already exists. Please sign in instead.',
              409,
              null,
              'USER_ALREADY_EXISTS'
            )
            return addCorsHeaders(response, req)
          }

          const response = createApiError(
            errorData.message || 'Failed to create account',
            signUpResponse.status,
            null,
            isRegistrationRefusal(errorData.code) ? errorData.code : 'SIGNUP_FAILED'
          )
          return addCorsHeaders(response, req)
        }

        // Parse response to get user data
        const signUpData = await signUpResponse.json()
        userId = signUpData.user?.id
      } else {
        // The user row only, as the email-otp plugin creates it on a first code sign-in
        let user: { id: string } | null
        try {
          user = await withSignupContext(signupContext, () => internalAdapter.createUser({
            email: email.toLowerCase(),
            emailVerified: true,
            name,
            firstName,
            lastName,
            language: I18N_CONFIG.defaultLocale,
            // the provisioning source Better Auth 1.7 asks for: the account signs in by email code
          }, { method: 'email-otp' }))
        } catch (error) {
          // The registration hook refuses with a 403 APIError carrying its code (registration.mode rules)
          const message = error instanceof Error ? error.message : ''
          const code = (error as { body?: { code?: string } }).body?.code
          if (isRegistrationRefusal(code)) {
            return addCorsHeaders(createApiError(message, 403, null, code), req)
          }
          // The same email created between the lookup above and this insert
          if ((error as { code?: string }).code === '23505' || /duplicate key/i.test(message)) {
            const response = createApiError(
              'An account with this email already exists. Please sign in instead.',
              409,
              null,
              'USER_ALREADY_EXISTS'
            )
            return addCorsHeaders(response, req)
          }
          throw error
        }
        if (!user) {
          // A registration hook declined to create the account
          return addCorsHeaders(createApiError('Account creation was refused', 403, null, 'SIGNUP_FAILED'), req)
        }
        userId = user.id
      }

      if (!userId) {
        const response = createApiError(
          'Failed to create account - no user ID returned',
          500,
          null,
          'SIGNUP_FAILED'
        )
        return addCorsHeaders(response, req)
      }

      // Step 3 runs via the service pool (RLS bypass). This is a trusted
      // server flow: the invite token was validated above and the account was
      // just created, so there is no invitee session to drive RLS — and a
      // `SET LOCAL app.user_id` context does not reliably propagate to the
      // membership INSERT over a pooled (PgBouncer) connection, which makes the
      // team_members self-join policy intermittently reject it. Writing as the
      // service role sidesteps that; every row carries explicit ids.

      // Step 3: Accept the invitation (add user to team)
      const tx = await getTransactionClient(userId, { service: true })

      try {
        // The team must still be active; the lock makes a concurrent TeamService.delete wait for this join, and puts the
        // seat count after the accepts and invitations before it
        if (!(await lockTeamForSeats(tx, invitation.teamId))) {
          // The team was deleted after the invitation was read: the account above is removed again
          await tx.rollback()
          await removeUnjoinedAccount(userId)
          const response = createApiError('Team not found', 404, null, 'TEAM_NOT_FOUND')
          return addCorsHeaders(response, req)
        }

        // The invitation holds its seat: only the members count. When the last seat was taken after the check above
        // (the limit dropped below the invitations held), the account above is removed and the invitation stays pending
        const capacity = await checkSeatCapacity(tx, invitation.teamId, 'join')
        if (!capacity.allowed) {
          await tx.rollback()
          await removeUnjoinedAccount(userId)
          const refusal = seatLimitRefusal(capacity)
          return addCorsHeaders(createApiError(refusal.error, refusal.status, refusal.details, refusal.code), req)
        }

        // Add user as team member
        const [member] = await tx.query<TeamMember>(
          `INSERT INTO "team_members" ("teamId", "userId", role, "invitedBy", "joinedAt")
           VALUES ($1, $2, $3, $4, NOW())
           RETURNING *`,
          [invitation.teamId, userId, invitation.role, invitation.invitedBy]
        )

        if (!member) {
          throw new Error('Failed to create team member')
        }

        // Update invitation status
        await tx.query(
          `UPDATE "team_invitations"
           SET status = 'accepted', "acceptedAt" = NOW(), "updatedAt" = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [invitation.id]
        )

        await tx.commit()

        // Step 4: Return success with user info and redirect URL
        const response = createApiResponse(
          {
            user: {
              id: userId,
              email,
              firstName,
              lastName,
              emailVerified: true,
            },
            teamId: invitation.teamId,
            redirectTo: '/dashboard/settings/teams',
          },
          { created: true },
          201
        )
        return addCorsHeaders(response, req)
      } catch (error) {
        await tx.rollback()
        throw error
      }
    } catch (error) {
      console.error('Error in signup-with-invite:', error)
      const response = createApiError('Internal server error', 500)
      return addCorsHeaders(response, req)
    }
  }
), 'auth')
