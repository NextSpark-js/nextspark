/**
 * Team Invitation Service
 *
 * Creates a pending team invitation: the permission, role-hierarchy, duplicate checks, the row and the email.
 * `POST /api/v1/teams/:teamId/members` and the `inviteMember` Server Action both go through it, so they
 * refuse and accept the same requests. The invitee accepts through `/accept-invite/:token`.
 *
 * @module TeamInvitationService
 */

import { queryOneWithRLS, queryWithRLS, mutateWithRLS, getServiceTransactionClient } from '../db'
import { checkRateLimit } from '../api/rate-limit'
import { RATE_LIMITS } from '../api/keys'
import { inviteMemberSchema } from '../teams/schema'
import { canInviteToRole, hierarchyRoleFor } from '../teams/permissions'
import { MembershipService } from './membership.service'
import { EmailFactory } from '../email/factory'
import { sendTeamInvitationEmail } from '../email/send'
import { I18N_CONFIG, APP_NAME, TEAMS_CONFIG } from '../config'
import { canInviteMembers } from '../teams/helpers'
import { lockTeamForSeats, checkSeatCapacity, seatLimitRefusal } from '../teams/seat-capacity'
import { withBasePath } from '../base-path'
import { resolveAppUrl } from '../utils/base-url'
import type { Team, TeamInvitation, TeamRole } from '../teams/types'

const INVITATION_VALID_DAYS = 7

export interface CreateInvitationParams {
  teamId: string
  /** The inviter: id from the session, never from the client */
  actor: { id: string; email: string }
  /** Unvalidated `{ email, role }`: parsed with `inviteMemberSchema` after the permission check (a ZodError is thrown) */
  input: unknown
}

export type CreateInvitationResult =
  /** The invitation's fields; the accept link goes in the email */
  | { success: true; invitation: Omit<TeamInvitation, 'token'> }
  | {
      success: false
      status: number
      code: string
      error: string
      /** Extra fields of the refusal (the REST body adds them next to `error`) */
      details?: Record<string, unknown>
    }

export class TeamInvitationService {
  static async create({ teamId, actor, input }: CreateInvitationParams): Promise<CreateInvitationResult> {
    // 20 invitations per minute and inviter
    const rateLimitConfig = RATE_LIMITS['teams:invite']
    const rateLimit = checkRateLimit(`invite:create:${actor.id}`, rateLimitConfig.requests, rateLimitConfig.windowMs)
    if (!rateLimit.allowed) {
      return {
        success: false,
        status: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        error: 'Rate limit exceeded. Please try again later.',
        details: { retryAfter: Math.ceil((rateLimit.resetTime - Date.now()) / 1000) },
      }
    }

    if (!teamId || teamId.trim() === '') {
      return { success: false, status: 400, code: 'MISSING_TEAM_ID', error: 'Team ID is required' }
    }

    // single-user is a team of one: nobody is invited, whatever the role of the caller
    if (!canInviteMembers(TEAMS_CONFIG?.mode)) {
      return { success: false, status: 403, code: 'INVITATIONS_DISABLED', error: 'Invitations are not available in single-user mode' }
    }

    const membership = await MembershipService.get(actor.id, teamId)
    const actionResult = membership.canPerformAction('team.members.invite')
    // A full team is refused below, by the count under the team's lock, with its own code and text (#744)
    if (actionResult.allowed === false && !(actionResult.reason === 'quota_exceeded' && actionResult.meta?.limitSlug === 'team_members')) {
      return {
        success: false,
        status: 403,
        code: 'FORBIDDEN',
        error: actionResult.message ?? 'Permission denied',
        details: { reason: actionResult.reason, meta: actionResult.meta },
      }
    }
    // The team role, or the owner's for an app role that teams.appRoleBypass lets skip team permissions (#458)
    const actorRole = hierarchyRoleFor(membership.appRole, membership.role) as TeamRole

    const { email, role } = inviteMemberSchema.parse(input)

    // Users can only invite to roles below their own (the role-change rule)
    if (!canInviteToRole(actorRole, role)) {
      return {
        success: false,
        status: 403,
        code: 'ROLE_HIERARCHY_VIOLATION',
        error: `You cannot invite members to a role higher than your own. Your role: ${actorRole}, requested role: ${role}`,
      }
    }

    // One read for the invitee's account, if there is one, and the inviter's: the email is written in the language of the
    // first of them that has a supported one
    const people = await queryWithRLS<{ id: string; email: string; language: string | null }>(
      'SELECT id, lower(email) AS email, language FROM "users" WHERE lower(email) = $1 OR id = $2',
      [email, actor.id],
      actor.id,
      // Service connection, after the permission check: the select policy of users shows a person themselves and their
      // teammates, and the invitee's account (for its language and for the member check) is usually neither. Only the
      // language leaves this read, and the answer to the inviter is the same as before: member or not.
      { service: true }
    )
    const existingUser = people.find(person => person.email === email)
    const emailLocale = [existingUser, people.find(person => person.id === actor.id)]
      .map(person => person?.language)
      .find(language => language && I18N_CONFIG.supportedLocales.includes(language)) ?? I18N_CONFIG.defaultLocale
    if (existingUser) {
      const existingMember = await queryOneWithRLS<{ id: string }>(
        'SELECT id FROM "team_members" WHERE "teamId" = $1 AND "userId" = $2',
        [teamId, existingUser.id],
        actor.id
      )
      if (existingMember) {
        return { success: false, status: 409, code: 'ALREADY_MEMBER', error: 'User is already a member of this team' }
      }
    }

    const existingInvitation = await queryOneWithRLS<TeamInvitation>(
      `SELECT * FROM "team_invitations"
       WHERE "teamId" = $1 AND lower(email) = $2 AND status = 'pending'`,
      [teamId, email],
      actor.id,
      // Service connection, after the permission check: the select policy of team_invitations is for the invitee and
      // the owners and admins, and any role that holds team.members.invite looks for the pending invitation here
      { service: true }
    )
    if (existingInvitation) {
      return {
        success: false,
        status: 409,
        code: 'INVITATION_EXISTS',
        error: 'A pending invitation already exists for this email',
      }
    }

    const team = await queryOneWithRLS<Team>('SELECT * FROM "teams" WHERE id = $1 AND "deletedAt" IS NULL', [teamId], actor.id)
    if (!team) {
      return { success: false, status: 404, code: 'TEAM_NOT_FOUND', error: 'Team not found' }
    }

    const token = globalThis.crypto.randomUUID()
    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + INVITATION_VALID_DAYS)

    // One transaction on the service connection (FOR UPDATE on teams is subject to the update policy, owners only; the
    // permission to invite was checked above). The team lock serializes this count with the accepts and the other
    // invitations of the team, and makes a concurrent TeamService.delete wait for the insert, so it cannot leave a
    // pending invitation behind in a team it just deleted. A pending invitation reserves a seat.
    const tx = await getServiceTransactionClient()
    let invitation: TeamInvitation | undefined
    try {
      if (!(await lockTeamForSeats(tx, teamId))) {
        await tx.rollback()
        return { success: false, status: 404, code: 'TEAM_NOT_FOUND', error: 'Team not found' }
      }
      const capacity = await checkSeatCapacity(tx, teamId, 'invite')
      if (!capacity.allowed) {
        await tx.rollback()
        return { success: false, ...seatLimitRefusal(capacity) }
      }
      invitation = await tx.queryOne<TeamInvitation>(
        `INSERT INTO "team_invitations" ("teamId", email, role, status, token, "invitedBy", "expiresAt")
         VALUES ($1, $2, $3, 'pending', $4, $5, $6)
         RETURNING *`,
        [teamId, email, role, token, actor.id, expiresAt.toISOString()]
      ) ?? undefined
      await tx.commit()
    } catch (error) {
      await tx.rollback()
      // Two invitations to the same address at once: the unique index of pending invitations lets one in
      const { code, constraint } = error as { code?: string; constraint?: string }
      if (code === '23505' && constraint === 'idx_unique_pending_invitation') {
        return { success: false, status: 409, code: 'INVITATION_EXISTS', error: 'A pending invitation already exists for this email' }
      }
      throw error
    }
    if (!invitation) {
      return { success: false, status: 404, code: 'TEAM_NOT_FOUND', error: 'Team not found' }
    }

    const baseUrl = resolveAppUrl().replace(/\/$/, '')
    const acceptUrl = `${baseUrl}${withBasePath(`/accept-invite/${token}`)}`

    try {
      const emailProvider = EmailFactory.getInstance()
      const inviterName = actor.email // Use email as inviter name
      const emailContent = await sendTeamInvitationEmail(
        {
          inviteeEmail: email,
          inviterName,
          teamName: team.name,
          role,
          acceptUrl,
          expiresIn: new Intl.NumberFormat(emailLocale, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(INVITATION_VALID_DAYS),
          appName: process.env.NEXT_PUBLIC_APP_NAME || APP_NAME,
        },
        emailLocale
      )

      const sent = await emailProvider.send({ to: email, subject: emailContent.subject, html: emailContent.html })
      if (!sent.success) throw new Error(sent.error || 'The email provider did not send the invitation')

      // Development only (to accept an invitation without an inbox): the accept URL is a credential
      if (process.env.NODE_ENV === 'development') {
        console.log('\n' + '🎫'.repeat(30))
        console.log('📨 TEAM INVITATION CREATED')
        console.log('🎫'.repeat(30))
        console.log(`📧 To: ${email}`)
        console.log(`👤 Invited by: ${inviterName}`)
        console.log(`🏢 Team: ${team.name}`)
        console.log(`👑 Role: ${role}`)
        console.log(`🔗 Accept URL: ${acceptUrl}`)
        console.log('🎫'.repeat(30) + '\n')
      }
    } catch (emailError) {
      // An invitation nobody received must not look sent: remove it, so the inviter sees the error and can retry
      console.error('Failed to send invitation email:', emailError)
      try {
        const removed = await mutateWithRLS('DELETE FROM "team_invitations" WHERE id = $1', [invitation.id], actor.id, { service: true })
        if (removed.rowCount === 0) console.warn(`Invitation ${invitation.id} was not removed after its email failed (no row deleted); the inviter can cancel it`)
      } catch (deleteError) {
        // The inviter still gets the send failure; the pending row can be cancelled from the members page
        console.error(`Invitation ${invitation.id} could not be removed after its email failed:`, deleteError)
      }
      return {
        success: false,
        status: 503,
        code: 'EMAIL_SEND_FAILED',
        error: 'The invitation email could not be sent. Try again later.',
      }
    }

    const fields: Partial<TeamInvitation> = { ...invitation }
    delete fields.token
    return { success: true, invitation: fields as Omit<TeamInvitation, 'token'> }
  }
}
