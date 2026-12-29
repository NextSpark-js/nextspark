# Hooks and Lifecycle

The hook system allows extending entity behavior without modifying core code. Inspired by WordPress, it provides extension points at each CRUD operation.

## What are Hooks?

Hooks are functions that execute automatically at specific moments in an entity's lifecycle:
- **before hooks**: Execute BEFORE the operation (can modify data or cancel it)
- **after hooks**: Execute AFTER the operation (for side effects)

## Available Hook Types

```typescript
interface EntityHooks {
  beforeCreate?: HookFunction[]    // data: the values; can change or reject them
  afterCreate?: HookFunction[]     // data: the new record
  beforeUpdate?: HookFunction[]    // data: only the changed fields; can change or reject them
  afterUpdate?: HookFunction[]     // data: the updated record
  beforeDelete?: HookFunction[]    // data: the id; can reject the deletion
  afterDelete?: HookFunction[]     // no data
  beforeQuery?: HookFunction[]     // can change the query of the REST list
  afterQuery?: HookFunction[]      // can change the results
}
```

The `before` hooks and `afterQuery` run one after the other, in the order of the array, each with the data the one before returned. The hooks of `afterCreate`, `afterUpdate` and `afterDelete` start together, and an error in one is logged and does not fail the operation.

The REST API and the MCP tools validate the values before the hook; server actions, after it. In `beforeUpdate` change only fields that are in `data`: the REST API ignores the ones a hook adds.

The type also has keys for plan limits, flags and child entities (`onPlanLimitReached`, `beforeChildCreate` and the like): core does not call them.

## HookFunction Structure

```typescript
type HookFunction = (context: HookContext) => Promise<void | HookResult>

interface HookContext {
  entityName: string               // Entity slug
  operation: 'create' | 'read' | 'update' | 'delete' | 'query'
  data?: unknown                   // See the list above
  user: { id: string; role: TeamRole }
}

interface HookResult {
  continue: boolean                // false in a before hook of create, update or delete rejects the operation
  data?: unknown                   // Replaces the data, in a before hook or in afterQuery
  error?: string                   // Why it was rejected
}
```

Use `user.id` to know who is acting. `user.role` is always `member` here, so do not decide permissions with it: they belong in `config/permissions.config.ts`. `data` is `unknown`: cast it to the shape of your entity.

## Hook Configuration

### In EntityConfig

```typescript
export const taskEntityConfig: EntityConfig = {
  slug: 'tasks',
  // ... other configurations
  
  hooks: {
    beforeCreate: [validateTaskData, setDefaultValues],
    afterCreate: [sendNotification, updateStatistics],
    beforeUpdate: [checkPermissions, validateChanges],
    afterUpdate: [logChanges, syncToExternal],
    beforeDelete: [confirmDeletion],
    afterDelete: [cleanupRelated, notifyUsers]
  }
}
```

## Practical Examples

### 1. Custom Validation

```typescript
// hooks/validateTaskData.ts
import type { HookContext, HookResult } from '@nextsparkjs/core/lib/entities/types'

export async function validateTaskData(context: HookContext): Promise<HookResult> {
  const data = context.data as Partial<Task>
  
  // Custom validation
  if (data.priority === 'urgent' && !data.assignedTo) {
    return {
      continue: false,
      error: 'Urgent tasks must have an assignee'
    }
  }
  
  if (data.dueDate && new Date(data.dueDate) < new Date()) {
    return {
      continue: false,
      error: 'Due date cannot be in the past'
    }
  }
  
  return { continue: true }
}
```

### 2. Default Values

```typescript
// hooks/setDefaultValues.ts
export async function setDefaultValues(context: HookContext): Promise<HookResult> {
  const data = context.data as Partial<Task>
  
  // Add calculated values
  const modifiedData = {
    ...data,
    createdBy: context.user.id,
    status: data.status || 'todo',
    priority: data.priority || 'medium',
    taskNumber: await generateTaskNumber()
  }
  
  return {
    continue: true,
    data: modifiedData
  }
}

async function generateTaskNumber(): Promise<string> {
  const count = await getTaskCount()
  return `TASK-${String(count + 1).padStart(6, '0')}`
}
```

### 3. Notifications

```typescript
// hooks/sendNotification.ts
export async function sendNotification(context: HookContext): Promise<HookResult> {
  const data = context.data as Task
  
  if (context.operation === 'create' && data.assignedTo) {
    await sendEmail({
      to: data.assignedTo,
      subject: 'New Task Assigned',
      body: `You have been assigned: ${data.title}`
    })
  }
  
  return { continue: true }
}
```

### 4. Logging

```typescript
// hooks/logChanges.ts
export async function logChanges(context: HookContext): Promise<HookResult> {
  const { entityName, operation, data, user } = context
  
  await createAuditLog({
    entity: entityName,
    operation,
    userId: user.id,
    data,
    timestamp: new Date()
  })
  
  return { continue: true }
}
```

### 5. External Sync

```typescript
// hooks/syncToExternal.ts
export async function syncToExternal(context: HookContext): Promise<HookResult> {
  const data = context.data as Task
  
  try {
    // Sync with external system (e.g., Jira, Salesforce)
    await fetch('https://external-api.com/tasks', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.EXTERNAL_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(data)
    })
  } catch (error) {
    console.error('External sync failed:', error)
    // Don't fail operation if sync fails
  }
  
  return { continue: true }
}
```

### 6. Automatic Calculations

```typescript
// hooks/calculateTotalPrice.ts
export async function calculateTotalPrice(context: HookContext): Promise<HookResult> {
  const data = context.data as Partial<Order>
  
  // Calculate item subtotals
  const items = data.items || []
  const subtotal = items.reduce((sum, item) => sum + (item.price * item.quantity), 0)
  
  // Add taxes
  const tax = subtotal * 0.10  // 10% tax
  const total = subtotal + tax
  
  const modifiedData = {
    ...data,
    subtotal,
    tax,
    total
  }
  
  return {
    continue: true,
    data: modifiedData
  }
}
```

## Error Handling

### Cancel Operation

```typescript
export async function checkBusinessRules(context: HookContext): Promise<HookResult> {
  const data = context.data as Partial<Task>
  
  if (!meetsBusinessRules(data)) {
    return {
      continue: false,  // CANCELS the operation
      error: 'Business rules not met'
    }
  }
  
  return { continue: true }
}
```

### Error in Optional Hook

```typescript
export async function optionalSync(context: HookContext): Promise<HookResult> {
  try {
    await syncData(context.data)
  } catch (error) {
    // Log error but continue
    console.error('Sync failed:', error)
  }
  
  return { continue: true }  // Continue even if it fails
}
```

## Global Hooks (Plugin System)

A plugin registers its hooks by event name, for one entity or for all of them. Names have no wildcards:

```typescript
// In a plugin
import { getGlobalHooks } from '@nextsparkjs/core/lib/plugins/hook-system'

const hooks = getGlobalHooks()

// For all entities: entity.created, entity.updated and entity.deleted
hooks.addAction('entity.created', async (event) => {
  console.log(`Created a record of ${event.entityName}`)
})

// Specific hook for tasks
hooks.addAction('entity.tasks.created', async (event) => {
  const task = event.data as Task
  await sendSlackNotification(`New task: ${task.title}`)
})
```

## Testing Hooks

```typescript
// test/hooks/validateTaskData.test.ts
import { validateTaskData } from '@/hooks/validateTaskData'

describe('validateTaskData', () => {
  it('should reject urgent tasks without assignee', async () => {
    const context = {
      entityName: 'tasks',
      operation: 'create',
      data: {
        priority: 'urgent',
        assignedTo: null
      },
      user: { id: 'user-1', role: 'member' as const }
    }
    
    const result = await validateTaskData(context)
    
    expect(result.continue).toBe(false)
    expect(result.error).toContain('must have an assignee')
  })
  
  it('should allow valid tasks', async () => {
    const context = {
      entityName: 'tasks',
      operation: 'create',
      data: {
        priority: 'medium',
        title: 'Valid task'
      },
      user: { id: 'user-1', role: 'member' as const }
    }
    
    const result = await validateTaskData(context)
    
    expect(result.continue).toBe(true)
  })
})
```

## Performance

### Optimization Tips

1. **Async hooks**: Use `async/await` correctly
2. **Avoid heavy operations**: In critical hooks (`before*`)
3. **Use cache**: For frequent data
4. **Order**: put the checks that reject first in the array
5. **Error handling**: Don't fail operations due to optional hooks

```typescript
// ✅ Good: Fast and efficient
export async function fastHook(context: HookContext): Promise<HookResult> {
  const data = await cache.get((context.data as Task).id)
  return { continue: true, data }
}

// ❌ Bad: Heavy operation in critical hook
export async function slowHook(context: HookContext): Promise<HookResult> {
  // Sending email blocks creation
  await sendEmail(context.data)  // SLOW!
  return { continue: true }
}

// ✅ Better: Heavy operation async (doesn't block)
export async function betterHook(context: HookContext): Promise<HookResult> {
  // Queue email for later
  await queueEmail(context.data)  // Fast
  return { continue: true }
}
```

## Common Use Cases

### E-commerce

```typescript
{
  hooks: {
    beforeCreate: [validateStock, checkCouponCode],
    afterCreate: [reserveStock, sendOrderConfirmation, notifyWarehouse],
    beforeUpdate: [validateStatusChange],
    afterUpdate: [updateInventory, sendStatusEmail]
  }
}
```

### CRM

```typescript
{
  hooks: {
    beforeCreate: [validateLeadData, checkDuplicates],
    afterCreate: [assignToSalesRep, syncToCRM, scheduleFollowUp],
    afterUpdate: [logActivity, updatePipeline, notifyTeam]
  }
}
```

### Project Management

```typescript
{
  hooks: {
    beforeCreate: [validateTaskDependencies],
    afterCreate: [notifyAssignee, updateProjectTimeline],
    beforeUpdate: [checkCompletion],
    afterUpdate: [recalculateProgress, updateGanttChart]
  }
}
```

## Scheduling Webhooks from Hooks

Use the **Scheduled Actions** system to defer webhook delivery and other external notifications out of the request. Core ships no webhook handler: `webhook:send` below is an action type your project registers, as in the [Webhook recipe](../27-scheduled-actions/04-webhooks.md).

```typescript
import { scheduleAction } from '@nextsparkjs/core/lib/scheduled-actions'
import { addAction } from '@nextsparkjs/core/lib/plugins/hook-system'

// Schedule a webhook when a task is created (hookData.data is the new row)
addAction('entity.tasks.created', async (hookData: Record<string, unknown>) => {
  const task = hookData.data as { id: string; teamId?: string }
  await scheduleAction('webhook:send', {
    eventType: 'task:created',
    entityType: 'task',
    entityId: task.id,
    data: task
  }, { teamId: task.teamId })
})
```

**What core provides:**
- Deferred execution (doesn't block the request)
- Time-window deduplication of actions whose payload has an `entityType` and an `entityId` (absorbs double fires)
- Automatic retry when the handler throws

**What the project provides:** the `webhook:send` handler, its endpoint routing and the URLs it posts to.

**See:** [Scheduled Actions - Webhook recipe](../27-scheduled-actions/04-webhooks.md)

## Next Steps

1. **[Validation](./10-validation.md)** - Validation system
2. **[Advanced Patterns](./11-advanced-patterns.md)** - Advanced patterns with hooks
3. **[Examples](./12-examples.md)** - Complete examples with hooks
4. **[Scheduled Actions](../27-scheduled-actions/01-overview.md)** - Background task processing

---

> 💡 **Tip**: `before*` hooks can modify data and cancel operations. `after*` hooks are for side effects and shouldn't fail the main operation.
