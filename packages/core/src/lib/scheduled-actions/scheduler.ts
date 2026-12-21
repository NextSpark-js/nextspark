/**
 * Scheduled Actions - Scheduler
 * Functions for scheduling one-time and recurring actions
 *
 * Deduplication behavior:
 * - windowSeconds > 0: Updates existing action's payload (override)
 * - windowSeconds = 0: Disables deduplication (track all changes)
 *
 * Uses PostgreSQL advisory locks to prevent race conditions during deduplication.
 * Recurring actions are registered idempotently (see scheduleRecurringAction).
 */

import { mutateWithRLS, getTransactionClient } from '../db'
import { APP_CONFIG_MERGED } from '../config/config-sync'
import { RECURRING_INTERVALS, isRecurringInterval } from './types'
import type { RecurringInterval, ScheduleOptions, ScheduleTransaction } from './types'

/**
 * A caller's transaction on the app role fails the INSERT with a bare RLS error; say what to pass instead.
 */
function explainRlsFailure(error: unknown): unknown {
  // 42501 = insufficient_privilege, which is what RLS raises; the code does not depend on the server's language
  if (error instanceof Error && (error as { code?: string }).code === '42501') {
    error.message += ' (scheduled_actions is service-only: the `tx` option of scheduleAction must be a transaction on the service connection, e.g. getServiceTransactionClient())'
  }
  return error
}

// ===========================================
// DEDUPLICATION WITH ADVISORY LOCKS
// ===========================================

/**
 * Schedule a one-time action with deduplication
 *
 * Uses advisory locks to prevent race conditions when multiple requests
 * try to schedule actions for the same entity simultaneously.
 *
 * @param actionType - Action identifier (e.g., 'webhook:send')
 * @param payload - Data to pass to the action handler
 * @param options - Scheduling options (scheduledAt, teamId, recurringInterval)
 * @returns The action ID (new or existing if deduplicated)
 *
 * @example
 * await scheduleAction('webhook:send', {
 *   eventType: 'created',
 *   entityType: 'task',
 *   entityId: 'task-123',
 *   data: { title: 'New Task' }
 * }, { teamId: 'team-456' })
 */
export async function scheduleAction(
  actionType: string,
  payload: unknown,
  options?: ScheduleOptions
): Promise<string> {
  // scheduledActions.enabled: false switches the system off: nothing is scheduled, and the caller is told why
  if (APP_CONFIG_MERGED.scheduledActions?.enabled === false) {
    throw new Error(`[ScheduledActions] Cannot schedule '${actionType}': scheduledActions.enabled is false in the app config`)
  }

  // An interval the processor cannot compute would be stored and then fail (or, once, run at the wrong time): refuse it here
  const requestedInterval: unknown = options?.recurringInterval
  if (requestedInterval !== undefined && requestedInterval !== null && !isRecurringInterval(requestedInterval)) {
    throw new Error(
      `[ScheduledActions] Cannot schedule '${actionType}': unsupported recurring interval ${JSON.stringify(requestedInterval)}. ` +
      `Supported intervals: ${RECURRING_INTERVALS.join(', ')} (cron expressions are not supported)`
    )
  }

  const dedupeConfig = APP_CONFIG_MERGED.scheduledActions?.deduplication
  const windowSeconds = dedupeConfig?.windowSeconds ?? 5

  // Extract entityId and entityType from payload (for webhook actions)
  const payloadObj = payload as Record<string, unknown> | null
  const entityId = payloadObj?.entityId as string | undefined
  const entityType = payloadObj?.entityType as string | undefined

  // Skip deduplication if:
  // - windowSeconds is 0 or negative (disabled)
  // - No entityId in payload (can't deduplicate)
  // - This is a recurring action (handled by the idempotent registration below, not the entityId window)
  const shouldDeduplicate = windowSeconds > 0 && entityId && !options?.recurringInterval && !options?.retryOf

  // Prepare action data
  const actionId = globalThis.crypto.randomUUID()
  const scheduledAt = options?.scheduledAt || new Date()
  const teamId = options?.teamId || null
  const recurringInterval = options?.recurringInterval || null
  const lockGroup = options?.lockGroup || null
  const maxRetries = options?.maxRetries ?? 3 // Default: 3 retries
  const recurrenceType = options?.recurrenceType || null
  // "retryOf" is only named when set: a database that has not run migration 048 still schedules everything else
  const retryOf = options?.retryOf || null

  // With a caller's transaction the caller owns commit and rollback; without one, the client opened here does.
  const tx = options?.tx
  const openClient = async () => tx ?? (await getTransactionClient(null))
  type OwnedClient = Awaited<ReturnType<typeof getTransactionClient>>
  const finish = async (client: ScheduleTransaction) => {
    if (!tx) await (client as OwnedClient).commit()
  }
  const abort = async (client: ScheduleTransaction, error: unknown): Promise<never> => {
    if (!tx) await (client as OwnedClient).rollback()
    throw tx ? explainRlsFailure(error) : error
  }

  const insertAction = (client: ScheduleTransaction) =>
    client.query(
      `INSERT INTO "scheduled_actions" (
        id,
        "actionType",
        status,
        payload,
        "teamId",
        "scheduledAt",
        "recurringInterval",
        "lockGroup",
        "maxRetries",
        "recurrenceType"${retryOf ? ', "retryOf"' : ''}
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10${retryOf ? ', $11' : ''})`,
      [actionId, actionType, 'pending', payload, teamId, scheduledAt.toISOString(), recurringInterval, lockGroup, maxRetries, recurrenceType, ...(retryOf ? [retryOf] : [])]
    )

  if (recurringInterval) {
    // Registering a recurring action is idempotent against the database: a cold start on a serverless
    // host runs the registration again, and the process-level flag in the initializer does not survive it.
    // Key: actionType + teamId + payload (jsonb equality), against rows still 'pending'.
    // Not 'completed': the processor marks the executed row completed BEFORE it reschedules the next one.
    // Not 'running': nothing moves a row out of 'running' if the function dies mid-handler, and that row would
    // block the registration forever. The reschedule goes through this same guard, so a registration that lands
    // during a run is found by the reschedule, which returns it instead of inserting another.
    // The lock serializes concurrent registrations of the same actionType + teamId (the payload is left
    // out of the lock key because its text form is not stable), so the check and the insert are atomic.
    const client = await openClient()

    try {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`recurring:${actionType}:${teamId ?? ''}`])

      const existing = await client.query<{ id: string }>(
        `SELECT id
         FROM "scheduled_actions"
         WHERE "actionType" = $1
           AND "teamId" IS NOT DISTINCT FROM $2
           AND payload IS NOT DISTINCT FROM $3::jsonb
           AND "recurringInterval" IS NOT NULL
           AND status = 'pending'
         LIMIT 1`,
        [actionType, teamId, payload === undefined ? null : JSON.stringify(payload)]
      )

      if (existing.length > 0) {
        await finish(client)
        console.log(`[ScheduledActions] Recurring action '${actionType}' already registered: ${existing[0].id}`)
        return existing[0].id
      }

      await insertAction(client)
      await finish(client)
      console.log(`[ScheduledActions] Scheduled action '${actionType}' with ID: ${actionId}${lockGroup ? ` (lockGroup: ${lockGroup})` : ''}`)
      return actionId
    } catch (error) {
      await abort(client, error)
    }
  }

  if (shouldDeduplicate) {
    // Use a SINGLE transaction for the entire deduplication + insert/update process
    // This ensures the advisory lock is held throughout the operation
    const dedupKey = `${actionType}:${entityId}:${entityType || ''}`
    const client = await openClient()

    try {
      // Acquire advisory lock (held until COMMIT)
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [dedupKey])

      // Check for existing pending action within time window
      const existing = await client.query<{ id: string }>(
        `SELECT id
         FROM "scheduled_actions"
         WHERE "actionType" = $1
           AND status = 'pending'
           AND payload->>'entityId' = $2
           AND payload->>'entityType' = $3
           AND "createdAt" > NOW() - INTERVAL '1 second' * $4
         LIMIT 1`,
        [actionType, entityId, entityType || '', windowSeconds]
      )

      if (existing.length > 0) {
        // Duplicate found: update existing action's payload
        await client.query(
          `UPDATE "scheduled_actions"
           SET payload = $1, "updatedAt" = NOW()
           WHERE id = $2 AND status = 'pending'`,
          [payload, existing[0].id]
        )

        await finish(client)
        console.log(`[ScheduledActions] Duplicate detected, updated payload: ${existing[0].id}`)
        return existing[0].id
      }

      // No duplicate: create new action (still within locked transaction)
      await client.query(
        `INSERT INTO "scheduled_actions" (
          id,
          "actionType",
          status,
          payload,
          "teamId",
          "scheduledAt",
          "recurringInterval",
          "lockGroup",
          "maxRetries",
          "recurrenceType"
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          actionId,
          actionType,
          'pending',
          payload,
          teamId,
          scheduledAt.toISOString(),
          recurringInterval,
          lockGroup,
          maxRetries,
          recurrenceType
        ]
      )

      await finish(client)
      console.log(`[ScheduledActions] Scheduled action '${actionType}' with ID: ${actionId}${lockGroup ? ` (lockGroup: ${lockGroup})` : ''}`)
      return actionId
    } catch (error) {
      await abort(client, error)
    }
  }

  if (tx) {
    // Deduplication disabled, inside the caller's transaction
    try {
      await insertAction(tx)
    } catch (error) {
      throw explainRlsFailure(error)
    }
    console.log(`[ScheduledActions] Scheduled action '${actionType}' with ID: ${actionId} (in the caller's transaction, visible once it commits)`)
    return actionId
  }

  // Deduplication disabled: create new action directly
  await mutateWithRLS(
    `INSERT INTO "scheduled_actions" (
      id,
      "actionType",
      status,
      payload,
      "teamId",
      "scheduledAt",
      "recurringInterval",
      "lockGroup",
      "maxRetries",
      "recurrenceType"${retryOf ? ', "retryOf"' : ''}
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10${retryOf ? ', $11' : ''})`,
    [
      actionId,
      actionType,
      'pending',
      payload,
      teamId,
      scheduledAt.toISOString(),
      recurringInterval,
      lockGroup,
      maxRetries,
      recurrenceType,
      ...(retryOf ? [retryOf] : [])
    ],
    null // System operation, no RLS context needed
  )

  console.log(`[ScheduledActions] Scheduled action '${actionType}' with ID: ${actionId}${lockGroup ? ` (lockGroup: ${lockGroup})` : ''}`)

  return actionId
}

/**
 * Schedule a recurring action
 * Convenience function that sets recurringInterval
 *
 * Idempotent: if a 'pending' recurring row with the same actionType, teamId and payload
 * already exists, no row is inserted and that row's ID is returned. Safe to call on every cold start.
 *
 * @param actionType - Action identifier
 * @param payload - Data to pass to the action handler
 * @param interval - Recurrence interval: 'every-30-minutes', 'hourly', 'daily' or 'weekly'. Anything else (including cron expressions) throws
 * @param options - Additional options (teamId, scheduledAt for first run)
 * @returns The created action ID (or the existing one)
 *
 * @example
 * await scheduleRecurringAction('billing:check-renewals', {}, 'daily', {
 *   scheduledAt: new Date('2024-01-01T00:00:00Z')
 * })
 */
export async function scheduleRecurringAction(
  actionType: string,
  payload: unknown,
  interval: RecurringInterval,
  options?: Omit<ScheduleOptions, 'recurringInterval'>
): Promise<string> {
  return scheduleAction(actionType, payload, {
    ...options,
    recurringInterval: interval
  })
}

/**
 * Cancel a scheduled action
 * Marks the action as 'failed' with a cancellation message
 *
 * @param actionId - The action ID to cancel
 * @returns True if action was cancelled successfully
 */
export async function cancelScheduledAction(actionId: string): Promise<boolean> {
  const result = await mutateWithRLS(
    `UPDATE "scheduled_actions"
     SET status = 'failed',
         "errorMessage" = 'Action cancelled by system',
         "updatedAt" = NOW()
     WHERE id = $1 AND status = 'pending'`,
    [actionId],
    null
  )

  const cancelled = result.rowCount > 0

  if (cancelled) {
    console.log(`[ScheduledActions] Cancelled action: ${actionId}`)
  } else {
    console.warn(`[ScheduledActions] Could not cancel action ${actionId} (not found or not pending)`)
  }

  return cancelled
}
