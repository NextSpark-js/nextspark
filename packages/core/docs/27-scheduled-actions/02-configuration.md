---
title: Configuration
description: Scheduled Actions configuration options in app.config.ts
---

# Scheduled Actions Configuration

All Scheduled Actions settings are configured in `app.config.ts` under the `scheduledActions` key.

## Full Configuration Example

```typescript
// config/app.config.ts
export const APP_CONFIG_OVERRIDES = {
  scheduledActions: {
    // Enable/disable the entire system
    enabled: true,

    // Retention period for completed/failed actions (days)
    retentionDays: 7,

    // Maximum actions to process per cron run
    batchSize: 10,

    // Default timeout per action (milliseconds)
    defaultTimeout: 30000,

    // Concurrent action execution limit
    // 1 = sequential (safe default), >1 = parallel processing
    concurrencyLimit: 1,

    // Time-window deduplication settings
    deduplication: {
      windowSeconds: 5,
    },
  },
}
```

Core reads only the keys in this example (and `requireRecurringSeed`, below). The `webhooks` and `webhookUrl` keys exist in the type, but no core code reads them; see [Webhook Settings Are Project Code](#webhook-settings-are-project-code).

## Configuration Options

### Basic Settings

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `true` | `false` switches the system off: `scheduleAction` and `scheduleRecurringAction` throw, `processPendingActions` returns `processed: 0` without a database call, the server registers no handlers and seeds no recurring actions, `/api/v1/cron/process` answers 200 with `processed: 0`, and the DevTools Run route answers 409 `SCHEDULED_ACTIONS_DISABLED`. Core's security emails (new device, password and email changed) are not queued; sign-ins are still recorded in the login history |
| `retentionDays` | `number` | `7` | Days to keep completed/failed actions; the cron route's cleanup deletes older ones |
| `batchSize` | `number` | `10` | Maximum actions processed per cron invocation |
| `defaultTimeout` | `number` | `30000` | Timeout per action in milliseconds |
| `concurrencyLimit` | `number` | `1` | Max parallel action executions (1 = sequential) |
| `requireRecurringSeed` | `boolean` | `false` | Wait at server start for the recurring actions to be seeded, and stop the server when that fails (see below) |

### Requiring the Recurring Actions at Startup

By default the server starts without waiting for the recurring actions to be seeded: `register()` starts the seed in the background, a failure is logged as `[Instrumentation] ⚠️ Failed to seed recurring actions: <message>`, and the next start seeds again. A project whose work depends on those actions (a token refresh, a cleanup job) can make that failure stop the start instead:

```typescript
// config/app.config.ts
export const APP_CONFIG_OVERRIDES = {
  scheduledActions: {
    requireRecurringSeed: true,
  },
}
```

With it, `register()` waits for the seed (the server answers no request until it ends) and, when the seed fails, logs `[Instrumentation] Failed to seed recurring actions: <message>. scheduledActions.requireRecurringSeed is set: the server will not start.` and exits with code 1, so the platform's restart policy and alerts see it. `next build` is never held or stopped by it.

> **Serverless:** every instance runs `register()` when it starts, so with this option every cold start waits for the seed, and a database that is down when an instance starts takes that instance down. Leave it off where instances start often and the database may be unreachable for a moment.

The option is read by the facade (`export { register } from '@nextsparkjs/core/instrumentation'`): a project does not need its own `instrumentation.ts` to await the seed.

### Deduplication Settings

Time-window deduplication prevents duplicate scheduled actions within a configurable window. When a duplicate is detected, the existing action's payload is automatically updated with the new data.

```typescript
deduplication: {
  windowSeconds: 5,   // Time window in seconds (0 to disable)
}
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `windowSeconds` | `number` | `5` | Seconds to look back for duplicates. Set to 0 to disable deduplication. |

**Behavior:**
- `windowSeconds > 0`: Duplicates within window update the existing action's payload
- `windowSeconds = 0`: Deduplication disabled (all actions created)

**Deduplication key:** `actionType + entityId + entityType` (from payload), against `pending` actions created within the window. Only a payload with both `entityType` and `entityId` is deduplicated; recurring actions (see [Recurring Actions](./06-deduplication.md#recurring-actions)) and DevTools retries are not.

See [Deduplication](./06-deduplication.md) for detailed usage.

### Webhook Settings Are Project Code

Core ships no `webhook:send` handler and reads neither `scheduledActions.webhooks` nor `scheduledActions.webhookUrl`. The types accept both keys, so a project can keep its own webhook routing in `app.config.ts` next to the core settings, but they only take effect if a handler written in the project reads them. The [Webhook recipe](./04-webhooks.md) shows such a handler, the shape of its `webhooks` block, the pattern syntax it matches and the `WEBHOOK_URL_*` environment variables it reads.

## Environment Variables

### Cron Authentication

```env
# Required for /api/v1/cron/process endpoint
CRON_SECRET=your-secure-random-string
```

## Type Definitions

The configuration types are defined in `core/lib/config/types.ts`:

```typescript
export interface ScheduledActionsConfig {
  enabled: boolean
  retentionDays: number
  batchSize: number
  defaultTimeout: number
  concurrencyLimit?: number
  requireRecurringSeed?: boolean
  webhookUrl?: string        // @deprecated; not read by core (project recipe only)
  webhooks?: WebhooksConfig  // not read by core (project recipe only)
  deduplication?: {
    windowSeconds: number
  }
}
```

`WebhooksConfig` and `WebhookEndpointConfig` are defined in the same file; see the [Webhook recipe](./04-webhooks.md) for how a project handler uses them.

## Accessing Configuration

Configuration is accessed via `APP_CONFIG_MERGED`:

```typescript
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config/config-sync'

// Check if enabled
if (APP_CONFIG_MERGED.scheduledActions?.enabled) {
  // System is enabled
}

// Get batch size
const batchSize = APP_CONFIG_MERGED.scheduledActions?.batchSize ?? 10

// Get deduplication settings
const dedupeWindow = APP_CONFIG_MERGED.scheduledActions?.deduplication?.windowSeconds ?? 5
```

## Best Practices

### 1. Set Appropriate Timeouts

```typescript
// For quick HTTP calls
defaultTimeout: 10000  // 10 seconds

// For slow external APIs
defaultTimeout: 60000  // 60 seconds (max recommended)
```

### 2. Configure Retention Based on Compliance

```typescript
// Standard retention
retentionDays: 7

// Compliance requirements
retentionDays: 30  // Keep for audit trail

// Minimal footprint
retentionDays: 1   // Clean up quickly
```

## Related Documentation

- [Overview](./01-overview.md) - System introduction
- [Webhook recipe](./04-webhooks.md) - Project code that delivers events to webhooks (not part of core)
- [Deduplication](./06-deduplication.md) - Deduplication system

---

**Last Updated**: 2026-02-06
**Version**: 2.0.0
**Status**: Complete
