/**
 * The page of scheduled actions the devtools list shows, with what the list needs beside each row: the team's name and
 * the retry links. Kept out of the route so a test can run it against a real PostgreSQL.
 *
 * `retryOf` is a column (migration 048), and "retriedBy" is the action whose `retryOf` is this one's id: a join over a
 * unique index, so the page costs its own rows and not a lookup per row of the table.
 */
import { queryWithRLS } from '../db'
import type { ScheduledActionRow } from '../../components/devtools/scheduled-actions/types'
import type { ScheduledActionStatus } from './types'

export interface ListScheduledActionsInput {
  status?: ScheduledActionStatus | null
  actionType?: string | null
  limit: number
  offset: number
}

export async function listScheduledActions({ status, actionType, limit, offset }: ListScheduledActionsInput): Promise<{
  actions: ScheduledActionRow[]
  total: number
}> {
  const conditions: string[] = []
  const params: unknown[] = []
  if (status) {
    params.push(status)
    // As text: the column is an enum, and an unknown status in the URL would be a database error, not an empty list
    conditions.push(`sa.status::text = $${params.length}`)
  }
  if (actionType) {
    params.push(actionType)
    conditions.push(`sa."actionType" = $${params.length}`)
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const count = await queryWithRLS<{ count: string }>(`SELECT COUNT(*) AS count FROM "scheduled_actions" sa ${where}`, params, null)

  const actions = await queryWithRLS<ScheduledActionRow>(
    `SELECT
       sa.id,
       sa."actionType",
       sa.status,
       sa.payload,
       sa."teamId",
       t.name AS "teamName",
       sa."scheduledAt",
       sa."startedAt",
       sa."completedAt",
       sa."errorMessage",
       sa.attempts,
       sa."maxRetries",
       sa."recurringInterval",
       sa."createdAt",
       sa."updatedAt",
       sa."retryOf",
       r.id AS "retriedBy"
     FROM "scheduled_actions" sa
     LEFT JOIN "teams" t ON t.id = sa."teamId"
     LEFT JOIN "scheduled_actions" r ON r."retryOf" = sa.id
     ${where}
     ORDER BY sa."createdAt" DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
    null
  )

  return { actions, total: parseInt(count[0]?.count || '0', 10) }
}

/**
 * A pending action of the same type, payload and team as `action`: the same job queued again (a re-enqueued webhook, the
 * next run of a recurring job). Retrying a failed action next to one would run the job twice in parallel. The team is part
 * of the key, so another team's pending action with the same payload is not a twin. JSONB containment both ways is an
 * equality that ignores key order.
 */
export async function findPendingTwin(action: { actionType: string; payload: unknown; teamId: string | null }): Promise<{ id: string }[]> {
  return queryWithRLS<{ id: string }>(
    `SELECT id
     FROM "scheduled_actions"
     WHERE "actionType" = $1
       AND "teamId" IS NOT DISTINCT FROM $3
       AND payload @> $2::jsonb
       AND $2::jsonb @> payload
       AND status = 'pending'
     LIMIT 1`,
    [action.actionType, JSON.stringify(action.payload), action.teamId],
    null
  )
}
