/**
 * Scheduled Actions - Processor
 * Processes pending actions with parallel execution and lock-group based locking
 *
 * Features:
 * - Controlled parallelism with configurable concurrency limit
 * - Lock-group based locking to prevent race conditions on same resource
 * - One atomic claim (UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING *) so overlapping runs never
 *   execute the same row, nor two rows of one lockGroup, at once
 * - A lease persisted at claim time, and a reaper that recovers running rows whose lease has passed
 * - Timeout protection per action
 */

import { mutateWithRLS, queryWithRLS, withServiceTransaction } from '../db'
import { APP_CONFIG_MERGED } from '../config'
import { getActionHandler, getAllRegisteredActions } from './registry'
import { registerCoreHandlers } from './handlers'
import { scheduleAction } from './scheduler'
import { RECURRING_INTERVALS, isRecurringInterval } from './types'
import type { ScheduledAction, ProcessResult, RecurringInterval } from './types'

// Fallback defaults if config is not available
const DEFAULT_BATCH_SIZE = 10
const DEFAULT_TIMEOUT = 30000 // 30 seconds
const DEFAULT_CONCURRENCY_LIMIT = 1 // Sequential by default for backward compatibility

/** Added to the timeout when a row is claimed: how long past its timeout a running row is given before it is presumed dead. */
export const LEASE_MARGIN_MS = 30000

/**
 * Process pending actions with parallel execution
 * Claims actions atomically (FOR UPDATE SKIP LOCKED inside one UPDATE) for safe concurrent processing
 *
 * Lock Group Behavior:
 * - Actions with same lockGroup are processed sequentially
 * - Actions with NULL lockGroup can run in parallel with any other action
 * - Holds across overlapping runs: a lockGroup with a running row is not claimed by any run
 *
 * @param batchSize - Maximum number of actions to process (uses config default if not provided)
 * @returns Result with counts and errors
 *
 * @example
 * const result = await processPendingActions()
 * console.log(`Processed ${result.processed}, succeeded ${result.succeeded}, failed ${result.failed}`)
 */
export async function processPendingActions(
  batchSize?: number
): Promise<ProcessResult> {
  // scheduledActions.enabled: false: nothing is processed and the database is not touched
  if (APP_CONFIG_MERGED.scheduledActions?.enabled === false) {
    console.log('[ScheduledActions] Disabled (scheduledActions.enabled is false), nothing processed')
    return { processed: 0, succeeded: 0, failed: 0, errors: [] }
  }

  const effectiveBatchSize = batchSize ?? APP_CONFIG_MERGED.scheduledActions?.batchSize ?? DEFAULT_BATCH_SIZE
  const concurrencyLimit = APP_CONFIG_MERGED.scheduledActions?.concurrencyLimit ?? DEFAULT_CONCURRENCY_LIMIT

  const result: ProcessResult = {
    processed: 0,
    succeeded: 0,
    failed: 0,
    errors: []
  }

  try {
    // Recover the rows an earlier run left in `running` (its process died mid-handler) before claiming new ones
    await reapExpiredActions()

    // Claim the pending actions in one statement (the rows are `running` and ours when it returns), so
    // 1. overlapping runs never get the same action
    // 2. actions with the same lockGroup are processed one at a time, across runs too
    const actions = await claimPendingActions(effectiveBatchSize)

    if (actions.length === 0) {
      console.log('[ScheduledActions] No pending actions to process')
      return result
    }

    console.log(`[ScheduledActions] Found ${actions.length} pending action(s) to process (concurrency: ${concurrencyLimit})`)

    // Process actions with controlled parallelism
    if (concurrencyLimit === 1) {
      // Sequential processing (backward compatible)
      for (const action of actions) {
        try {
          // false: the row was no longer ours (another run recovered it), so this run did not process it
          if (!(await executeAction(action))) continue
          result.processed++
          result.succeeded++
        } catch (error) {
          result.processed++
          result.failed++
          result.errors.push({
            actionId: action.id,
            error: error instanceof Error ? error.message : 'Unknown error'
          })
        }
      }
    } else {
      // Parallel processing with concurrency limit
      const results = await processWithConcurrencyLimit(actions, concurrencyLimit)

      for (const r of results) {
        if (r.status === 'skipped') continue
        result.processed++
        if (r.status === 'fulfilled') {
          result.succeeded++
        } else {
          result.failed++
          result.errors.push({
            actionId: r.actionId,
            error: r.reason instanceof Error ? r.reason.message : 'Unknown error'
          })
        }
      }
    }

    console.log(`[ScheduledActions] Processing complete: ${result.succeeded} succeeded, ${result.failed} failed`)
  } catch (error) {
    console.error('[ScheduledActions] Error fetching pending actions:', error)
    throw error
  }

  return result
}

/**
 * Claim pending actions: select, lock and mark them `running` in ONE statement.
 *
 * The selection takes `FOR UPDATE SKIP LOCKED` on the rows it picks, and the UPDATE that marks them runs in the same
 * statement, so no other run can pick a row between the two (the old code read the rows in one transaction and marked
 * them in another). `AND status = 'pending'` makes the UPDATE re-check each row after any lock wait.
 *
 * lockGroup: of a group's due rows only the oldest is selected, and a group that has a `running` row is not selected at
 * all, so a group never has two rows running, across runs too. A row with no lockGroup is always eligible.
 * (The selection cannot use a window function: `FOR UPDATE` is not allowed with one.)
 *
 * The lease ("leaseExpiresAt") is fixed here, from the timeout in force now: the handler's own timeout, else the
 * configured default, plus LEASE_MARGIN_MS. The reaper only ever reads it back; it is never recomputed.
 */
async function claimPendingActions(batchSize: number): Promise<ScheduledAction[]> {
  // Core handlers live in this process's registry only once registered; the lease needs their timeouts
  registerCoreHandlers()
  const defaultTimeout = getConfigDefaultTimeout()
  const timeouts: Record<string, number> = {}
  for (const name of getAllRegisteredActions()) {
    const timeout = getActionHandler(name)?.timeout
    if (timeout !== undefined) timeouts[name] = timeout
  }

  const { rows } = await mutateWithRLS<ScheduledAction>(
    `UPDATE "scheduled_actions" AS sa
     SET status = 'running',
         "startedAt" = NOW(),
         attempts = sa.attempts + 1,
         "leaseExpiresAt" = NOW() + (COALESCE(($2::jsonb ->> sa."actionType")::numeric, $3::numeric) + $4::numeric) * INTERVAL '1 millisecond',
         "updatedAt" = NOW()
     WHERE sa.id IN (
       SELECT c.id
       FROM "scheduled_actions" c
       WHERE c.status = 'pending'
         AND c."scheduledAt" <= NOW()
         AND (
           c."lockGroup" IS NULL
           OR (
             NOT EXISTS (
               SELECT 1 FROM "scheduled_actions" r
               WHERE r."lockGroup" = c."lockGroup" AND r.status = 'running'
             )
             AND NOT EXISTS (
               SELECT 1 FROM "scheduled_actions" o
               WHERE o."lockGroup" = c."lockGroup"
                 AND o.status = 'pending'
                 AND o."scheduledAt" <= NOW()
                 AND (o."scheduledAt", o.id) < (c."scheduledAt", c.id)
             )
           )
         )
       ORDER BY c."scheduledAt" ASC, c.id ASC
       LIMIT $1
       FOR UPDATE OF c SKIP LOCKED
     )
     AND sa.status = 'pending'
     RETURNING sa.*`,
    [batchSize, JSON.stringify(timeouts), defaultTimeout, LEASE_MARGIN_MS],
    null // System operation
  )

  // RETURNING gives no order
  return rows.sort((a, b) =>
    new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime() || (a.id < b.id ? -1 : 1))
}

/**
 * Claim one pending action by id, for a manual run (the DevTools Run button): the same atomic UPDATE as the batch claim
 * (status pending -> running, attempts + 1, lease set, RETURNING *), so a manual run and a cron run on the same row
 * cannot both get it, and the row is refused while another row of its lockGroup is `running`.
 * A manual run is immediate, so unlike the batch claim it does not wait for "scheduledAt". It follows the batch claim's
 * lockGroup rule, so a cron run and a manual run on different rows of one group cannot both start: a row is refused
 * while a row of its group is `running` or while an OLDER DUE pending row of the group exists (older: "scheduledAt", then
 * id; due: "scheduledAt" <= NOW(), the rows the batch claim considers). The oldest due row of the group is the one that
 * can be run, and the row lock on it serializes the manual run with cron. A not-yet-due row that is older does not block.
 * Manual runs on a row of a group take a per-group advisory lock first (in a transaction), so two of them at the same
 * moment on different rows of the group are serialized and the second is refused.
 *
 * @returns the claimed row (now `running`, to hand to executeAction), or null when it is not pending, another run holds
 * it, or its lockGroup has a running row
 */
export async function claimActionById(actionId: string): Promise<ScheduledAction | null> {
  registerCoreHandlers()
  const timeouts: Record<string, number> = {}
  for (const name of getAllRegisteredActions()) {
    const timeout = getActionHandler(name)?.timeout
    if (timeout !== undefined) timeouts[name] = timeout
  }

  const claim = () => mutateWithRLS<ScheduledAction>(
    `UPDATE "scheduled_actions" AS sa
     SET status = 'running',
         "startedAt" = NOW(),
         attempts = sa.attempts + 1,
         "leaseExpiresAt" = NOW() + (COALESCE(($2::jsonb ->> sa."actionType")::numeric, $3::numeric) + $4::numeric) * INTERVAL '1 millisecond',
         "updatedAt" = NOW()
     WHERE sa.id IN (
       SELECT c.id
       FROM "scheduled_actions" c
       WHERE c.id = $1
         AND c.status = 'pending'
         AND (
           c."lockGroup" IS NULL
           OR (
             NOT EXISTS (
               SELECT 1 FROM "scheduled_actions" r
               WHERE r."lockGroup" = c."lockGroup" AND r.status = 'running'
             )
             AND NOT EXISTS (
               SELECT 1 FROM "scheduled_actions" o
               WHERE o."lockGroup" = c."lockGroup"
                 AND o.status = 'pending'
                 AND o."scheduledAt" <= NOW()
                 AND (o."scheduledAt", o.id) < (c."scheduledAt", c.id)
             )
           )
         )
       FOR UPDATE OF c SKIP LOCKED
     )
     AND sa.status = 'pending'
     RETURNING sa.*`,
    [actionId, JSON.stringify(timeouts), getConfigDefaultTimeout(), LEASE_MARGIN_MS],
    null // System operation
  )

  // Two manual runs on different rows of one group: each UPDATE would see no running row and no older due row for the
  // other, so both could start. Within a transaction that first takes a per-group advisory lock they are serialized:
  // the second one waits, then sees the first as `running` and is refused. A row with no lockGroup needs no lock.
  const group = (await queryWithRLS<{ lockGroup: string | null }>(
    `SELECT "lockGroup" FROM "scheduled_actions" WHERE id = $1`, [actionId], null))[0]?.lockGroup
  if (!group) return (await claim()).rows[0] ?? null
  return withServiceTransaction(async () => {
    await queryWithRLS(`/* scheduled_actions lockGroup claim */ SELECT pg_advisory_xact_lock(hashtext($1))`, [`scheduled_actions:lockGroup:${group}`], null)
    return (await claim()).rows[0] ?? null
  })
}

/**
 * Recover the actions left in `running` by a process that died (a serverless timeout, a deploy, a crash).
 *
 * A running row is expired once its persisted "leaseExpiresAt" has passed; a legacy running row with no lease (claimed
 * before migration 053) is expired at "startedAt" + the configured default timeout + LEASE_MARGIN_MS. The lease is
 * never recomputed from the handler registry, so a rolling deploy that changes or removes a handler's timeout cannot
 * expire a row an older instance is still running.
 *
 * An expired row with attempts left (attempts < maxRetries, the same rule as a handler failure) goes back to `pending`,
 * due now; one without is marked `failed`. The UPDATE re-checks `status = 'running'` after any lock wait, so two runs
 * recovering at once recover a row once.
 *
 * @returns the number of rows recovered
 */
export async function reapExpiredActions(): Promise<number> {
  const result = await mutateWithRLS(
    `UPDATE "scheduled_actions"
     SET status = CASE WHEN attempts < "maxRetries" THEN 'pending' ELSE 'failed' END::scheduled_action_status,
         "scheduledAt" = CASE WHEN attempts < "maxRetries" THEN NOW() ELSE "scheduledAt" END,
         "completedAt" = CASE WHEN attempts < "maxRetries" THEN NULL ELSE NOW() END,
         "startedAt" = CASE WHEN attempts < "maxRetries" THEN NULL ELSE "startedAt" END,
         "leaseExpiresAt" = NULL,
         "errorMessage" = 'Lease expired while running (attempt ' || attempts || ' of ' || "maxRetries" || '): the process running it stopped before it finished',
         "updatedAt" = NOW()
     WHERE status = 'running'
       AND COALESCE(
             "leaseExpiresAt",
             COALESCE("startedAt", "updatedAt") + ($1::numeric + $2::numeric) * INTERVAL '1 millisecond'
           ) < NOW()`,
    [getConfigDefaultTimeout(), LEASE_MARGIN_MS],
    null // System operation
  )

  if (result.rowCount > 0) {
    console.warn(`[ScheduledActions] Recovered ${result.rowCount} action(s) left running past their lease`)
  }
  return result.rowCount
}

function getConfigDefaultTimeout(): number {
  return APP_CONFIG_MERGED.scheduledActions?.defaultTimeout ?? DEFAULT_TIMEOUT
}

/**
 * Result type for parallel processing
 */
interface ParallelResult {
  actionId: string
  status: 'fulfilled' | 'rejected' | 'skipped'
  reason?: Error
}

/**
 * Process actions with controlled concurrency
 * Limits the number of concurrent action executions
 */
async function processWithConcurrencyLimit(
  actions: ScheduledAction[],
  limit: number
): Promise<ParallelResult[]> {
  const results: ParallelResult[] = []
  const executing = new Set<Promise<void>>()

  for (const action of actions) {
    // Create a promise for this action
    const promise = executeAction(action)
      .then((ran) => {
        results.push({ actionId: action.id, status: ran ? 'fulfilled' : 'skipped' })
      })
      .catch((error) => {
        results.push({ actionId: action.id, status: 'rejected', reason: error })
      })
      .finally(() => {
        executing.delete(promise)
      })

    executing.add(promise)

    // If we've reached the concurrency limit, wait for one to complete
    if (executing.size >= limit) {
      await Promise.race(executing)
    }
  }

  // Wait for all remaining promises to complete
  await Promise.all(executing)

  return results
}

/**
 * Execute a single action
 * Handles the full lifecycle of action execution
 */
export async function executeAction(action: ScheduledAction): Promise<boolean> {
  const startTime = Date.now()
  const configDefaultTimeout = APP_CONFIG_MERGED.scheduledActions?.defaultTimeout ?? DEFAULT_TIMEOUT

  console.log(`[ScheduledActions] Executing action ${action.id} (${action.actionType})${action.lockGroup ? ` [lockGroup: ${action.lockGroup}]` : ''}`)

  // A row stored with an interval the scheduler does not support (older versions accepted any string) is validated
  // BEFORE the handler runs: it would run now and then be rescheduled at a time nobody asked for. It fails for good,
  // with no retry, because running it again cannot make the interval valid.
  if (action.recurringInterval && !isRecurringInterval(action.recurringInterval)) {
    const errorMessage =
      `Unsupported recurring interval ${JSON.stringify(action.recurringInterval)}: expected one of ${RECURRING_INTERVALS.join(', ')}. ` +
      `The handler was not run; reschedule the action with a supported interval`
    console.error(`[ScheduledActions] Action ${action.id} not executed: ${errorMessage}`)
    if (!(await markActionFailed(action, errorMessage))) return lostOwnership(action)
    throw new Error(errorMessage)
  }

  // The claim already marked it `running` and counted the attempt: `action.attempts` is the attempt in progress
  let completed = false
  try {
    // Core handlers live in this process's registry only once registered: do it here, where the action runs
    registerCoreHandlers()
    const actionDef = getActionHandler(action.actionType)

    if (!actionDef) {
      throw new Error(`No handler registered for action type: ${action.actionType}`)
    }

    // Execute with timeout protection (action-specific timeout > config default > fallback)
    const timeout = actionDef.timeout ?? configDefaultTimeout

    // A batch is claimed at once but run one action (or `concurrencyLimit`) at a time, so this row may have waited for
    // its turn past the lease it was claimed with. Start the lease from now, and only if the claim is still ours: when
    // another run already recovered the row (its lease had passed) it is no longer `running` with this attempt, and
    // running it here would be a second execution.
    const stillOurs = await mutateWithRLS(
      `UPDATE "scheduled_actions"
       SET "leaseExpiresAt" = NOW() + ($3::numeric + $4::numeric) * INTERVAL '1 millisecond'
       WHERE id = $1 AND status = 'running' AND attempts = $2`,
      [action.id, action.attempts, timeout, LEASE_MARGIN_MS],
      null
    )
    if (stillOurs.rowCount === 0) {
      console.warn(`[ScheduledActions] Action ${action.id} was recovered by another run before it started: not executing it here`)
      return false
    }

    await executeWithTimeout(
      (signal) => actionDef.handler(action.payload, action, { signal }),
      timeout,
      `Action ${action.actionType} exceeded timeout of ${timeout}ms`
    )

    const executionTime = Date.now() - startTime
    console.log(`[ScheduledActions] Action ${action.id} completed in ${executionTime}ms`)

    // Mark as completed
    // Only the attempt that still owns the row (status 'running', same attempts) may finish it. If this process was
    // suspended past its lease and another run reclaimed the row, that run owns it now: write nothing, schedule nothing.
    if (!(await markActionCompleted(action))) {
      console.warn(`[ScheduledActions] Action ${action.id} (attempt ${action.attempts}) finished after another run took it over: result discarded`)
      return false
    }
    completed = true

    // Reschedule if recurring
    if (action.recurringInterval) {
      await rescheduleRecurringAction(action)
    }
    return true
  } catch (error) {
    // The row is already completed (a later step failed): there is no attempt left to fail or retry, report the error
    if (completed) throw error

    const executionTime = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    console.error(`[ScheduledActions] Action ${action.id} failed after ${executionTime}ms:`, errorMessage)

    // Check if we should retry based on action's maxRetries setting
    if (action.attempts < action.maxRetries) {
      // Calculate retry delay with linear backoff: 5min, 10min, 15min...
      // Note: action.attempts comes from the claim's RETURNING, already counting this attempt, so we use it directly
      // After 1st attempt (attempts=1): 1*5 = 5min
      // After 2nd attempt (attempts=2): 2*5 = 10min
      const retryDelayMinutes = action.attempts * 5
      console.log(`[ScheduledActions] Will retry action ${action.id} in ${retryDelayMinutes} minutes (attempt ${action.attempts}/${action.maxRetries})`)

      if (!(await rescheduleFailedAction(action, errorMessage, retryDelayMinutes))) return lostOwnership(action)
    } else {
      // Max retries reached
      console.error(`[ScheduledActions] Max retries (${action.maxRetries}) reached for action ${action.id}`)
      if (!(await markActionFailed(action, errorMessage))) return lostOwnership(action)
    }

    // Re-throw so caller can track failures
    throw error
  }
}

/** The attempt failed, but the row belongs to another run now: its outcome is not this run's to record or report. */
function lostOwnership(action: ScheduledAction): false {
  console.warn(`[ScheduledActions] Action ${action.id} (attempt ${action.attempts}) failed after another run took it over: result discarded`)
  return false
}

/**
 * Run `run` with a timeout. The AbortController is created before `run` is invoked, so the handler gets its signal
 * from the first line; when the time is up the controller is aborted and the call rejects with `timeoutMessage`.
 *
 * Aborting is cooperative: it tells the handler to stop, it cannot force it to. A handler that ignores the signal
 * keeps running after the timeout (see `ScheduledActionContext.signal`).
 */
export async function executeWithTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> {
  const controller = new AbortController()
  const timeoutError = new Error(timeoutMessage)
  let timedOut = false
  let timer: ReturnType<typeof setTimeout>
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true // set first: an abort listener that settles the handler's promise must not win the race below
      controller.abort(timeoutError) // listeners run now, before the caller sees the rejection and schedules the retry
      reject(timeoutError)
    }, timeoutMs)
  })

  // Clear the timer once the action settles, or a one-off cron/script process stays alive until timeoutMs
  let attempt: Promise<T>
  try {
    attempt = run(controller.signal)
  } catch (error) { // a handler that throws synchronously
    clearTimeout(timer!)
    throw error
  }
  // Once the timer has fired the attempt is over, whatever the handler does next: a handler whose abort listener
  // resolves the promise it returned (not an async function, so no extra tick) must not turn the timeout into a success.
  // The race attaches to this wrapper, so a late rejection of the handler is handled too.
  const guarded = attempt.then(
    (value) => { if (timedOut) throw timeoutError; return value },
    (error) => { throw timedOut ? timeoutError : error }
  )
  return Promise.race([guarded, timeoutPromise]).finally(() => clearTimeout(timer))
}

/**
 * Mark action as completed
 */
async function markActionCompleted(action: ScheduledAction): Promise<boolean> {
  const result = await mutateWithRLS(
    `UPDATE "scheduled_actions"
     SET status = 'completed',
         "completedAt" = NOW(),
         "leaseExpiresAt" = NULL,
         "updatedAt" = NOW()
     WHERE id = $1 AND status = 'running' AND attempts = $2`,
    [action.id, action.attempts],
    null
  )
  return result.rowCount > 0
}

/**
 * Mark action as failed with error message
 */
async function markActionFailed(action: ScheduledAction, errorMessage: string): Promise<boolean> {
  const result = await mutateWithRLS(
    `UPDATE "scheduled_actions"
     SET status = 'failed',
         "completedAt" = NOW(),
         "errorMessage" = $2,
         "leaseExpiresAt" = NULL,
         "updatedAt" = NOW()
     WHERE id = $1 AND status = 'running' AND attempts = $3`,
    [action.id, errorMessage, action.attempts],
    null
  )
  return result.rowCount > 0
}

/**
 * Reschedule a failed action for retry
 * Resets the action to pending with a new scheduled time
 * The attempts counter is preserved for the next execution
 */
async function rescheduleFailedAction(
  action: ScheduledAction,
  errorMessage: string,
  delayMinutes: number
): Promise<boolean> {
  const nextAttemptTime = new Date(Date.now() + delayMinutes * 60 * 1000)

  const result = await mutateWithRLS(
    `UPDATE "scheduled_actions"
     SET status = 'pending',
         "scheduledAt" = $2,
         "errorMessage" = $3,
         "startedAt" = NULL,
         "completedAt" = NULL,
         "leaseExpiresAt" = NULL,
         "updatedAt" = NOW()
     WHERE id = $1 AND status = 'running' AND attempts = $4`,
    [action.id, nextAttemptTime, errorMessage, action.attempts],
    null
  )
  if (result.rowCount === 0) return false

  console.log(`[ScheduledActions] Rescheduled action ${action.id} for ${nextAttemptTime.toISOString()}`)
  return true
}

/**
 * Reschedule a recurring action
 * Creates a new action for the next occurrence, preserving the lockGroup and recurrenceType
 */
async function rescheduleRecurringAction(action: ScheduledAction): Promise<void> {
  const interval = action.recurringInterval
  if (!interval) {
    return
  }
  // executeAction validated it before running; this keeps the narrowed type honest for the calls below
  if (!isRecurringInterval(interval)) {
    throw new Error(`Unsupported recurring interval ${JSON.stringify(interval)}`)
  }

  // Calculate next scheduled time based on recurrence type
  let nextScheduledAt: Date

  if (action.recurrenceType === 'rolling') {
    // Rolling: Calculate from NOW (actual completion time)
    // This ensures intervals are measured from when action finishes, not from scheduled time
    nextScheduledAt = calculateNextScheduledTime(interval, new Date())
  } else {
    // Fixed (default): Calculate from original scheduledAt to prevent drift
    // This maintains exact schedule times (e.g., daily at 12:00)
    nextScheduledAt = calculateNextScheduledTime(interval, action.scheduledAt)
  }

  // Schedule the next occurrence (preserving all recurring settings)
  await scheduleAction(
    action.actionType,
    action.payload,
    {
      scheduledAt: nextScheduledAt,
      teamId: action.teamId ?? undefined,
      recurringInterval: interval,
      recurrenceType: action.recurrenceType ?? undefined,
      lockGroup: action.lockGroup ?? undefined
    }
  )

  console.log(
    `[ScheduledActions] Rescheduled recurring action ${action.actionType} ` +
    `for ${nextScheduledAt.toISOString()} (type: ${action.recurrenceType || 'fixed'})`
  )
}

/**
 * Calculate next scheduled time based on interval
 * Uses the original scheduled time as base to prevent drift
 *
 * @param interval - The recurrence interval
 * @param baseTime - The original scheduled time to calculate from
 * @returns The next scheduled time
 */
function calculateNextScheduledTime(interval: RecurringInterval, baseTime: Date): Date {
  const base = new Date(baseTime)

  switch (interval) {
    case 'every-30-minutes':
      return new Date(base.getTime() + 30 * 60 * 1000)

    case 'hourly':
      return new Date(base.getTime() + 60 * 60 * 1000)

    case 'daily':
      return new Date(base.getTime() + 24 * 60 * 60 * 1000)

    case 'weekly':
      return new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000)

    default: {
      // No silent fallback: an interval nobody validated must not become "every hour"
      const unsupported: never = interval
      throw new Error(`Unsupported recurring interval ${JSON.stringify(unsupported)}`)
    }
  }
}
