---
title: Webhook Recipe
description: A recipe for delivering entity events to external webhooks with a scheduled-action handler you write in your project
---

# Webhook Recipe

> **This is a recipe, not a feature of core.** Core ships no `webhook:send` handler, no entity hooks that enqueue one, and nothing that reads `scheduledActions.webhooks` (the `webhooks` and `webhookUrl` config keys are typed but no core code reads them). The handlers core registers are `pattern:invalidate-cache`, `auth:security-notification` and `teams:purge-deleted`. Everything below is **project code**: a handler you add to your project that calls a webhook, plus the hooks and the config reading you write yourself. Copy what you need and adapt it.

This recipe shows how to deliver entity lifecycle events to external systems from a scheduled action, with several endpoints and pattern-based routing.

## How It Works

```
Entity Event ──▶ Hook ──▶ Schedule Action ──▶ Processor ──▶ Webhook Delivery
   (CRUD)     (trigger)  (webhook:send)      (cron)         (HTTP POST)
```

1. **Entity Event:** CRUD operation triggers an entity hook
2. **Hook Trigger:** Hook schedules a `webhook:send` action
3. **Pattern Matching:** System finds matching webhook endpoint
4. **Delivery:** Processor sends HTTP POST to endpoint URL

## Configuration

The `scheduledActions.webhooks` block below is read by the handler you write (see "Webhook Handler Implementation"), not by core.

### Multi-Endpoint Setup

```typescript
// app.config.ts
scheduledActions: {
  webhooks: {
    endpoints: {
      // Task events → Zapier
      tasks: {
        envVar: 'WEBHOOK_URL_TASKS',
        description: 'Task lifecycle notifications',
        patterns: ['task:created', 'task:updated', 'task:deleted'],
        enabled: true,
      },
      // Subscription events → Stripe/Analytics
      subscriptions: {
        envVar: 'WEBHOOK_URL_SUBSCRIPTIONS',
        description: 'Subscription lifecycle notifications',
        patterns: ['subscription:*'],
        enabled: true,
      },
      // Default catch-all (optional)
      default: {
        envVar: 'WEBHOOK_URL_DEFAULT',
        patterns: ['*:*'],
        enabled: false,
      },
    },
    defaultEndpoint: 'default',
  },
}
```

### Environment Variables

```env
# Task notifications (Zapier, n8n, custom)
WEBHOOK_URL_TASKS=https://hooks.zapier.com/hooks/catch/123456/abcdef

# Subscription events (payment processor)
WEBHOOK_URL_SUBSCRIPTIONS=https://your-server.com/webhooks/subscriptions

# Default fallback
WEBHOOK_URL_DEFAULT=https://your-server.com/webhooks/all
```

## Pattern Matching

### Pattern Syntax

| Pattern | Matches | Example Events |
|---------|---------|----------------|
| `task:created` | Exact match | `task:created` only |
| `task:*` | Any task event | `task:created`, `task:updated`, `task:deleted` |
| `*:created` | Any entity created | `task:created`, `client:created`, `project:created` |
| `*:*` | Everything | All events (catch-all) |

### Matching Order

The recipe handler below tries, in order: the endpoint named by `webhookKey`, then the endpoints in the order they are declared (the first enabled endpoint with a matching pattern wins, whatever its specificity), then `defaultEndpoint`. Declare specific endpoints before catch-alls:

```typescript
// Event: 'task:created'
endpoints: {
  specific: { patterns: ['task:created'] },  // ✅ Matched (declared first)
  tasks: { patterns: ['task:*'] },           // Not reached
  default: { patterns: ['*:*'] },            // Not reached
}
```

Change `findMatchingEndpoint` if you want another order.

### Explicit Routing

Override pattern matching with explicit `webhookKey`:

```typescript
await scheduleAction('webhook:send', {
  eventType: 'task:created',
  entityType: 'task',
  entityId: 'task-123',
  data: { title: 'New Task' },
  webhookKey: 'specific-endpoint'  // Force specific endpoint
})
```

## Webhook Payload

### Standard Format

```json
{
  "event": "task:created",
  "entity": "task",
  "entityId": "uuid-123",
  "teamId": "team-uuid",
  "data": {
    "id": "uuid-123",
    "title": "New Task",
    "status": "pending",
    "createdAt": "2024-01-15T10:30:00Z"
  },
  "timestamp": "2024-01-15T10:30:01Z"
}
```

### Field Description

| Field | Type | Description |
|-------|------|-------------|
| `event` | `string` | Event type (e.g., `task:created`) |
| `entity` | `string` | Entity type (e.g., `task`) |
| `entityId` | `string` | Entity UUID |
| `teamId` | `string \| null` | Team UUID (if applicable) |
| `data` | `object` | Entity data or event-specific payload |
| `timestamp` | `string` | ISO 8601 timestamp |

## Entity Hook Integration

These hooks are also yours to write; core registers none that enqueue webhooks.

Entity hooks receive `{ entityName, entityConfig, id?, data, changes?, userId, operation }`: on `created` the new row is in `data` (its id in `data.id`), on `updated` the id is in `id` and the row after the update in `data`, and on `deleted` only `id` is set.

### Webhook Scheduling

```typescript
// lib/scheduled-actions/entity-hooks.ts (call it from registerAllHandlers)
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'
import { addAction } from '@nextsparkjs/core/lib/plugins/hook-system'

type HookData = { id?: string; data?: Record<string, unknown>; changes?: Record<string, unknown> }

export function registerEntityWebhookHooks() {
  // Task created
  addAction('entity.tasks.created', async (hookData: HookData) => {
    const task = hookData.data ?? {}
    await scheduleAction('webhook:send', {
      eventType: 'task:created',
      entityType: 'task',
      entityId: task.id as string,
      data: task
    }, { teamId: task.teamId as string | undefined })
  })

  // Task updated
  addAction('entity.tasks.updated', async (hookData: HookData) => {
    const task = hookData.data ?? {}
    await scheduleAction('webhook:send', {
      eventType: 'task:updated',
      entityType: 'task',
      entityId: hookData.id as string,
      data: { ...task, changes: hookData.changes }
    }, { teamId: task.teamId as string | undefined })
  })

  // Task deleted
  addAction('entity.tasks.deleted', async (hookData: HookData) => {
    await scheduleAction('webhook:send', {
      eventType: 'task:deleted',
      entityType: 'task',
      entityId: hookData.id as string,
      data: { deletedAt: new Date().toISOString() }
    })
  })
}
```

`addAction` callbacks run after the write, so a failing `scheduleAction` here does not undo it. The hook system already catches and logs an error thrown by a callback and never returns it to the caller; catch it yourself only to recover or to log it your own way.

### Subscription Webhooks

`SubscriptionService` emits `subscription.created`, `subscription.updated` and `subscription.cancelled`. Each carries `{ id, data, ... }`; only `subscription.created` has `teamId` at the top level, so for the other two read the team from `hookData.data.teamId`:

```typescript
// lib/scheduled-actions/subscription-hooks.ts
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'
import { addAction } from '@nextsparkjs/core/lib/plugins/hook-system'

export function registerSubscriptionWebhooks() {
  addAction('subscription.created', async (hookData: Record<string, unknown>) => {
    const subscription = hookData.data as Record<string, unknown>
    await scheduleAction('webhook:send', {
      eventType: 'subscription:created',
      entityType: 'subscription',
      entityId: hookData.id as string,
      data: subscription,
      webhookKey: 'subscriptions'
    }, { teamId: hookData.teamId as string | undefined })
  })
}
```

## Webhook Handler Implementation

### Handler (project code)

Put this in your project and register it with your other handlers; core does not include it.

```typescript
// your project, e.g. lib/scheduled-actions/webhook.ts
import { registerScheduledAction } from '@nextsparkjs/core/lib/scheduled-actions'
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config/config-sync'

interface WebhookPayload {
  eventType: string
  entityType: string
  entityId: string
  data: unknown
  webhookKey?: string
}

export function registerWebhookHandler() {
  registerScheduledAction('webhook:send', async (payload, action, { signal }) => {
    const { eventType, entityType, entityId, data, webhookKey } = payload as WebhookPayload

    // Find matching endpoint
    const endpoint = findMatchingEndpoint(eventType, webhookKey)

    if (!endpoint) {
      throw new Error(`No webhook endpoint found for event: ${eventType}`)
    }

    // Get URL from environment
    const url = process.env[endpoint.envVar]

    if (!url) {
      throw new Error(`Webhook URL not configured: ${endpoint.envVar}`)
    }

    // Send webhook. Passing the signal aborts the local wait when the action times out (best effort):
    // a request the receiver already got is not revoked, so a retry can deliver the event again.
    // The Idempotency-Key below stays the same across retries; the receiver must deduplicate on it.
    const response = await fetch(url, {
      signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ScheduledActions-Webhook/1.0',
        'Idempotency-Key': action.retryOf ?? action.id
      },
      body: JSON.stringify({
        event: eventType,
        entity: entityType,
        entityId,
        data,
        timestamp: new Date().toISOString()
      })
    })

    if (!response.ok) {
      throw new Error(`Webhook failed: ${response.status} ${response.statusText} (endpoint: ${endpoint.envVar})`)
    }

    console.log(`[ScheduledActions] Webhook sent: ${response.status} ${response.statusText}`)
  }, { description: 'Send webhook notification', timeout: 15000 })
}

function findMatchingEndpoint(eventType: string, webhookKey?: string) {
  const webhooksConfig = APP_CONFIG_MERGED.scheduledActions?.webhooks

  if (!webhooksConfig?.endpoints) return null

  // Explicit key override
  if (webhookKey && webhooksConfig.endpoints[webhookKey]?.enabled) {
    return webhooksConfig.endpoints[webhookKey]
  }

  // Pattern matching
  for (const [key, endpoint] of Object.entries(webhooksConfig.endpoints)) {
    if (!endpoint.enabled) continue

    for (const pattern of endpoint.patterns || []) {
      if (matchPattern(pattern, eventType)) {
        return endpoint
      }
    }
  }

  // Fallback to default
  const defaultKey = webhooksConfig.defaultEndpoint
  if (defaultKey && webhooksConfig.endpoints[defaultKey]?.enabled) {
    return webhooksConfig.endpoints[defaultKey]
  }

  return null
}

function matchPattern(pattern: string, event: string): boolean {
  const [patternEntity, patternEvent] = pattern.split(':')
  const [eventEntity, eventType] = event.split(':')

  const entityMatch = patternEntity === '*' || patternEntity === eventEntity
  const eventMatch = patternEvent === '*' || patternEvent === eventType

  return entityMatch && eventMatch
}
```

## Debugging Webhooks

### DevTools UI

Access the Scheduled Actions DevTools at `/devtools/scheduled-actions`:

- View pending/completed/failed actions
- Inspect webhook payloads
- See error messages
- Manually retry failed actions

### API Debugging

```bash
# List pending webhook actions (an API key with the admin:devtools scope, of a developer)
curl "http://localhost:3000/api/v1/devtools/scheduled-actions?status=pending&action_type=webhook:send" \
  -H "x-api-key: YOUR_API_KEY"

# Run one pending action now
curl -X POST "http://localhost:3000/api/v1/devtools/scheduled-actions/run" \
  -H "x-api-key: YOUR_API_KEY" -H "Content-Type: application/json" \
  -d '{"actionId": "ACTION_ID"}'
```

There is no endpoint for a single action; the list returns each action's payload and error message. See [DevTools Endpoints](./05-api-reference.md#devtools-endpoints).

### Console Logs

```
[ScheduledActions] Scheduled action 'webhook:send' with ID: abc-123
[ScheduledActions] Executing action abc-123 (webhook:send)
[ScheduledActions] Webhook sent: 200 OK
[ScheduledActions] Action abc-123 completed in 412ms
```

## Error Handling

### Common Errors

| Error | Cause | Solution |
|-------|-------|----------|
| `No webhook endpoint found` | No pattern matches event | Add pattern to endpoint config |
| `Webhook URL not configured` | Missing env variable | Set `WEBHOOK_URL_*` in `.env` |
| `Action webhook:send exceeded timeout of 15000ms` | Endpoint too slow | Raise the handler's `timeout` or speed up the endpoint |
| `4xx/5xx` | Endpoint error | Check endpoint logs |

### Retry Behavior

Failed webhooks are automatically retried based on the action's `maxRetries` setting (default: 3) with linear backoff:

```text
Attempt 1: immediate
Attempt 2: +5 minutes
Attempt 3: +10 minutes
After max retries: marked as 'failed' with errorMessage
```

To manually retry after all retries are exhausted:

1. Fix the underlying issue (endpoint, URL, etc.)
2. Use DevTools to manually retry
3. Or create a new action programmatically

## Security Considerations

### Webhook Signatures

For production, add signature verification:

```typescript
// Generate signature
const signature = crypto
  .createHmac('sha256', WEBHOOK_SECRET)
  .update(JSON.stringify(payload))
  .digest('hex')

// Send with signature header
headers: {
  'X-Webhook-Signature': `sha256=${signature}`
}
```

### URL Validation

Only allow HTTPS URLs in production:

```typescript
if (process.env.NODE_ENV === 'production' && !url.startsWith('https://')) {
  throw new Error('Webhook URLs must use HTTPS in production')
}
```

## Best Practices

### 1. Use Descriptive Event Names

```typescript
// ✅ Good - clear and consistent
'task:created', 'task:updated', 'task:deleted'
'subscription:renewed', 'subscription:cancelled'

// ❌ Bad - inconsistent naming
'taskCreated', 'task_update', 'deleteTask'
```

### 2. Include Relevant Data Only

```typescript
// ✅ Include what receivers need
data: {
  id: task.id,
  title: task.title,
  status: task.status,
  dueDate: task.dueDate
}

// ❌ Don't dump entire objects
data: task  // May include sensitive fields
```

### 3. Handle Endpoint Failures Gracefully

```typescript
// Check if webhook is critical
if (endpoint.critical && !response.ok) {
  // Log alert, notify admin
  await notifyAdmin(`Critical webhook failed: ${endpoint.envVar}`)
}
```

## Related Documentation

- [Overview](./01-overview.md) - System introduction
- [Configuration](./02-configuration.md) - Config options
- [Deduplication](./06-deduplication.md) - Prevent duplicate webhooks
- [Entity Hooks](../04-entities/08-hooks-and-lifecycle.md) - Entity lifecycle

---

**Last Updated**: 2026-02-06
**Version**: 2.0.0
**Status**: Complete
