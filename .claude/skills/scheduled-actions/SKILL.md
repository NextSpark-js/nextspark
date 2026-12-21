---
name: scheduled-actions
description: |
  Scheduled Actions system for background task processing in this application.
  Covers action scheduling, handler creation, recurring actions, lock groups, cron processing,
  and the project-level webhook recipe.
  Use this skill when creating, debugging, or configuring scheduled actions.
allowed-tools: Read, Glob, Grep, Bash, Write, Edit
version: 2.0.0
---

# Scheduled Actions Skill

Database-backed background actions: code enqueues a row with `scheduleAction()`, an external cron calls `GET /api/v1/cron/process`, and the processor runs the handler registered for the row's action type.

Source of truth: `packages/core/src/lib/scheduled-actions/` (`scheduler.ts`, `processor.ts`, `registry.ts`, `types.ts`, `index.ts`). Docs: `packages/core/docs/27-scheduled-actions/`. Project example: `apps/dev/lib/scheduled-actions/`.

## Architecture

```
Core (read-only in consumer projects):  @nextsparkjs/core/lib/scheduled-actions
├── registry.ts      registerScheduledAction(), getActionHandler(), isActionRegistered()
├── scheduler.ts     scheduleAction(), scheduleRecurringAction(), cancelScheduledAction()
├── processor.ts     processPendingActions(): reap expired leases, claim, execute, retry, reschedule
├── cleanup.ts       cleanupOldActions() (retentionDays)
├── initializer.ts   initializeScheduledActions(), initializeRecurringActions()
└── handlers/        core handlers: pattern:invalidate-cache, auth:security-notification, teams:purge-deleted

Project:  lib/scheduled-actions/
├── index.ts         exports registerAllHandlers() and registerRecurringActions() (both required)
└── *.ts             your handlers and entity hooks

Flow: entity hook / service → scheduleAction() → scheduled_actions row → cron GET → processor → handler
```

Core has **no** `webhook:send` handler and reads **no** `scheduledActions.webhooks` / `webhookUrl` config (the keys are typed only). Webhooks are a project recipe: `docs/27-scheduled-actions/04-webhooks.md`, example in `apps/dev/lib/scheduled-actions/webhook.ts`.

## Initialization

The project's `src/instrumentation.ts` re-exports core's: `export { register } from '@nextsparkjs/core/instrumentation'`. At server start it calls:

1. `initializeScheduledActions()` (sync, guarded): registers the core handlers, then the project's `registerAllHandlers()` from the generated `SCHEDULED_ACTIONS_REGISTRY`.
2. `initializeRecurringActions()`: calls the project's `registerRecurringActions()`. Not awaited unless `scheduledActions.requireRecurringSeed: true`.

With `scheduledActions.enabled: false` neither runs. The cron route initializes nothing; the processor registers the core handlers itself before it claims actions. Rebuild the registry after adding `lib/scheduled-actions/index.ts`: `pnpm exec nextspark prepare` (in this monorepo, `pnpm build:registries`).

## Handlers

```typescript
// lib/scheduled-actions/report.ts
import { registerScheduledAction } from '@nextsparkjs/core/lib/scheduled-actions'

interface ReportPayload { reportId: string }

export function registerReportAction() {
  registerScheduledAction('report:generate', async (payload, action, { signal }) => {
    const { reportId } = payload as ReportPayload

    const res = await fetch(`https://reports.example.com/${reportId}`, { method: 'POST', signal })
    if (!res.ok) {
      // Fail by THROWING: the processor records the error and retries (attempts < maxRetries)
      throw new Error(`Report ${reportId} failed: ${res.status}`)
    }
    // Return nothing on success
  }, {
    description: 'Generate a report',
    timeout: 60000, // ms; default scheduledActions.defaultTimeout (30000)
  })
}
```

Rules:

- Signature: `(payload: unknown, action: ScheduledAction, context: { signal: AbortSignal }) => Promise<void>`. The third argument is optional to declare.
- **Any resolved value counts as success.** Returning `{ success: false }` marks the action `completed`. To fail, throw. Do not catch-and-swallow errors.
- On timeout the processor fails the attempt and aborts `signal`. Aborting is cooperative: pass `signal` to `fetch` or check `signal.aborted` between steps, or the timed-out attempt keeps running while its retry starts. Make side-effecting handlers idempotent.
- Retries: linear backoff `attempts * 5` minutes; `maxRetries` is the total number of attempts (default 3).
- Registering a name twice overwrites (with a warning). A project handler under a core name replaces the core handler.

Register it from the project index:

```typescript
// lib/scheduled-actions/index.ts
import { scheduleRecurringAction } from '@nextsparkjs/core/lib/scheduled-actions'
import { registerReportAction } from './report'

export function registerAllHandlers(): void {
  registerReportAction()
}

export async function registerRecurringActions(): Promise<void> {
  // Idempotent: a pending recurring row with the same actionType + teamId + payload is reused
  await scheduleRecurringAction('report:generate', { reportId: 'daily-summary' }, 'daily')
}
```

## Scheduling

```typescript
import { scheduleAction, scheduleRecurringAction } from '@nextsparkjs/core/lib/scheduled-actions'

// scheduleAction(actionType, payload, options?) → Promise<string> (the action id)
await scheduleAction('report:generate', { reportId }, {
  scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // default: now
  teamId,                     // optional
  maxRetries: 5,              // total attempts, default 3
  lockGroup: `report:${reportId}`,
})

// scheduleRecurringAction(actionType, payload, interval, options?)
await scheduleRecurringAction('tokens:refresh', {}, 'every-30-minutes', { recurrenceType: 'rolling' })
```

- **Intervals:** only `'every-30-minutes' | 'hourly' | 'daily' | 'weekly'` (`RecurringInterval`, `RECURRING_INTERVALS`). Anything else, including cron expressions, throws. A stored row with another value is failed by the processor without running.
- **recurrenceType:** `'fixed'` (default; next = previous `scheduledAt` + interval) or `'rolling'` (next = completion time + interval).
- **lockGroup:** actions with the same key never run at the same time, across overlapping cron runs too; only the oldest due action of a group is claimed, and none while one is `running`. No `lockGroup` = runs in parallel with anything (up to `concurrencyLimit`).
- **Disabled:** with `scheduledActions.enabled: false`, `scheduleAction` throws.
- **Atomic with your write:** pass a service-connection transaction as `tx`. `scheduleAction` then neither commits nor rolls back. Without `tx`, do not rely on `withServiceTransaction`: deduplicated and recurring actions commit on their own client.

```typescript
import { getServiceTransactionClient } from '@nextsparkjs/core/lib/db'

const tx = await getServiceTransactionClient()
try {
  await tx.query('INSERT INTO "invoices" (id) VALUES ($1)', [invoiceId])
  await scheduleAction('invoice:send', { invoiceId }, { tx })
  await tx.commit()
} catch (error) {
  await tx.rollback()
  throw error
}
```

## Deduplication

`scheduledActions.deduplication.windowSeconds` (default 5; 0 disables). Applies only when the **payload has `entityId`**, and not to recurring actions or DevTools retries. Key: `actionType + payload.entityId + payload.entityType`, against `pending` rows created within the window. A duplicate **updates the existing row's payload** and returns its id; it is not skipped. Serialized with `pg_advisory_xact_lock`.

Recurring registrations are deduplicated separately: same `actionType` + `teamId` + payload (jsonb equality) with a `pending` recurring row returns that row.

## Cron and Processing

`GET /api/v1/cron/process`, authenticated with `CRON_SECRET` as `Authorization: Bearer <secret>` (what Vercel Cron sends) or `x-cron-secret: <secret>`. 401 `INVALID_CRON_SECRET`, 500 `CRON_SECRET_NOT_CONFIGURED`. Response: `{ success, data: { processing: { processed, succeeded, failed, errors }, cleanup: { deletedCount }, executionTime } }`.

Each run: recover `running` rows whose `leaseExpiresAt` passed (back to `pending` or `failed`), claim up to `batchSize` due rows atomically (`UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING *`, setting `running`, `attempts + 1` and the lease), execute, then mark `completed`/retry/`failed` only if the row is still owned by this attempt. Recurring rows schedule their next occurrence after completing. Then `cleanupOldActions()` deletes `completed`/`failed` rows older than `retentionDays` (default 7).

## Configuration

```typescript
// config/app.config.ts
scheduledActions: {
  enabled: true,            // false: scheduling throws, cron does nothing, DevTools Run → 409
  retentionDays: 7,
  batchSize: 10,
  defaultTimeout: 30000,
  concurrencyLimit: 1,
  requireRecurringSeed: false,
  deduplication: { windowSeconds: 5 },
}
```

## Webhooks (project recipe)

Core does not send webhooks. To add them, the project:

1. Registers its own `webhook:send` handler (copy `apps/dev/lib/scheduled-actions/webhook.ts` or the recipe in `04-webhooks.md`) that resolves the URL from env vars and **throws** on a non-2xx response.
2. Enqueues it from hooks with `addAction` from `@nextsparkjs/core/lib/plugins/hook-system`:

```typescript
addAction('entity.tasks.created', async (hookData: Record<string, unknown>) => {
  const task = hookData.data as { id: string; teamId?: string }
  await scheduleAction('webhook:send', {
    eventType: 'created', entityType: 'task', entityId: task.id, data: task,
  }, { teamId: task.teamId })
})
```

3. Keeps the routing config (`scheduledActions.webhooks.endpoints` with `envVar`/`patterns`/`enabled`) only because its own handler reads it; URLs live in env vars (`WEBHOOK_URL_*`).

## DevTools API (developer role, by session or by an API key with `admin:devtools`)

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/v1/devtools/scheduled-actions` | GET | List; query `status`, `action_type`, `page`, `limit` |
| `/api/v1/devtools/scheduled-actions` | POST `{ actionId }` | Retry a `failed` action (new row with `retryOf`); 409 `ACTION_ALREADY_PENDING` / `ACTION_ALREADY_RETRIED` |
| `/api/v1/devtools/scheduled-actions/run` | POST `{ actionId }` | Run a `pending` action now; 409 `SCHEDULED_ACTIONS_DISABLED` or `ACTION_NOT_CLAIMABLE` |

There are no single-action GET or DELETE routes. Cancel from code with `cancelScheduledAction(id)` (pending only; marks it `failed`).

```bash
curl "http://localhost:3000/api/v1/devtools/scheduled-actions?status=failed" -H "Authorization: Bearer API_KEY"
curl "http://localhost:3000/api/v1/cron/process" -H "x-cron-secret: $CRON_SECRET"
```

Log lines: `[ScheduledActions] Executing action <id> (<type>)`, `Action <id> completed in <n>ms`, `Action <id> failed after <n>ms: <message>`, `Will retry action <id> in <n> minutes`, `No handler registered for action type: <type>`.

## Troubleshooting

| Issue | Cause | Fix |
|-------|-------|-----|
| `No handler registered for action type` | Handler not registered in this instance | Add it to `registerAllHandlers()`, rebuild the registry, restart |
| Action `completed` but work not done | Handler returned instead of throwing | Throw on failure |
| Same work done twice after a timeout | Handler ignores `signal` | Pass `signal` on; make the handler idempotent |
| `unsupported recurring interval` | Value outside the four intervals | Use `every-30-minutes`, `hourly`, `daily` or `weekly` |
| Actions stay `pending` | Cron not calling, wrong secret, or `enabled: false` | Check the cron service, `CRON_SECRET`, config |
| Lock-group action never runs | An older due action of the group is pending or one is `running` | Let the oldest run first; stuck `running` rows are recovered after their lease |
| Webhook never sent | Core has no webhook handler | Add the project recipe |

## Anti-Patterns

```typescript
// WRONG: swallowing the error — the action is marked completed
registerScheduledAction('my:action', async (payload) => {
  try { await riskyOperation(payload) } catch (e) { return { success: false } }
})

// CORRECT: let it throw (or throw your own error)
registerScheduledAction('my:action', async (payload, _action, { signal }) => {
  await riskyOperation(payload, { signal })
})

// WRONG: old object signature — does not exist
await scheduleAction({ type: 'x', payload: {}, scheduledFor: new Date() })

// CORRECT
await scheduleAction('x', {}, { scheduledAt: new Date() })

// WRONG: secrets in the payload (stored in the database)
await scheduleAction('email:send', { password: 'secret' })

// CORRECT: references, looked up when the handler runs
await scheduleAction('email:send', { userId, templateKey: 'password-reset' })

// WRONG: initializing in the cron route
// CORRECT: core's instrumentation register() does it at server start
```

## Checklist

- [ ] Handler throws on failure and returns nothing on success
- [ ] Handler passes `signal` to its I/O (or is idempotent) and has a sensible `timeout`
- [ ] Registered in `registerAllHandlers()`; `registerRecurringActions()` exported (may be empty)
- [ ] Registry rebuilt (`pnpm exec nextspark prepare` / `pnpm build:registries`) after creating `lib/scheduled-actions/index.ts`
- [ ] Recurring intervals are one of the four supported values
- [ ] `lockGroup` set where actions on the same resource must not overlap
- [ ] `tx` passed when the action must commit with a business write
- [ ] `CRON_SECRET` set and the cron service calls `GET /api/v1/cron/process`

## Related Skills

- `entity-api` - API endpoints that trigger entity hooks
- `service-layer` - Service patterns used inside handlers
- `rls-enforcement` - service connection vs app role (`tx` must be a service transaction)
- `database-migrations` - `scheduled_actions` table

## Documentation

`packages/core/docs/27-scheduled-actions/`:
- `01-overview.md` - Overview, lock groups, lease recovery
- `02-configuration.md` - Configuration
- `03-action-handlers.md` - Handlers and core handlers
- `04-webhooks.md` - Webhook recipe (project code)
- `05-api-reference.md` - Cron and DevTools endpoints, programmatic API
- `06-deduplication.md` - Deduplication
- `07-worker.md` - Optional pg-boss worker
