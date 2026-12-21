/**
 * Scheduled Actions - Type Definitions
 * Core types for the scheduled actions system
 */

export type ScheduledActionStatus = 'pending' | 'running' | 'completed' | 'failed'

/**
 * Determines how next execution time is calculated for recurring actions
 *
 * @example
 * 'fixed' - Maintains exact schedule times (e.g., daily at 12:00)
 *           If action scheduled at 12:00 runs at 12:05, next is still 12:00 tomorrow
 *
 * 'rolling' - Intervals from actual completion time (e.g., 30min after execution finishes)
 *             If action scheduled at 12:00 runs at 12:15, next is 12:45
 */
export type RecurrenceType = 'fixed' | 'rolling'

/**
 * Scheduled action record from database
 * NOTE: Database uses camelCase (e.g., actionType, teamId, scheduledAt)
 */
export interface ScheduledAction {
  id: string
  actionType: string
  status: ScheduledActionStatus
  payload: unknown
  teamId: string | null
  scheduledAt: Date
  startedAt: Date | null
  completedAt: Date | null
  errorMessage: string | null
  attempts: number
  /**
   * Maximum value for the attempts counter before marking action as failed.
   * Represents total attempts (initial execution + retries), not retry count.
   * Default: 3
   *
   * @example
   * maxRetries = 0 -> Fail immediately, no retries (1 total attempt)
   * maxRetries = 3 -> 3 total attempts (1 initial + 2 retries)
   * maxRetries = 5 -> 5 total attempts (1 initial + 4 retries)
   */
  maxRetries: number
  recurringInterval: string | null
  /**
   * Determines how next execution time is calculated for recurring actions.
   * Only relevant when recurringInterval is set.
   * Default: 'fixed'
   */
  recurrenceType: RecurrenceType | null
  /** The failed action this one retries; null for an action that is not a retry. */
  retryOf?: string | null
  /**
   * When a running action is presumed dead: set by the claim to its start plus the timeout in force then plus a margin,
   * and cleared when the action leaves `running`. Null on a row that is not running (and on one claimed before migration 053).
   */
  leaseExpiresAt?: Date | null
  /**
   * Lock group key for parallel execution control.
   * Actions with the same lockGroup will be processed sequentially.
   * Actions with NULL lockGroup can run in parallel with any other action.
   *
   * @example
   * lockGroup = 'client:123' -> All actions for client 123 run sequentially
   * lockGroup = 'content:456' -> All actions for content 456 run sequentially
   */
  lockGroup: string | null
  createdAt: Date
  updatedAt: Date
}

/**
 * Recurrence intervals the scheduler supports. There is no cron-expression support: any other value is rejected
 * by `scheduleAction` / `scheduleRecurringAction`, and a stored row that carries one is failed by the processor.
 */
export const RECURRING_INTERVALS = ['every-30-minutes', 'hourly', 'daily', 'weekly'] as const
export type RecurringInterval = typeof RECURRING_INTERVALS[number]

export function isRecurringInterval(value: unknown): value is RecurringInterval {
  return typeof value === 'string' && (RECURRING_INTERVALS as readonly string[]).includes(value)
}

/**
 * Third argument of an action handler.
 */
export interface ScheduledActionContext {
  /**
   * Aborted when the action exceeds its timeout. Aborting is COOPERATIVE: the processor stops waiting, fails the
   * attempt (which may be retried) and aborts this signal, but it cannot stop code that ignores it. A handler with
   * side effects must pass the signal on (`fetch(url, { signal })`) or check `signal.aborted` between steps, or the
   * timed-out attempt may still finish while its retry runs.
   */
  signal: AbortSignal
}

/**
 * Action handler function signature
 * @param payload - The action payload (deserialized from JSONB)
 * @param action - The full action record
 * @param context - Optional to declare: `{ signal }`, aborted on timeout. Handlers of two arguments keep working.
 */
export interface ScheduledActionHandler {
  (payload: unknown, action: ScheduledAction, context: ScheduledActionContext): Promise<void>
}

/**
 * Action definition for registry
 */
export interface ScheduledActionDefinition {
  name: string
  handler: ScheduledActionHandler
  description?: string
  timeout?: number // milliseconds, default from config
}

/**
 * Options for scheduling an action
 */
export interface ScheduleOptions {
  scheduledAt?: Date          // Default: now
  teamId?: string             // Optional team context
  recurringInterval?: RecurringInterval // 'every-30-minutes' | 'hourly' | 'daily' | 'weekly'; cron expressions are not supported
  /**
   * Maximum value for the attempts counter before marking action as failed.
   * Represents total attempts (initial execution + retries), not retry count.
   * Default: 3
   *
   * @example
   * { maxRetries: 0 } -> Fail immediately, no retries (1 total attempt)
   * { maxRetries: 3 } -> 3 total attempts (1 initial + 2 retries)
   * { maxRetries: 5 } -> 5 total attempts (1 initial + 4 retries) for critical operations
   */
  maxRetries?: number
  /**
   * Lock group key for parallel execution control.
   * Actions with the same lockGroup will be processed sequentially.
   *
   * @example
   * { lockGroup: 'client:123' } -> All actions for client 123 run sequentially
   * { lockGroup: `content:${contentId}` } -> Prevents concurrent content publishing
   */
  lockGroup?: string
  /**
   * Determines how next execution time is calculated for recurring actions.
   * Only relevant when recurringInterval is set.
   * Default: 'fixed'
   *
   * @example
   * // Daily report at 12:00 (fixed schedule)
   * { recurringInterval: 'daily', recurrenceType: 'fixed' }
   * // If runs at 12:05, next is still 12:00 tomorrow
   *
   * // Token refresh every 30 minutes (rolling interval)
   * { recurringInterval: 'every-30-minutes', recurrenceType: 'rolling' }
   * // If scheduled at 12:00 but runs at 12:15, next is 12:45
   */
  recurrenceType?: RecurrenceType
  /**
   * The failed action this one retries (the devtools Retry sets it). It is stored in `retryOf`, which is unique: an
   * action can be retried once, and a second insert for the same one fails with a unique violation (23505). A retry
   * is never deduplicated against a pending action.
   */
  retryOf?: string
  /**
   * Enqueue inside the caller's transaction instead of a transaction of its own: the INSERT goes through
   * this client, and `scheduleAction` neither commits nor rolls back, so the action is visible only after
   * the caller commits and does not exist if the caller rolls back.
   *
   * `scheduled_actions` is service-only under RLS, so `tx` must be a transaction on the service
   * connection, for example the client `getServiceTransactionClient()` returns. A client of the app role
   * makes the INSERT fail with a row-level security error.
   */
  tx?: ScheduleTransaction
}

/**
 * The part of a transaction client that `scheduleAction` uses (the shape `getServiceTransactionClient()` returns).
 */
export interface ScheduleTransaction {
  query: <T = unknown>(text: string, params?: unknown[]) => Promise<T[]>
}

/**
 * Result of processing actions
 */
export interface ProcessResult {
  processed: number
  succeeded: number
  failed: number
  errors: Array<{ actionId: string; error: string }>
}
