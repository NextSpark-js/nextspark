/**
 * Webhook event deduplication shared by every billing gateway (#266).
 *
 * A gateway's webhook handler calls processWebhookEventOnce() right after it verifies the signature.
 * The event is claimed in "billing_webhook_events" with INSERT ... ON CONFLICT on UNIQUE (gateway, "eventId"),
 * so of two concurrent deliveries only one gets the row back and runs `handle`. The claim commits on its own, so a
 * concurrent delivery sees it; `handle` and the update that marks the row processed then run in one transaction
 * (withServiceTransaction: the db helpers `handle` calls use it):
 * - `handle` succeeds: the row is marked processed, and every later delivery is a duplicate;
 * - `handle` throws: everything it wrote rolls back, the row is deleted and the error rethrown, so the handler
 *   answers 500 and the gateway's retry processes the event;
 * - the process dies mid-way: the row stays 'processing'; once its claim is older than the lease, the next
 *   retry takes it over.
 * - `handle` throws an error the caller's `isTerminalError` calls terminal (a retry would fail the same way, as with a
 *   paid subscription on a deleted team): the claim is marked processed in a transaction of its own, after the
 *   rollback, and the outcome is 'processed', so the handler answers 200 and the gateway stops retrying.
 * A delivery that arrives while another one holds a live claim gets 'in_progress': answer it with a non-2xx
 * so the gateway retries it later, because the delivery holding the claim may still fail. A delivery whose claim was
 * taken over while `handle` ran (its lease ran out) rolls back and gets 'in_progress' too.
 * What `handle` does outside Postgres (emails, API calls) is not rolled back: a retry does it again.
 *
 * Processed rows are kept for the billing config's `webhookEventRetentionDays` (30 by default, 3 at least), longer than any
 * gateway redelivers an event. After a processed event, at most once per CLEANUP_INTERVAL_MS per process, a bounded
 * DELETE removes older ones without being awaited; its errors are logged, never returned.
 *
 * Usage in a gateway's handler:
 *   const outcome = await processWebhookEventOnce('paddle', event.id, event.type, () => handleEvent(event))
 *   return webhookOutcomeResponse(outcome)
 */

import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { query, servicePool, withServiceTransaction } from '../db'

/** How long a claim blocks other deliveries before a retry may take it over. */
export const WEBHOOK_CLAIM_LEASE_SECONDS = 300

export type WebhookEventOutcome = 'processed' | 'duplicate' | 'in_progress'

/** How long a processed event is kept when the billing config does not set `webhookEventRetentionDays`. */
export const WEBHOOK_EVENT_RETENTION_DAYS = 30
/** The shortest retention: Stripe retries an event automatically for up to 3 days. */
export const WEBHOOK_EVENT_RETENTION_MIN_DAYS = 3

// ponytail: 1000 rows every 10 minutes per process (144k a day); raise the batch if a project processes more events.
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000
const CLEANUP_BATCH = 1000
let nextCleanupAt = 0
let warnedRetentionFloor = false

/**
 * True for the refusal of the `subscriptions_paid_needs_live_team` trigger (migration 054): a paid subscription was
 * activated on a deleted team, which cannot be undeleted, so no retry can ever succeed.
 */
export function isPaidSubscriptionOnDeletedTeamError(error: unknown): boolean {
  const { code, constraint } = (error ?? {}) as { code?: unknown; constraint?: unknown }
  return code === '23514' && constraint === 'subscriptions_paid_needs_live_team'
}

const CLAIM_LOST = new Error('The webhook event claim was taken over by another delivery')

// The claim and its release run on the pool, never in a transaction of the caller: the claim must commit on its own.
async function poolQueryOne<T>(text: string, params: unknown[]): Promise<T | null> {
  return ((await servicePool.query(text, params)).rows[0] as T | undefined) ?? null
}

/**
 * Runs `handle` for an event unless another delivery already processed it or is processing it.
 * Rethrows what `handle` throws, after releasing the claim, unless `isTerminalError` says a retry cannot help.
 * The classifier runs after the rollback: the error is never caught inside `handle`, whose transaction is aborted.
 */
export async function processWebhookEventOnce(
  gateway: string,
  eventId: string,
  eventType: string | null,
  handle: () => Promise<void>,
  isTerminalError?: (error: unknown) => boolean
): Promise<WebhookEventOutcome> {
  // A conflict updates (and returns) the row only when its claim is a dead delivery's; otherwise nothing comes back.
  const claim = await poolQueryOne<{ id: string; claimedAt: string }>(
    `INSERT INTO "billing_webhook_events" (gateway, "eventId", "eventType")
     VALUES ($1, $2, $3)
     ON CONFLICT (gateway, "eventId") DO UPDATE
       SET "claimedAt" = clock_timestamp()
       WHERE "billing_webhook_events".status = 'processing'
         AND "billing_webhook_events"."claimedAt" < clock_timestamp() - make_interval(secs => $4)
     RETURNING id, "claimedAt"::text AS "claimedAt"`,
    [gateway, eventId, eventType, WEBHOOK_CLAIM_LEASE_SECONDS]
  )

  if (!claim) {
    const existing = await poolQueryOne<{ status: string }>(
      `SELECT status FROM "billing_webhook_events" WHERE gateway = $1 AND "eventId" = $2`,
      [gateway, eventId]
    )
    return existing?.status === 'processed' ? 'duplicate' : 'in_progress'
  }

  // "claimedAt" (as text: a JS Date drops its microseconds) identifies this claim, so a delivery whose lease ran out
  // does not touch the claim that replaced it.
  try {
    await withServiceTransaction(async () => {
      await handle()
      const done = await query(
        `UPDATE "billing_webhook_events" SET status = 'processed', "processedAt" = clock_timestamp()
         WHERE id = $1 AND "claimedAt" = $2::timestamptz`,
        [claim.id, claim.claimedAt]
      )
      // another delivery took the claim over: it owns the event, so nothing this one wrote is kept
      if (done.rowCount === 0) throw CLAIM_LOST
    })
  } catch (error) {
    if (error === CLAIM_LOST) return 'in_progress'
    if (isTerminalError?.(error)) {
      try {
        // a transaction of its own: the one of `handle` is rolled back, and nothing it wrote is kept
        const marked = await servicePool.query(
          `UPDATE "billing_webhook_events" SET status = 'processed', "processedAt" = clock_timestamp()
           WHERE id = $1 AND "claimedAt" = $2::timestamptz AND status = 'processing'`,
          [claim.id, claim.claimedAt]
        )
        if (marked.rowCount) {
          // no payload and no error message: only what identifies the event
          console.warn(`[webhook-events] ${gateway} event ${eventId} (${eventType ?? 'unknown type'}) refused for good and recorded as processed`)
          cleanUpNowAndThen()
          return 'processed'
        }
      } catch (markError) {
        console.error('[webhook-events] Could not record a refused event as processed:', markError)
      }
    }
    // status: a COMMIT the server applied but whose answer was lost throws here too, and must not delete the event
    await servicePool.query(
      `DELETE FROM "billing_webhook_events" WHERE id = $1 AND "claimedAt" = $2::timestamptz AND status = 'processing'`,
      [claim.id, claim.claimedAt]
    )
    throw error
  }

  cleanUpNowAndThen()
  return 'processed'
}

/** Deletes up to CLEANUP_BATCH processed events older than the retention; returns how many it deleted. */
export async function cleanUpProcessedWebhookEvents(): Promise<number> {
  const days = retentionDays()
  const result = await servicePool.query(
    // ctid = ANY(ARRAY(...)): the batch is found through the "processedAt" index and deleted by row address
    `DELETE FROM "billing_webhook_events" WHERE ctid = ANY (ARRAY(
       SELECT ctid FROM "billing_webhook_events"
       WHERE status = 'processed' AND "processedAt" < now() - make_interval(secs => $1 * 86400)
       LIMIT $2
     ))`,
    [days, CLEANUP_BATCH]
  )
  return result.rowCount ?? 0
}

/** The billing config's retention: the default when it is not a finite number, and at least the floor. */
function retentionDays(): number {
  const configured = BILLING_REGISTRY.webhookEventRetentionDays
  if (typeof configured !== 'number' || !Number.isFinite(configured)) return WEBHOOK_EVENT_RETENTION_DAYS
  if (configured >= WEBHOOK_EVENT_RETENTION_MIN_DAYS) return configured
  if (!warnedRetentionFloor) {
    warnedRetentionFloor = true
    console.warn(
      `[webhook-events] webhookEventRetentionDays is ${configured}; using the minimum of ${WEBHOOK_EVENT_RETENTION_MIN_DAYS} days`
    )
  }
  return WEBHOOK_EVENT_RETENTION_MIN_DAYS
}

function cleanUpNowAndThen(): void {
  const now = Date.now()
  if (now < nextCleanupAt) return
  nextCleanupAt = now + CLEANUP_INTERVAL_MS
  cleanUpProcessedWebhookEvents().catch(error => {
    console.error('[webhook-events] The cleanup of processed webhook events failed:', error)
  })
}

/** The webhook response for an outcome: 200 for processed and duplicate, 409 for in progress so the gateway retries. */
export function webhookOutcomeResponse(outcome: WebhookEventOutcome): Response {
  if (outcome === 'duplicate') return Response.json({ received: true, status: 'duplicate' })
  if (outcome === 'in_progress') {
    return Response.json({ error: 'Event is being processed', status: 'in_progress' }, { status: 409 })
  }
  return Response.json({ received: true })
}
