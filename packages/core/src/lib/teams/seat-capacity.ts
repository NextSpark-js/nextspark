/**
 * Seat capacity of a team, decided on the server (#744).
 *
 * One transactional helper for the three ways a person gets a seat: inviting (`TeamInvitationService.create`), accepting
 * (`POST /team-invitations/:token/accept`) and `signup-with-invite`. Each calls `lockTeamForSeats` first, so two requests
 * for the same team count and write one after the other, then `checkSeatCapacity`, and writes in the same transaction.
 *
 * - The limit is the smallest finite of the plan's `team_members` limit and `teams.options.maxMembersPerTeam`.
 *   `-1`, `null` and no value mean unlimited; with no finite limit anywhere there is no cap.
 * - A pending invitation that has not expired reserves a seat, so inviting counts members plus reservations.
 * - Accepting uses the reservation the invitation already holds: it counts the members only. When reservations
 *   outnumber the seats (the limit dropped after inviting), the first accepts take the seats and the rest stay pending.
 *
 * @module seat-capacity
 */

import { TEAMS_CONFIG } from '../config'
import { PlanService } from '../services/plan.service'

/** What of a transaction client the helper needs (the one of `getServiceTransactionClient`). */
export interface SeatTransaction {
  queryOne<T = unknown>(sql: string, params?: unknown[]): Promise<T | null>
}

export type SeatAction = 'invite' | 'join'

export interface SeatCapacity {
  allowed: boolean
  /** The effective limit; -1 when there is none */
  limit: number
  members: number
  /** Pending invitations that have not expired */
  reserved: number
}

export const SEAT_LIMIT_REACHED = 'SEAT_LIMIT_REACHED'

/** The limits of the plan and of the config, as the one number that applies: the smallest finite, -1 for none. */
export function effectiveSeatLimit(planLimit: number | null | undefined, configLimit: number | null | undefined): number {
  const finite = [planLimit, configLimit].filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0)
  return finite.length === 0 ? -1 : Math.min(...finite)
}

/** The seat limit of a team on that plan, or of a team without a plan; -1 when there is none. */
export function seatLimitOf(planSlug: string | undefined): number {
  return effectiveSeatLimit(planSlug ? PlanService.getLimits(planSlug)['team_members'] : undefined, TEAMS_CONFIG?.options?.maxMembersPerTeam)
}

/**
 * Locks the team row until the transaction ends. False when the team does not exist or was deleted: the caller answers
 * "team not found".
 */
export async function lockTeamForSeats(tx: SeatTransaction, teamId: string): Promise<boolean> {
  const team = await tx.queryOne('SELECT 1 AS ok FROM "teams" WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE', [teamId])
  return team !== null
}

/** Counts what `action` needs and compares it with the limit. Call it after `lockTeamForSeats`, in the same transaction. */
export async function checkSeatCapacity(tx: SeatTransaction, teamId: string, action: SeatAction): Promise<SeatCapacity> {
  const subscription = await tx.queryOne<{ slug: string }>(
    `SELECT p.slug FROM "subscriptions" s JOIN "plans" p ON p.id = s."planId"
     WHERE s."teamId" = $1 AND s.status IN ('active', 'trialing', 'past_due')
     ORDER BY s."createdAt" DESC LIMIT 1`,
    [teamId]
  )
  const limit = seatLimitOf(subscription?.slug)

  const counts = await tx.queryOne<{ members: string; reserved: string }>(
    `SELECT
       (SELECT COUNT(*) FROM "team_members" WHERE "teamId" = $1) AS members,
       (SELECT COUNT(*) FROM "team_invitations" WHERE "teamId" = $1 AND status = 'pending' AND "expiresAt" > NOW()) AS reserved`,
    [teamId]
  )
  const members = parseInt(counts?.members ?? '0', 10)
  const reserved = parseInt(counts?.reserved ?? '0', 10)
  const taken = action === 'invite' ? members + reserved : members
  return { allowed: limit === -1 || taken < limit, limit, members, reserved }
}

/** The refusal for a full team, in the shape of the REST error and of the service result. */
export function seatLimitRefusal(capacity: SeatCapacity) {
  return {
    status: 403,
    code: SEAT_LIMIT_REACHED,
    error: `This team has reached its limit of ${capacity.limit} members`,
    details: { limit: capacity.limit, members: capacity.members, pendingInvitations: capacity.reserved },
  }
}
