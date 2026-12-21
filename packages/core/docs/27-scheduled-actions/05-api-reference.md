---
title: API Reference
description: Scheduled Actions API endpoints for processing and management
---

# API Reference

The Scheduled Actions system exposes one cron endpoint for processing and three DevTools endpoints for inspection and manual runs, plus the programmatic API.

## Cron Processing Endpoint

### `GET /api/v1/cron/process`

Processes pending scheduled actions. Called by an external cron service every minute.

#### Authentication

Uses a shared secret, sent either as `Authorization: Bearer YOUR_CRON_SECRET` (what Vercel Cron sends when `CRON_SECRET` is set in the project) or as the `x-cron-secret` header:

```bash
curl -X GET "https://yourapp.com/api/v1/cron/process" \
  -H "x-cron-secret: YOUR_CRON_SECRET"
```

#### Environment Variable

```env
CRON_SECRET=your-secure-random-string-min-32-chars
```

#### Response

**Success (200 OK):**

```json
{
  "success": true,
  "data": {
    "processing": {
      "processed": 3,
      "succeeded": 2,
      "failed": 1,
      "errors": [
        {
          "actionId": "uuid-3",
          "error": "Action my:action exceeded timeout of 30000ms"
        }
      ]
    },
    "cleanup": { "deletedCount": 12 },
    "executionTime": 842
  },
  "info": { "timestamp": "2026-01-15T10:31:00.000Z" }
}
```

With nothing due, `processing` is `{ "processed": 0, "succeeded": 0, "failed": 0, "errors": [] }`. With `scheduledActions.enabled: false` the route answers the same 200 with `processed: 0` and `deletedCount: 0`, without touching the database.

**Errors:**

| Status | `code` | When |
|--------|--------|------|
| 401 | `INVALID_CRON_SECRET` | The secret is missing or does not match |
| 500 | `CRON_SECRET_NOT_CONFIGURED` | `CRON_SECRET` is not set on the server |
| 500 | `PROCESSING_ERROR` | Processing or cleanup threw |

Error bodies have the form `{ "success": false, "error": "Unauthorized", "code": "INVALID_CRON_SECRET" }`.

#### Processing Logic

1. **Recover** the actions an earlier run left `running` whose lease (`leaseExpiresAt`) has passed: back to `pending`, due now, if `attempts < maxRetries`, otherwise `failed`. A `running` row with no lease (claimed before migration `053`) expires at `startedAt` + `defaultTimeout` + 30 s.
2. **Claim** up to `batchSize` due actions (`status = 'pending'`, `scheduledAt <= NOW()`, oldest first) in one statement: `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING *`. The same statement sets `status = 'running'`, `startedAt`, `attempts + 1` and the lease (now + the handler's timeout, else `defaultTimeout`, + 30 s). Overlapping runs (a long cron run, several instances, the DevTools Run button) never get the same row.
3. **Lock groups** are enforced in that claim and hold across runs: of a group's due actions only the oldest is claimed, and a group that already has a `running` action is skipped. Actions without `lockGroup` are always eligible.
4. **Execute** the claimed actions in order (up to `concurrencyLimit` at once). Before each one the run renews the lease, and only if the row is still `running` with this attempt; if another run has recovered it in the meantime, it is skipped and not counted. A stored `recurringInterval` that is not supported fails the action without running the handler and without retry. The handler runs with its timeout; on timeout its `AbortSignal` is aborted and the attempt fails.
5. **On success:** mark `completed` (only if the row is still this run's), then schedule the next occurrence if recurring.
6. **On failure:** if `attempts < maxRetries`, back to `pending` with linear backoff (`attempts * 5` minutes); otherwise mark `failed`. A result that arrives after another run took the row over is discarded.
7. The cron route then runs `cleanupOldActions()`, which deletes `completed`/`failed` actions older than `retentionDays`.

#### Handler Initialization Safety Net

The processor registers the handlers of the action types core enqueues (`pattern:invalidate-cache`, `auth:security-notification` and `teams:purge-deleted`) itself, right before it claims and runs actions, so they work in any server instance, including a serverless one that never served the request that queued the action. A handler your project registers under one of those names replaces the core one. Your own handlers are registered by `initializeScheduledActions()`, which `instrumentation.ts` calls when each server instance starts; the initializer has a guard to prevent double registration.

#### Cron Service Setup

**Vercel Cron (vercel.json):** Vercel sends `Authorization: Bearer <CRON_SECRET>` on its own when the `CRON_SECRET` environment variable is set in the project; the endpoint accepts it.

```json
{
  "crons": [
    {
      "path": "/api/v1/cron/process",
      "schedule": "* * * * *"
    }
  ]
}
```

**External Service (e.g., cron-job.org):**

```text
URL: https://yourapp.com/api/v1/cron/process
Method: GET
Headers: x-cron-secret: YOUR_SECRET   (or Authorization: Bearer YOUR_SECRET)
Schedule: Every minute
```

---

## DevTools Endpoints

Three routes back the DevTools page. All require a user with the **developer** role (superadmin is not enough), by session or by an API key with the `admin:devtools` scope, and are rate limited (`read` tier for the list, `write` for the others).

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/v1/devtools/scheduled-actions` | List actions |
| `POST` | `/api/v1/devtools/scheduled-actions` | Retry a failed action |
| `POST` | `/api/v1/devtools/scheduled-actions/run` | Run a pending action now |

There is no route to read, create, cancel or delete a single action.

### `GET /api/v1/devtools/scheduled-actions`

List scheduled actions with filtering, newest first.

```bash
curl "http://localhost:3000/api/v1/devtools/scheduled-actions?status=pending" \
  -H "Authorization: Bearer YOUR_API_KEY"
```

#### Query Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | `string` | - | Filter by status: `pending`, `running`, `completed`, `failed` |
| `action_type` | `string` | - | Filter by action type (e.g., `billing:check-renewals`) |
| `page` | `number` | `1` | Page number |
| `limit` | `number` | `20` | Results per page (capped at the API's maximum page size) |

#### Response

```json
{
  "success": true,
  "data": {
    "actions": [
      {
        "id": "uuid-1",
        "actionType": "billing:check-renewals",
        "status": "failed",
        "payload": {},
        "teamId": null,
        "teamName": null,
        "scheduledAt": "2026-01-15T10:30:00Z",
        "startedAt": "2026-01-15T10:30:02Z",
        "completedAt": "2026-01-15T10:30:05Z",
        "errorMessage": "Action billing:check-renewals exceeded timeout of 60000ms",
        "attempts": 3,
        "maxRetries": 3,
        "recurringInterval": "daily",
        "createdAt": "2026-01-14T10:30:00Z",
        "updatedAt": "2026-01-15T10:30:05Z",
        "retryOf": null,
        "retriedBy": null
      }
    ],
    "pagination": { "total": 50, "page": 1, "limit": 20, "totalPages": 3 },
    "meta": {
      "registeredActionTypes": ["pattern:invalidate-cache", "auth:security-notification", "teams:purge-deleted", "billing:check-renewals"],
      "failedCount": 1,
      "statusCounts": { "pending": 4, "running": 0, "completed": 45, "failed": 1 }
    }
  }
}
```

`failedCount` counts the actions that failed in the last 24 hours. `statusCounts` applies the `action_type` filter but not the `status` one. `retryOf` is the failed action a row retries, and `retriedBy` the action that retried this one.

### `POST /api/v1/devtools/scheduled-actions` (Retry)

Retries a **failed** action by scheduling a new one, due now, with the same `actionType`, payload, `teamId` and `lockGroup`, and `retryOf` set to the failed action. The failed row is left as it is.

```bash
curl -X POST "http://localhost:3000/api/v1/devtools/scheduled-actions" \
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \
  -d '{"actionId": "uuid-of-failed-action"}'
```

| Status | Body / `code` | When |
|--------|---------------|------|
| 200 | `{ "success": true, "data": { "newActionId": "..." } }` | Retry scheduled |
| 400 | `INVALID_JSON` | The body is not a JSON object |
| 400 | `VALIDATION_ERROR` | `actionId` is not a non-empty string, or the action is not `failed` |
| 404 | `NOT_FOUND` | No action with that id |
| 409 | `ACTION_ALREADY_PENDING` | A pending action with the same type, payload and team exists (`existingActionId` in the body) |
| 409 | `ACTION_ALREADY_RETRIED` | The action was already retried (`retryOf` is unique) |
| 500 | `INTERNAL_ERROR` | Anything else, including `scheduledActions.enabled: false` (scheduling throws) |

### `POST /api/v1/devtools/scheduled-actions/run` (Run)

Claims a **pending** action and runs it now, in the request, whatever its `scheduledAt`. The claim is the same atomic `pending` → `running` update the cron run uses, so a manual run and a cron run never both execute the row. In a lock group the run is refused while another action of the group is `running`, or while an older action of the group is pending and already due (`scheduledAt <= NOW()`); the target's own `scheduledAt` does not matter, so a future action can be run when nothing older is due.

```bash
curl -X POST "http://localhost:3000/api/v1/devtools/scheduled-actions/run" \
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \
  -d '{"actionId": "uuid-of-pending-action"}'
```

| Status | Body / `code` | When |
|--------|---------------|------|
| 200 | `{ "success": true, "data": { "executed": true } }` | The handler ran and the action completed |
| 400 | `INVALID_JSON` | The body is not a JSON object |
| 400 | `VALIDATION_ERROR` | `actionId` is not a non-empty string, or the action is not `pending` |
| 404 | `NOT_FOUND` | No action with that id |
| 409 | `SCHEDULED_ACTIONS_DISABLED` | `scheduledActions.enabled` is `false` |
| 409 | `ACTION_NOT_CLAIMABLE` | Another run took the action, or its lock group has an action running or an older pending action that is already due (also when another run recovered it while this one held it) |
| 500 | `INTERNAL_ERROR` | The handler failed; the attempt is recorded and retried or failed like any other |

---

## Programmatic API

### Scheduler Functions

```typescript
import {
  scheduleAction,
  scheduleRecurringAction,
  cancelScheduledAction
} from '@nextsparkjs/core/lib/scheduled-actions'

// Schedule one-time action
const actionId = await scheduleAction('task:notify-assignee', {
  entityType: 'task',
  entityId: 'task-123'
}, {
  teamId: 'team-456',
  scheduledAt: new Date(Date.now() + 3600000),
  maxRetries: 5,
  lockGroup: 'task:task-123'
})

// Schedule recurring action
const recurringId = await scheduleRecurringAction(
  'social:refresh-tokens',
  {},
  'every-30-minutes',
  {
    recurrenceType: 'rolling',
    maxRetries: 3
  }
)

// Cancel action
await cancelScheduledAction(actionId)
```

### Function Signatures

```typescript
// One-time action (returns existing ID if deduplicated, or new ID)
function scheduleAction(
  actionType: string,
  payload: unknown,
  options?: ScheduleOptions
): Promise<string>

// Recurring action (idempotent: returns the ID of the existing pending row
// with the same actionType, teamId and payload instead of inserting another one)
function scheduleRecurringAction(
  actionType: string,
  payload: unknown,
  interval: RecurringInterval, // 'every-30-minutes' | 'hourly' | 'daily' | 'weekly'; anything else throws, cron expressions are not supported
  options?: Omit<ScheduleOptions, 'recurringInterval'>
): Promise<string>

// Cancel pending action (marks as 'failed' with cancellation message)
function cancelScheduledAction(actionId: string): Promise<boolean>
```

`scheduleAction` and `scheduleRecurringAction` throw when `scheduledActions.enabled` is `false`, and when `recurringInterval` is not one of the supported intervals. `cancelScheduledAction` only affects a `pending` action and returns `false` otherwise.

### ScheduleOptions

```typescript
interface ScheduleOptions {
  scheduledAt?: Date                    // Default: now
  teamId?: string                      // Optional team context
  recurringInterval?: RecurringInterval // 'every-30-minutes' | 'hourly' | 'daily' | 'weekly'; anything else throws
  maxRetries?: number                  // Total attempts before failing (default: 3)
  lockGroup?: string                   // Sequential execution key
  recurrenceType?: 'fixed' | 'rolling' // How next run is calculated (default: 'fixed')
  tx?: ScheduleTransaction            // Enqueue inside the caller's service-connection transaction
}
```

`RecurringInterval` and the list of its values, `RECURRING_INTERVALS`, are exported from `@nextsparkjs/core/lib/scheduled-actions` together with the guard `isRecurringInterval(value)`. `ScheduleOptions` also has `retryOf`, which the DevTools Retry route sets.

### Scheduling Inside Your Own Transaction

By default `scheduleAction` commits on its own, so an action enqueued after your write has committed can be lost if the process dies in between, and one enqueued before it outlives a write that rolls back. To commit both or neither, pass the transaction as `tx`:

```typescript
import { getServiceTransactionClient } from '@nextsparkjs/core/lib/db'
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'

const tx = await getServiceTransactionClient()
try {
  await tx.query('INSERT INTO "invoices" (id, total) VALUES ($1, $2)', [invoiceId, total])
  await scheduleAction('invoice:send', { invoiceId }, { tx })
  await tx.commit() // the invoice and its action become visible together
} catch (error) {
  await tx.rollback() // neither exists
  throw error
}
```

With `tx`, `scheduleAction` (and `scheduleRecurringAction`, which takes the same option) runs its deduplication check, advisory lock and `INSERT` on that client and does not commit or roll back: that is up to you, and the processor sees the action only after you commit. Because the lock is held until you commit, concurrent callers with the same deduplication or recurring key wait for each other. Without `tx`, nothing changes.

`scheduled_actions` is service-only under RLS, so `tx` must be a transaction on the service connection, as the client of `getServiceTransactionClient()` is. A client of the app role (a transaction opened with a user id) makes the `INSERT` fail with a row-level security error (SQLSTATE `42501`), which `scheduleAction` rethrows with a note to use the service connection. Authorize the request in your own code before opening the service transaction: the service connection bypasses RLS.

`withServiceTransaction` is not a substitute for `tx`. Without `tx`, a deduplicated action (payload with `entityId`) and a recurring one open their own transaction client and commit on their own, even inside `withServiceTransaction`. Only the plain insert (no `entityId`, or deduplication off, and not recurring) goes through `mutateWithRLS`, which runs on the surrounding service transaction when there is one. Whether an action joins your transaction should not depend on its payload: pass the service client as `tx`, which is the only way that is atomic in every case.

### Supported Recurring Intervals

| Interval | Duration |
|----------|----------|
| `every-30-minutes` | 30 minutes |
| `hourly` | 1 hour |
| `daily` | 24 hours |
| `weekly` | 7 days |

---

## Error Codes

| Status | `code` | Route |
|--------|--------|-------|
| 401 | `INVALID_CRON_SECRET` | Cron |
| 500 | `CRON_SECRET_NOT_CONFIGURED`, `PROCESSING_ERROR` | Cron |
| 401 | `AUTHENTICATION_REQUIRED`, or the API-key failure code (invalid key, missing `admin:devtools` scope) | DevTools |
| 403 | `DEVTOOLS_ACCESS_DENIED` (user is not a developer) | DevTools |
| 400 | `INVALID_JSON`, `VALIDATION_ERROR` | Retry, Run |
| 404 | `NOT_FOUND` | Retry, Run |
| 409 | `ACTION_ALREADY_PENDING`, `ACTION_ALREADY_RETRIED` | Retry |
| 409 | `SCHEDULED_ACTIONS_DISABLED`, `ACTION_NOT_CLAIMABLE` | Run |
| 429 | Rate limit exceeded | DevTools |
| 500 | `INTERNAL_ERROR` | Retry, Run |

## Rate Limiting

The cron route is not wrapped in a rate-limit tier: `CRON_SECRET` protects it, and the external scheduler calls it once a minute. The DevTools routes use the `read` (list) and `write` (Retry, Run) tiers.

## Related Documentation

- [Overview](./01-overview.md) - System introduction
- [Configuration](./02-configuration.md) - Config options
- [Action Handlers](./03-action-handlers.md) - Handler implementation
- [API Introduction](../05-api/01-introduction.md) - API architecture

---

**Last Updated**: 2026-02-06
**Version**: 2.0.0
**Status**: Complete
