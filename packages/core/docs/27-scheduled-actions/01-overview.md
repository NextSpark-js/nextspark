---
title: Scheduled Actions Overview
description: Background task processing system for deferred, recurring, and lock-group-based operations
---

# Scheduled Actions System

> **Experimental:** Scheduled actions are not part of the stable 1.0 surface and may change without a deprecation period. See [Stability](../22-stability-and-support/01-stability.md).

The Scheduled Actions system provides a robust infrastructure for scheduling, processing, and managing background tasks. It supports one-time actions, recurring jobs with fixed or rolling recurrence, lock-group-based sequential execution, time-window deduplication with advisory locks, and configurable retries with linear backoff.

## Core Concepts

### What Are Scheduled Actions?

Scheduled Actions are database-backed tasks that execute asynchronously via an external cron trigger. They're ideal for:

- **Content Publishing:** Publish content to social media at scheduled times
- **Token Refresh:** Proactively refresh OAuth tokens before they expire
- **Webhook Delivery:** Send notifications to external systems on entity events (with a handler you write in the project; see the [Webhook recipe](./04-webhooks.md))
- **Billing Operations:** Process subscription renewals, trial expirations
- **Data Processing:** Batch operations, cleanup tasks

### Architecture Overview

```text
+-------------------+          +----------------------------+
|  Entity Hooks     |          |     Cron Endpoint          |
|  (content status  +--------->|  1. check CRON_SECRET      |
|   changes)        | creates  |  2. processPendingActions() |
|                   | actions  |  3. cleanupOldActions()     |
+-------------------+          +-------------+--------------+
                                             |
                                    External Cron (1 min)
                                    x-cron-secret header
                                             |
                                             v
                               +----------------------------+
                               |      Processor             |
                               |  - Recover expired leases  |
                               |  - Claim pending (atomic)  |
                               |  - Lock group enforcement  |
                               |  - Execute with timeout    |
                               |  - Retry / mark failed     |
                               |  - Reschedule recurring    |
                               +----------------------------+
                                             |
                                             v
                               +----------------------------+
                               |    Handler Registry        |
                               |  (in-memory Map)           |
                               +----------------------------+
```

### Module Architecture (6 Modules)

| Module | File | Responsibility |
|--------|------|----------------|
| **Types** | `types.ts` | Type definitions (`ScheduledAction`, `ScheduleOptions`, `ProcessResult`, `RecurrenceType`) |
| **Registry** | `registry.ts` | In-memory Map of action handlers. Register/lookup by action type |
| **Scheduler** | `scheduler.ts` | Create actions in DB with deduplication via PostgreSQL advisory locks |
| **Processor** | `processor.ts` | Recover expired leases, claim pending actions atomically, execute handlers with a timeout, manage retries, lock groups and recurring |
| **Cleanup** | `cleanup.ts` | Delete old completed/failed actions based on retention policy |
| **Initializer** | `initializer.ts` | Load theme handlers from auto-generated `SCHEDULED_ACTIONS_REGISTRY` on startup |

### Why External Cron?

Unlike in-process job queues, Scheduled Actions use an external cron trigger because:

- **Serverless Compatible:** Works with Vercel, Cloudflare Workers
- **No Long-Running Process:** No worker dyno needed
- **Stateless:** Each invocation is independent
- **Scalable:** Can handle varying loads
- **Recoverable:** Pending actions survive restarts

On a host that keeps processes running you can instead run the optional pg-boss worker as a second process; see [Worker (pg-boss)](./07-worker.md).

### Housekeeping That Is Not a Scheduled Action

Not every periodic cleanup in core goes through this system. The purge of what MCP browser sign-in leaves behind
(expired access and refresh tokens, client assertions, team selections, old revocations, retired signing keys) is
not a scheduled action and needs neither the cron endpoint nor the worker: `purgeExpiredOAuthIfDue()` in
`lib/mcp/oauth/purge` runs where tokens are issued, at most once an hour per process, removes at most 2000 rows of
each kind per run (`FOR UPDATE SKIP LOCKED`, so several instances do not wait for each other) and never fails the
token being issued. The signing keys of that feature also rotate on their own, every 30 days. There is nothing to
register or schedule for either. See
[MCP Browser Sign-In Deployment](../14-deployment/12-mcp-browser-sign-in.md#operations).

## Database Schema

The `scheduled_actions` table stores all scheduled tasks:

```sql
CREATE TABLE "scheduled_actions" (
  id                  TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "teamId"            TEXT REFERENCES "teams"(id) ON DELETE CASCADE,
  "actionType"        TEXT NOT NULL,
  status              scheduled_action_status NOT NULL DEFAULT 'pending',
  payload             JSONB DEFAULT '{}'::jsonb,
  "scheduledAt"       TIMESTAMPTZ NOT NULL,
  "startedAt"         TIMESTAMPTZ,
  "completedAt"       TIMESTAMPTZ,
  "errorMessage"      TEXT,
  attempts            INTEGER NOT NULL DEFAULT 0,
  "maxRetries"        INTEGER NOT NULL DEFAULT 3,
  "recurringInterval" TEXT,
  "recurrenceType"    TEXT,
  "lockGroup"         TEXT,
  "leaseExpiresAt"    TIMESTAMPTZ,
  "createdAt"         TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"         TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Key columns:

| Column | Description |
|--------|-------------|
| `attempts` | Number of execution attempts so far |
| `maxRetries` | Total attempts allowed before marking as failed (default: 3) |
| `recurrenceType` | `'fixed'` (maintain schedule times) or `'rolling'` (interval from completion) |
| `lockGroup` | Actions with same lockGroup execute sequentially |
| `leaseExpiresAt` | When a `running` action is presumed dead: set when the action is claimed, to its timeout plus a 30 s margin |

### Status Lifecycle

```text
  PENDING -----> RUNNING -----> COMPLETED
     ^              |                |
     |              v                v
     +--- RETRY  FAILED     (reschedule if
     (linear           |       recurring)
      backoff)         |
                       v
                [End of life]
```

Status values: `pending`, `running`, `completed`, `failed`

## Key Features

### 1. One-Time Actions

Schedule an action to execute once at a specific time:

```typescript
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'

await scheduleAction('content:publish', {
  contentId: 'content-123',
  entityId: 'content-123',
  entityType: 'contents'
}, {
  scheduledAt: new Date('2026-03-01T10:00:00Z'),
  teamId: 'team-456',
  lockGroup: 'content:content-123',
  maxRetries: 1
})
```

### 2. Recurring Actions

Schedule actions that repeat on a pattern:

```typescript
import { scheduleRecurringAction } from '@nextsparkjs/core/lib/scheduled-actions'

await scheduleRecurringAction('social:refresh-tokens', {}, 'every-30-minutes', {
  recurrenceType: 'rolling'
})
```

Registering is idempotent: if a `pending` row with the same `actionType`, `teamId` and payload exists, nothing is inserted, so a theme can call it on every cold start without checking the table first.

Supported intervals:
- `every-30-minutes` - Every 30 minutes
- `hourly` - Every hour
- `daily` - Every day
- `weekly` - Every week

Nothing else is accepted, and there are no cron expressions: `scheduleRecurringAction` (and `scheduleAction` with `recurringInterval`) throws on any other value. A row already stored with an unsupported interval is not run: the processor marks it `failed`, without retrying, and names the interval in `errorMessage`.

Recurrence types:
- `fixed` (default) - Next run calculated from `scheduledAt` to prevent drift
- `rolling` - Next run calculated from actual completion time

### 3. Lock Groups

Control parallel execution per resource:

```typescript
// These run sequentially (same lockGroup)
await scheduleAction('content:publish', payload1, { lockGroup: 'content:123' })
await scheduleAction('content:publish', payload2, { lockGroup: 'content:123' })

// This runs in parallel (different lockGroup)
await scheduleAction('content:publish', payload3, { lockGroup: 'content:456' })

// This runs in parallel with everything (no lockGroup)
await scheduleAction('email:send', payload4)
```

A run claims its actions in one statement (`UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING *`), so two runs that overlap (a cron run that lasts more than a minute, the DevTools Run button during a cron run, several instances) never execute the same action. Of a lockGroup's due actions only the oldest is claimed, and a group that has an action `running` is skipped, so a group never has two actions running at once, across runs too.

### Recovery of Running Actions

If the process dies mid-handler (a serverless timeout, a deploy, a crash), the action stays `running`. The claim stores a lease in `leaseExpiresAt`: its claim time plus the timeout in force then (handler timeout, else `defaultTimeout`) plus a 30 second margin. At the start of every run, the processor takes the `running` actions whose lease has passed and returns them to `pending` (due now) if they have attempts left (`attempts < maxRetries`) or marks them `failed`. The lease is stored, never recomputed from the registered handlers, so a rolling deploy that changes or removes a handler's timeout does not expire an action an older instance is still running. A `running` action with no lease (claimed before migration `053`) expires at `startedAt` + `defaultTimeout` + the margin.

### 4. Retry with Linear Backoff

Failed actions are automatically retried based on `maxRetries`:

```text
maxRetries = 3 (default), three attempts in total:
  Attempt 1: immediate
  Attempt 2: +5 minutes
  Attempt 3: +10 minutes
  After 3rd failure: marked as 'failed'

Backoff formula: attempts * 5 minutes
```

### 5. Time-Window Deduplication

Prevent duplicate actions within a configurable time window using PostgreSQL advisory locks:

```typescript
scheduledActions: {
  deduplication: {
    windowSeconds: 5,   // Duplicates within 5 seconds update existing action
  }
}
```

See [Deduplication](./06-deduplication.md) for details.

### 6. Configurable Timeout

Each handler can define its own timeout:

```typescript
registerScheduledAction('content:publish', handler, {
  timeout: 60000  // 60 seconds
})
```

Priority: handler timeout > config `defaultTimeout` > 30000ms fallback.

On timeout the handler's `AbortSignal` (third argument) is aborted. Aborting is cooperative: see [Action Handlers](./03-action-handlers.md#automatic-timeout-protection).

## Core/Theme Separation

| Layer | Location | Responsibility |
|-------|----------|----------------|
| **Core** | `core/lib/scheduled-actions/` | Infrastructure (processor, scheduler, registry, initializer) |
| **Theme** | `lib/scheduled-actions/` | Handlers, entity hooks, recurring action registration |

**Core provides:** Database schema, scheduler functions, processor logic, action registry, type definitions, initializer.

**Theme provides:** Action handler implementations, entity hook integrations, recurring action definitions, custom action types.

## Registry System

The Scheduled Actions system uses an auto-generated registry (`SCHEDULED_ACTIONS_REGISTRY`) that maps themes to their handler registration modules:

```typescript
// .nextspark/registries/scheduled-actions-registry.ts (AUTO-GENERATED)
import * as myThemeScheduledActions from '@/lib/scheduled-actions'

export const SCHEDULED_ACTIONS_REGISTRY: Record<string, ScheduledActionsModule> = {
  'my-theme': {
    registerAllHandlers: myThemeScheduledActions.registerAllHandlers,
    registerRecurringActions: myThemeScheduledActions.registerRecurringActions,
  }
}
```

### Initialization Flow

```text
Server Start
    |
    v
instrumentation.ts::register()
    |
    +-- initializeScheduledActions()
    |   |
    |   +-- Guard: Skip if already initialized
    |   |
    |   +-- registerCoreHandlers()  (auth:security-notification, pattern:invalidate-cache, teams:purge-deleted)
    |   |
    |   +-- SCHEDULED_ACTIONS_REGISTRY[themeName].registerAllHandlers()
    |       |
    |       +-- registerContentPublishHandler()
    |       +-- registerTokenRefreshHandler()
    |       +-- registerContentHooks()
    |
    +-- initializeRecurringActions()   (started, not awaited: register() does not wait for it,
        |                                unless scheduledActions.requireRecurringSeed is set; see Configuration)
        |
        +-- Guard: Skip if already initialized
        |
        +-- SCHEDULED_ACTIONS_REGISTRY[themeName].registerRecurringActions()
            |
            +-- scheduleRecurringAction() skips a row that already exists in the DB
```

The cron endpoint does not initialize anything. The processor registers the core handlers itself before it runs an action, so core action types work in any server instance; your handlers come from `instrumentation.ts`, which runs when each server instance starts.

## Quick Start

### 1. Schedule an Action

```typescript
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'

const actionId = await scheduleAction('my:action', {
  key: 'value'
}, {
  scheduledAt: new Date(Date.now() + 3600000),
  maxRetries: 3
})
```

### 2. Create a Handler

```typescript
import { registerScheduledAction } from '@nextsparkjs/core/lib/scheduled-actions'

registerScheduledAction('my:action', async (payload, action) => {
  // Your logic here. Throw to fail, return to succeed.
  console.log('Processing:', payload)
}, {
  description: 'My custom action',
  timeout: 30000
})
```

### 3. Trigger Processing

```bash
curl -s "https://yourapp.com/api/v1/cron/process" \
  -H "x-cron-secret: YOUR_CRON_SECRET"
```

## DevTools Monitoring

Navigate to **DevTools > Scheduled Actions** (`/devtools/scheduled-actions`) to:

- View all actions with status, attempts, timing, lock group
- Filter by status and action type
- Expand rows to see payload data and error messages
- Manually execute pending actions or retry failed ones

## Next Steps

- [Configuration](./02-configuration.md) - Full configuration options
- [Action Handlers](./03-action-handlers.md) - Creating custom handlers
- [Webhook recipe](./04-webhooks.md) - Project code that delivers events to webhooks (not part of core)
- [API Reference](./05-api-reference.md) - Endpoint documentation
- [Deduplication](./06-deduplication.md) - Time-window deduplication

## Related Documentation

- [API Authentication](../05-api/02-authentication.md) - Dual auth pattern
- [Entity Hooks](../04-entities/08-hooks-and-lifecycle.md) - Entity lifecycle events

---

**Last Updated**: 2026-02-06
**Version**: 2.0.0
**Status**: Complete
