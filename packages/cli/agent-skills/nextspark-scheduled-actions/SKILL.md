---
name: nextspark-scheduled-actions
description: "Covers NextSpark background work: scheduled action handlers, delayed and recurring jobs, retries, the cron route and the optional worker. Use when asked to run something later, every day or hourly, in the background, to add a cron job, queue, reminder or outgoing webhook."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark scheduled actions

A queue in the database: you register a handler and schedule actions; the cron route runs them. Retries, locking, timeouts and cleanup are built in. This surface is experimental. Do not use `setTimeout`, `setInterval`, a cron library or a new jobs table.

## Rules

- Nothing runs until something calls `GET /api/v1/cron/process` (or the worker runs, for its queues). Set this up, including in production.
- Project handlers are registered from a new file `lib/scheduled-actions/index.ts` that exports **both** `registerAllHandlers()` and `registerRecurringActions()`. The server calls them at start: nothing else to wire.
- Recurring intervals are only `'every-30-minutes'`, `'hourly'`, `'daily'`, `'weekly'`. No cron expressions (except in the worker).
- Handlers must be idempotent: they can run again after a failure or timeout.
- Fail by throwing. Returning means success.
- The payload is stored as JSON: pass ids and plain values, not secrets or objects.
- A handler has no session: database calls without a `userId` bypass RLS, so filter by the action's team yourself.

## Example

New file `lib/scheduled-actions/index.ts`:

```ts
import {
  registerScheduledAction,
  scheduleRecurringAction,
} from '@nextsparkjs/core/lib/scheduled-actions'
import { query } from '@nextsparkjs/core/lib/db'

export function registerAllHandlers(): void {
  registerScheduledAction(
    'projects:archive-stale',
    async () => {
      await query(
        `UPDATE "projects" SET status = 'archived'
         WHERE status = 'active' AND "updatedAt" < now() - interval '90 days'`
      )
    },
    { description: 'Archive projects untouched for 90 days', timeout: 60_000 }
  )
}

export async function registerRecurringActions(): Promise<void> {
  // Safe on every start: an identical pending recurring action is not duplicated
  await scheduleRecurringAction('projects:archive-stale', {}, 'daily')
}
```

## Schedule from your code

```ts
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'

export async function remindLater(projectId: string, teamId: string) {
  return scheduleAction(
    'projects:remind',
    { entityType: 'projects', entityId: projectId },
    { teamId, scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000), lockGroup: `project:${projectId}` }
  )
}
```

The handler receives `(payload, action, { signal })`; `action.teamId` is the team given here.

Options: `scheduledAt`, `teamId`, `maxRetries` (total attempts, default 3), `lockGroup` (one at a time per group), `recurrenceType` (`'fixed'` keeps the clock time, `'rolling'` counts from completion), `tx` (enqueue inside your transaction from `getServiceTransactionClient()`). `cancelScheduledAction(id)` cancels a pending one.

A payload with `entityType` and `entityId` is deduplicated: the same action type and entity within a few seconds (`scheduledActions.deduplication.windowSeconds`, default 5, `0` to disable) updates the pending one instead of adding another.

To react to entity changes, call `scheduleAction` from an `afterCreate`/`afterUpdate` hook of the entity. Sending outgoing webhooks is project code: there is no built-in handler.

## Retries, timeouts, leases

- A failed attempt is retried after 5 minutes times the attempt number, until `maxRetries`.
- The timeout is the handler's `timeout`, else `scheduledActions.defaultTimeout` (30 s). On timeout `signal` is aborted; pass it to `fetch` or check it, otherwise the work keeps running while the retry starts.
- An action whose process died stays `running` until its lease (timeout plus 30 s) expires, then it is retried.
- On serverless, keep a run shorter than the function limit: lower `batchSize`, split long work into several actions.

## Cron route

Set `CRON_SECRET` and call every minute, with `Authorization: Bearer <CRON_SECRET>` (what Vercel Cron sends) or `x-cron-secret`:

```bash
curl -H "x-cron-secret: $CRON_SECRET" http://localhost:3000/api/v1/cron/process
```

The response reports `processed`, `succeeded` and `failed`. It also deletes finished rows older than `retentionDays`.

Config, in `config/app.config.ts`: `scheduledActions: { enabled, batchSize, retentionDays, defaultTimeout, concurrencyLimit, requireRecurringSeed }`. With `enabled: false`, `scheduleAction` throws.

## Optional worker

On a host that keeps processes running (not serverless), `nextspark worker` runs queues with pg-boss on the same database. It needs `pg-boss` installed with pnpm and `jobs: { enabled: true, queues, schedules }` in the app config; queues use the same registered handlers. It does not replace the cron route for scheduled actions.

## Check

1. Start `pnpm dev`; the log shows the action registered.
2. Schedule one and call the cron route; `succeeded` is 1.
3. `/devtools/scheduled-actions` (developer role) lists each action, its attempts and error.

Docs: [overview](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/27-scheduled-actions/01-overview.md), [handlers](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/27-scheduled-actions/03-action-handlers.md), [worker](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/27-scheduled-actions/07-worker.md).
