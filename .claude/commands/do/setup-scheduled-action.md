---
description: "Create a new scheduled action handler"
---

# do:setup-scheduled-action

**Action Description:** {{{ input }}}

---

## MANDATORY: Read Skill First

Read `.claude/skills/scheduled-actions/SKILL.md` completely before proceeding.

---

## Key Files

| File | Purpose |
|------|---------|
| `lib/scheduled-actions/{name}.ts` | Handler implementation |
| `lib/scheduled-actions/index.ts` | `registerAllHandlers()` and `registerRecurringActions()` |
| `config/app.config.ts` | `scheduledActions` configuration |

---

## Handler Template

```typescript
// lib/scheduled-actions/{name}.ts
import { registerScheduledAction } from '@nextsparkjs/core/lib/scheduled-actions'

interface MyPayload {
  entityId: string
}

export function registerMyHandler() {
  registerScheduledAction('my-action:type', async (payload, action, { signal }) => {
    const { entityId } = payload as MyPayload

    // Pass `signal` to I/O: it is aborted when the action exceeds its timeout
    const res = await fetch(`https://api.example.com/items/${entityId}`, { method: 'POST', signal })

    // Fail by throwing: the processor records the error and retries (attempts * 5 min backoff)
    if (!res.ok) throw new Error(`my-action:type failed for ${entityId}: ${res.status}`)

    // Return nothing on success. Any returned value counts as success, so never return { success: false }.
  }, {
    description: 'What this action does',
    timeout: 30000, // ms, optional (default scheduledActions.defaultTimeout)
  })
}
```

---

## Registration

Add to `lib/scheduled-actions/index.ts` (both exports are required by the registry):

```typescript
import { registerMyHandler } from './my-handler'

export function registerAllHandlers(): void {
  // ... existing handlers
  registerMyHandler()
}

export async function registerRecurringActions(): Promise<void> {
  // Only for recurring actions. Idempotent; interval must be
  // 'every-30-minutes' | 'hourly' | 'daily' | 'weekly' (anything else throws)
  // import { scheduleRecurringAction } from '@nextsparkjs/core/lib/scheduled-actions'
  // await scheduleRecurringAction('my-action:type', {}, 'daily')
}
```

---

## Enqueue It

```typescript
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'

// scheduleAction(actionType, payload, options?)
await scheduleAction('my-action:type', { entityId }, {
  scheduledAt: new Date(Date.now() + 60_000), // default: now
  teamId,
  maxRetries: 3,                // total attempts
  lockGroup: `item:${entityId}`, // optional: never two at once for this item
})
```

For a webhook, there is no core handler: follow the project recipe in `packages/core/docs/27-scheduled-actions/04-webhooks.md`.

---

## After Creation

1. Rebuild the registry (needed when `lib/scheduled-actions/index.ts` is new):
   ```bash
   pnpm build:registries   # in a generated project: pnpm exec nextspark prepare
   ```
2. Restart the dev server so `instrumentation.ts` registers the handler.
3. Trigger processing:
   ```bash
   curl "http://localhost:3000/api/v1/cron/process" -H "x-cron-secret: $CRON_SECRET"
   ```

---

## Verification

Use the checklist from `scheduled-actions/SKILL.md` to verify compliance.
