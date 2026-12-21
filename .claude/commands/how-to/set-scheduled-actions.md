# /how-to:set-scheduled-actions

Interactive guide to configure background tasks and scheduled actions in NextSpark.

---

## Required Skills

Before executing, these skills provide deeper context:
- `.claude/skills/scheduled-actions/SKILL.md` - Background task processing patterns

---

## Syntax

```
/how-to:set-scheduled-actions
```

---

## Behavior

Guides the user through creating scheduled actions: a handler, scheduling one-time and recurring actions, the cron trigger, and monitoring. Webhooks are covered as a project recipe (core ships no webhook handler).

---

## Tutorial Structure

```
STEPS OVERVIEW (5 steps)

Step 1: Understanding Scheduled Actions
        └── How background tasks work

Step 2: Create an Action Handler
        └── Define the task logic

Step 3: Schedule the Action
        └── One-time or recurring

Step 4: Configure the Cron Trigger
        └── GET /api/v1/cron/process with CRON_SECRET (+ optional webhook recipe)

Step 5: Monitor and Debug
        └── DevTools, logs and execution status
```

---

## Step 1: Understanding Scheduled Actions

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📚 HOW TO: SET SCHEDULED ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

STEP 1 OF 5: Understanding Scheduled Actions

Scheduled Actions run tasks outside the request:

┌─────────────────────────────────────────────┐
│  SCHEDULED ACTIONS SYSTEM                   │
│  ─────────────────────────────────────────  │
│                                             │
│  • One-time actions (now or at a time)      │
│  • Recurring actions (every-30-minutes,     │
│    hourly, daily, weekly)                   │
│  • Lock groups (one at a time per resource) │
│  • Retries with linear backoff              │
│                                             │
└─────────────────────────────────────────────┘

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📂 Architecture:

```
scheduleAction()  ──→  scheduled_actions table (pending)
                                │
External cron, every minute     │
GET /api/v1/cron/process  ──→  processPendingActions()
  (CRON_SECRET)                 ├── recover rows left running past their lease
                                ├── claim due rows atomically (→ running)
                                ├── run the registered handler (with timeout)
                                └── completed / retry / failed, reschedule recurring

Handlers: registerScheduledAction() in the project's lib/scheduled-actions/
```

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Use Cases:

• Send reminder emails
• Clean up expired data
• Generate reports
• Sync with external services
• Deliver webhooks (project recipe)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 2 (Create Handler)
[2] How does the claim / lock group work?
[3] Show me the database schema
```

---

## Step 2: Create an Action Handler

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 2 OF 5: Create an Action Handler
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Create the handler in the project (not in core):

```typescript
// lib/scheduled-actions/send-reminder-email.ts
import * as z from 'zod'
import { registerScheduledAction } from '@nextsparkjs/core/lib/scheduled-actions'

const PayloadSchema = z.object({
  userId: z.string(),
  taskId: z.string(),
})

export function registerSendReminderEmail() {
  registerScheduledAction('task:send-reminder', async (payload, action, { signal }) => {
    // Throwing fails the attempt; the processor retries it (attempts < maxRetries)
    const { userId, taskId } = PayloadSchema.parse(payload)

    const user = await getUser(userId)            // your lookup
    if (!user?.email) {
      // Nothing to retry: return (counts as success) and log why
      console.warn(`[task:send-reminder] ${action.id}: user ${userId} has no email`)
      return
    }

    await sendReminder(user.email, taskId, { signal }) // throw on failure, honour signal

    // Return nothing on success. A returned { success: false } would still mark it completed.
  }, {
    description: 'Send a task reminder email',
    timeout: 20000, // ms; on timeout `signal` is aborted and the attempt fails
  })
}
```

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Handler Rules:

• Signature: (payload, action, { signal }) => Promise<void>
• Success: return nothing
• Failure: throw. Do not catch and return an error object
• Timeout: `signal` is aborted; pass it to fetch or check signal.aborted
• Retries: attempts * 5 minutes; maxRetries = total attempts (default 3)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

2️⃣  Register the handler:

```typescript
// lib/scheduled-actions/index.ts
import { registerSendReminderEmail } from './send-reminder-email'

export function registerAllHandlers(): void {
  registerSendReminderEmail()
}

export async function registerRecurringActions(): Promise<void> {
  // recurring actions go here (Step 3)
}
```

Then rebuild the registry (`pnpm build:registries`, or `pnpm exec nextspark prepare`
in a generated project) and restart: core's instrumentation registers the handlers
at server start.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 3 (Schedule Action)
[2] Show me more handler examples
[3] How do I handle errors?
```

---

## Step 3: Schedule the Action

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 3 OF 5: Schedule the Action
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

```typescript
import {
  scheduleAction,
  scheduleRecurringAction,
  cancelScheduledAction,
} from '@nextsparkjs/core/lib/scheduled-actions'

// 1. One-time action: scheduleAction(actionType, payload, options?)
const actionId = await scheduleAction('task:send-reminder', {
  userId: task.assignedTo,
  taskId: task.id,
}, {
  scheduledAt: reminderDate,      // default: now
  teamId,
  maxRetries: 3,                  // total attempts
  lockGroup: `task:${task.id}`,   // optional: never two at once for this task
})

// 2. Recurring action (put it in registerRecurringActions(); idempotent)
await scheduleRecurringAction('sessions:cleanup', {}, 'daily', {
  scheduledAt: new Date('2026-01-15T02:00:00Z'), // first run; then every 24 hours
})

// 3. Cancel a pending action (marks it failed)
await cancelScheduledAction(actionId)
```

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Supported recurring intervals:

```
'every-30-minutes' | 'hourly' | 'daily' | 'weekly'
```

Any other value (including cron expressions such as '0 * * * *') throws.
recurrenceType: 'fixed' (default, keeps the schedule) or 'rolling' (interval
from completion).

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Good to know:

• scheduleAction throws when scheduledActions.enabled is false
• A payload with entityId is deduplicated: within deduplication.windowSeconds
  (default 5) a repeat for the same actionType + entityId + entityType
  updates the pending row's payload instead of adding a row
• To commit the action with your own write, pass a service transaction:
  scheduleAction(type, payload, { tx }) with tx = await getServiceTransactionClient()

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 4 (Cron Trigger)
[2] How do lock groups work?
[3] Show me the database schema
```

---

## Step 4: Configure the Cron Trigger

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 4 OF 5: Configure the Cron Trigger
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Core already ships the endpoint: GET /api/v1/cron/process. You only set the
secret and call it every minute. It processes up to scheduledActions.batchSize
actions, then deletes completed/failed rows older than retentionDays.

📋 Environment Variable:

```env
CRON_SECRET=your-secure-random-string
```

The endpoint accepts `Authorization: Bearer <CRON_SECRET>` or
`x-cron-secret: <CRON_SECRET>`. Without CRON_SECRET it answers 500
CRON_SECRET_NOT_CONFIGURED; a wrong secret gets 401 INVALID_CRON_SECRET.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Option 1: Vercel Cron** (sends the Bearer header itself when CRON_SECRET is set)

```json
// vercel.json
{
  "crons": [
    { "path": "/api/v1/cron/process", "schedule": "* * * * *" }
  ]
}
```

**Option 2: External cron service (cron-job.org)**

URL: `https://your-domain.com/api/v1/cron/process`
Method: GET
Headers: `x-cron-secret: YOUR_CRON_SECRET`
Schedule: Every minute

**Option 3: Long-running host:** the optional pg-boss worker
(`nextspark worker`, see docs/27-scheduled-actions/07-worker.md).

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Manual Trigger (development):

```bash
curl "http://localhost:3000/api/v1/cron/process" \
  -H "x-cron-secret: $CRON_SECRET"
```

Response: { success, data: { processing: { processed, succeeded, failed,
errors }, cleanup: { deletedCount }, executionTime } }

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Webhooks (project recipe):

Core has no webhook handler and does not read scheduledActions.webhooks. To
send webhooks, the project registers its own 'webhook:send' handler (throwing
on a non-2xx response), enqueues it from entity hooks with addAction(), and
keeps the endpoint URLs in env vars. Copy it from
packages/core/docs/27-scheduled-actions/04-webhooks.md or
apps/dev/lib/scheduled-actions/webhook.ts.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 5 (Monitor)
[2] Walk me through the webhook recipe
[3] Show me Vercel cron setup
```

---

## Step 5: Monitor and Debug

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 5 OF 5: Monitor and Debug
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 DevTools page: `/devtools/scheduled-actions` (developer role)

• View actions with status, attempts, timing, lock group
• Filter by status and action type
• Expand rows for payload and error message
• Run a pending action now, retry a failed one

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 DevTools API (developer role, by session or by an API key with admin:devtools):

```bash
# List (query: status, action_type, page, limit)
curl "http://localhost:3000/api/v1/devtools/scheduled-actions?status=failed&action_type=task:send-reminder" \
  -H "Authorization: Bearer YOUR_API_KEY"

# Retry a failed action (creates a new pending row)
curl -X POST "http://localhost:3000/api/v1/devtools/scheduled-actions" \
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \
  -d '{"actionId": "ACTION_ID"}'

# Run a pending action now
curl -X POST "http://localhost:3000/api/v1/devtools/scheduled-actions/run" \
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \
  -d '{"actionId": "ACTION_ID"}'
```

Run answers 409 SCHEDULED_ACTIONS_DISABLED when scheduledActions.enabled is
false, and 409 ACTION_NOT_CLAIMABLE when another run took the action or its
lock group has an action running or an older pending action that is already due.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Action Statuses:

• pending   - Waiting to be executed (also: waiting for a retry)
• running   - Claimed by a run; recovered automatically if its lease expires
• completed - Handler returned
• failed    - Handler threw on its last attempt, or cancelled

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 Logs to look for:

```
[ScheduledActions] Executing action <id> (task:send-reminder)
[ScheduledActions] Action <id> completed in 312ms
[ScheduledActions] Action <id> failed after 20001ms: Action task:send-reminder exceeded timeout of 20000ms
[ScheduledActions] Will retry action <id> in 5 minutes (attempt 1/3)
```

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

✅ TUTORIAL COMPLETE!

You've learned:
• How scheduled actions work
• Creating action handlers (throw to fail, honour the signal)
• Scheduling one-time and recurring actions
• Configuring the cron trigger
• Monitoring and debugging

📚 Related tutorials:
   • /how-to:create-api - Custom API endpoints
   • /how-to:create-plugin - Add actions in plugins

🔙 Back to menu: /how-to:start
```

---

## Related Commands

| Command | Action |
|---------|--------|
| `/how-to:create-api` | Custom API endpoints |
| `/how-to:create-plugin` | Plugin with scheduled actions |
| `/do:setup-scheduled-action` | Create a handler directly |
