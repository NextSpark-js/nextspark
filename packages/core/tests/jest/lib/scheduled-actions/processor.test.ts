/**
 * Unit Tests: Scheduled Actions Processor
 * Tests action execution, status transitions, retry logic, and error handling
 */

import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals'
import { processPendingActions } from '@/core/lib/scheduled-actions/processor'
import { mutateWithRLS } from '@/core/lib/db'
import { mockClaim, claimCall, isClaimSql } from './_claim-mock'
import { registerScheduledAction, clearActionRegistry } from '@/core/lib/scheduled-actions/registry'
import type { ScheduledAction } from '@/core/lib/scheduled-actions/types'

// Mock database functions
jest.mock('@/core/lib/db', () => ({
  queryWithRLS: jest.fn(),
  mutateWithRLS: jest.fn()
}))

// Mock scheduler (for rescheduling recurring actions)
jest.mock('@/core/lib/scheduled-actions/scheduler', () => ({
  scheduleAction: jest.fn().mockResolvedValue('new-action-id')
}))

// Mock config
jest.mock('@/core/lib/config', () => ({
  APP_CONFIG_MERGED: {
    scheduledActions: {
      batchSize: 10,
      defaultTimeout: 30000,
      concurrencyLimit: 1
    }
  }
}))

/**
 * Helper to create a mock ScheduledAction with all required fields
 */
function createMockAction(overrides: Partial<ScheduledAction> = {}): ScheduledAction {
  return {
    id: 'action-123',
    actionType: 'test:action',
    status: 'pending',
    payload: {},
    teamId: null,
    scheduledAt: new Date(),
    startedAt: null,
    completedAt: null,
    errorMessage: null,
    attempts: 0,
    maxRetries: 3,
    recurringInterval: null,
    recurrenceType: null,
    lockGroup: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  }
}

describe('Scheduled Actions Processor', () => {
  const mockMutateWithRLS = mutateWithRLS as jest.MockedFunction<typeof mutateWithRLS>

  beforeEach(() => {
    jest.clearAllMocks()
    clearActionRegistry()
    mockClaim(mockMutateWithRLS, [])
  })

  afterEach(() => {
    jest.clearAllMocks()
    clearActionRegistry()
  })

  describe('processPendingActions', () => {
    test('should return empty result when no pending actions', async () => {
      mockClaim(mockMutateWithRLS, [])

      const result = await processPendingActions()

      expect(result).toEqual({
        processed: 0,
        succeeded: 0,
        failed: 0,
        errors: []
      })
    })

    test('should use default batch size of 10', async () => {
      mockClaim(mockMutateWithRLS, [])

      await processPendingActions()

      const params = claimCall(mockMutateWithRLS)![1] as unknown[]
      expect(params[0]).toBe(10)
    })

    test('should use custom batch size when provided', async () => {
      mockClaim(mockMutateWithRLS, [])

      await processPendingActions(25)

      const params = claimCall(mockMutateWithRLS)![1] as unknown[]
      expect(params[0]).toBe(25)
    })

    test('should use system RLS context (null)', async () => {
      mockClaim(mockMutateWithRLS, [])

      await processPendingActions()

      const call = claimCall(mockMutateWithRLS)!
      expect(call[2]).toBeNull()
    })

    test('should process single action successfully', async () => {
      const mockAction = createMockAction()
      mockClaim(mockMutateWithRLS, [mockAction])

      let handlerCalled = false
      registerScheduledAction('test:action', async () => {
        handlerCalled = true
      })

      const result = await processPendingActions()

      expect(handlerCalled).toBe(true)
      expect(result.processed).toBe(1)
      expect(result.succeeded).toBe(1)
      expect(result.failed).toBe(0)
      expect(result.errors).toHaveLength(0)
    })

    test('should process multiple actions in order', async () => {
      const actions = [
        createMockAction({ id: 'action-1', payload: { order: 1 }, scheduledAt: new Date('2025-01-01T10:00:00Z') }),
        createMockAction({ id: 'action-2', payload: { order: 2 }, scheduledAt: new Date('2025-01-01T11:00:00Z') }),
        createMockAction({ id: 'action-3', payload: { order: 3 }, scheduledAt: new Date('2025-01-01T12:00:00Z') })
      ]

      mockClaim(mockMutateWithRLS, actions)

      const executionOrder: number[] = []
      registerScheduledAction('test:action', async (payload: any) => {
        executionOrder.push(payload.order)
      })

      await processPendingActions()

      expect(executionOrder).toEqual([1, 2, 3])
    })

    test('should mark action as running before execution', async () => {
      const mockAction = createMockAction()
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('test:action', async () => {})

      await processPendingActions()

      const runningCalls = mockMutateWithRLS.mock.calls.filter(call =>
        call[0].includes("status = 'running'")
      )
      expect(runningCalls.length).toBeGreaterThan(0)
    })

    test('should increment attempts when marking as running', async () => {
      const mockAction = createMockAction()
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('test:action', async () => {})

      await processPendingActions()

      const runningCalls = mockMutateWithRLS.mock.calls.filter(call =>
        call[0].includes('attempts = sa.attempts + 1')
      )
      expect(runningCalls.length).toBeGreaterThan(0)
    })

    test('should mark action as completed on success', async () => {
      const mockAction = createMockAction()
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('test:action', async () => {})

      await processPendingActions()

      const completedCalls = mockMutateWithRLS.mock.calls.filter(call =>
        call[0].includes("status = 'completed'")
      )
      expect(completedCalls.length).toBeGreaterThan(0)
    })

    test('should continue processing after one action fails', async () => {
      const actions = [
        createMockAction({ id: 'action-1', actionType: 'failing:action' }),
        createMockAction({ id: 'action-2', actionType: 'success:action' })
      ]

      mockClaim(mockMutateWithRLS, actions)

      registerScheduledAction('failing:action', async () => {
        throw new Error('Expected failure')
      })
      registerScheduledAction('success:action', async () => {})

      const result = await processPendingActions()

      expect(result.processed).toBe(2)
      expect(result.succeeded).toBe(1)
      expect(result.failed).toBe(1)
    })

    test('should pass payload to handler', async () => {
      const mockPayload = { test: 'data', nested: { value: 42 } }
      const mockAction = createMockAction({ payload: mockPayload })
      mockClaim(mockMutateWithRLS, [mockAction])

      let receivedPayload: unknown
      registerScheduledAction('test:action', async (payload) => {
        receivedPayload = payload
      })

      await processPendingActions()

      expect(receivedPayload).toEqual(mockPayload)
    })

    test('should pass full action to handler', async () => {
      const mockAction = createMockAction({
        id: 'action-123',
        teamId: 'team-456',
        recurringInterval: 'daily',
        recurrenceType: 'fixed',
        lockGroup: 'test-group'
      })
      mockClaim(mockMutateWithRLS, [mockAction])

      let receivedAction: ScheduledAction | undefined
      registerScheduledAction('test:action', async (payload, action) => {
        receivedAction = action
      })

      await processPendingActions()

      expect(receivedAction).toEqual(mockAction)
    })

    test('should fail action when handler not registered', async () => {
      const mockAction = createMockAction({ actionType: 'unknown:action', maxRetries: 0 })
      mockClaim(mockMutateWithRLS, [mockAction])

      const result = await processPendingActions()

      expect(result.failed).toBe(1)
      expect(result.errors[0].error).toContain('No handler registered')
      expect(result.errors[0].error).toContain('unknown:action')
    })
  })

  describe('Retry Logic', () => {
    test('should retry action when attempts < maxRetries', async () => {
      // The claim's RETURNING row: first attempt in progress (attempts=1), maxRetries=3
      const mockAction = createMockAction({
        id: 'retry-action',
        maxRetries: 3,
        attempts: 1
      })
      mockClaim(mockMutateWithRLS, [mockAction])

      registerScheduledAction('test:action', async () => {
        throw new Error('Temporary failure')
      })

      await processPendingActions()

      // Should reschedule (set back to pending), NOT mark as failed
      const pendingCalls = mockMutateWithRLS.mock.calls.filter(call =>
        call[0].includes("status = 'pending'") && call[0].includes('scheduledAt')
      )
      expect(pendingCalls.length).toBeGreaterThan(0)
    })

    test('should mark as failed when attempts >= maxRetries', async () => {
      // Action that has already exhausted retries
      const mockAction = createMockAction({
        id: 'exhausted-action',
        maxRetries: 3,
        attempts: 3 // The third attempt of three is the one in progress: none left
      })
      mockClaim(mockMutateWithRLS, [mockAction])

      registerScheduledAction('test:action', async () => {
        throw new Error('Permanent failure')
      })

      await processPendingActions()

      const failedCalls = mockMutateWithRLS.mock.calls.filter(call =>
        call[0].includes("status = 'failed'")
      )
      expect(failedCalls.length).toBeGreaterThan(0)
    })

    test('should not retry when maxRetries is 0', async () => {
      const mockAction = createMockAction({
        maxRetries: 0,
        attempts: 1 // The claim counted the one attempt; 1 < 0 is false, so fail immediately
      })
      mockClaim(mockMutateWithRLS, [mockAction])

      registerScheduledAction('test:action', async () => {
        throw new Error('No retry')
      })

      await processPendingActions()

      // Should mark as failed immediately (no pending reschedule)
      const failedCalls = mockMutateWithRLS.mock.calls.filter(call =>
        call[0].includes("status = 'failed'")
      )
      expect(failedCalls.length).toBeGreaterThan(0)
    })
  })

  describe('Recurring Actions', () => {
    test('should reschedule recurring action after completion', async () => {
      const { scheduleAction: mockScheduleAction } = require('@/core/lib/scheduled-actions/scheduler')

      const mockAction = createMockAction({
        actionType: 'recurring:action',
        recurringInterval: 'daily',
        recurrenceType: 'fixed',
        teamId: 'team-456'
      })
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('recurring:action', async () => {})

      const result = await processPendingActions()

      expect(result.succeeded).toBe(1)

      // Should have called scheduleAction to create next occurrence
      expect(mockScheduleAction).toHaveBeenCalledWith(
        'recurring:action',
        expect.anything(),
        expect.objectContaining({
          recurringInterval: 'daily',
          recurrenceType: 'fixed',
          teamId: 'team-456'
        })
      )
    })

    test('should not reschedule one-time action', async () => {
      const { scheduleAction: mockScheduleAction } = require('@/core/lib/scheduled-actions/scheduler')

      const mockAction = createMockAction({
        actionType: 'onetime:action',
        recurringInterval: null
      })
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('onetime:action', async () => {})

      await processPendingActions()

      // Should NOT call scheduleAction for rescheduling
      expect(mockScheduleAction).not.toHaveBeenCalled()
    })

    test('should preserve lockGroup when rescheduling', async () => {
      const { scheduleAction: mockScheduleAction } = require('@/core/lib/scheduled-actions/scheduler')

      const mockAction = createMockAction({
        actionType: 'recurring:locked',
        recurringInterval: 'hourly',
        lockGroup: 'content:456',
        recurrenceType: 'rolling'
      })
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('recurring:locked', async () => {})

      await processPendingActions()

      expect(mockScheduleAction).toHaveBeenCalledWith(
        'recurring:locked',
        expect.anything(),
        expect.objectContaining({
          lockGroup: 'content:456',
          recurrenceType: 'rolling'
        })
      )
    })
  })

  describe('Timeout Protection', () => {
    test('should use custom timeout from handler definition', async () => {
      const mockAction = createMockAction({
        actionType: 'custom:timeout',
        maxRetries: 0
      })
      mockClaim(mockMutateWithRLS, [mockAction])

      // Register with 100ms timeout for faster test
      registerScheduledAction('custom:timeout', async () => {
        await new Promise(resolve => setTimeout(resolve, 200))
      }, { timeout: 100 })

      const result = await processPendingActions()

      expect(result.failed).toBe(1)
      expect(result.errors[0].error).toContain('timeout')
    }, 2000)

    test('aborts the signal the handler received when the timeout fires, and fails the attempt', async () => {
      const mockAction = createMockAction({ actionType: 'abortable:timeout', attempts: 1, maxRetries: 1 })
      mockClaim(mockMutateWithRLS, [mockAction])

      let signalSeen: AbortSignal | undefined
      let abortedAt: number | undefined
      let sideEffect = false
      registerScheduledAction('abortable:timeout', async (_payload, _action, ctx) => {
        signalSeen = ctx?.signal
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => { sideEffect = true; resolve() }, 400)
          ctx?.signal.addEventListener('abort', () => { abortedAt = Date.now(); clearTimeout(timer); resolve() })
        })
      }, { timeout: 50 })

      const result = await processPendingActions()

      expect(signalSeen).toBeInstanceOf(AbortSignal)
      expect(abortedAt).toBeDefined()
      expect(sideEffect).toBe(false) // the handler honoured the signal: its side effect never ran
      expect(result.failed).toBe(1)
      expect(result.errors[0].error).toContain('exceeded timeout')
    }, 3000)

    test('a handler that returns a promise its abort listener resolves still times out: failed and retried, never completed', async () => {
      mockClaim(mockMutateWithRLS, [createMockAction({ actionType: 'resolves:on-abort', attempts: 1, maxRetries: 3 })])
      // NOT an async function: the returned promise settles inside abort(), with no extra microtask in between
      registerScheduledAction('resolves:on-abort', ((_payload: unknown, _action: ScheduledAction, ctx: { signal: AbortSignal }) =>
        new Promise<void>(resolve => ctx.signal.addEventListener('abort', () => resolve()))) as never, { timeout: 50 })

      const result = await processPendingActions()

      const sqls = mockMutateWithRLS.mock.calls.map(call => String(call[0]))
      expect(result.failed).toBe(1)
      expect(result.succeeded).toBe(0)
      expect(result.errors[0].error).toContain('exceeded timeout')
      expect(sqls.some(sql => sql.includes("status = 'completed'"))).toBe(false)
      expect(sqls.some(sql => sql.includes("status = 'pending'") && !isClaimSql(sql))).toBe(true) // rescheduled for retry
    }, 3000)

    test('a handler that finishes in time is not aborted', async () => {
      mockClaim(mockMutateWithRLS, [createMockAction({ actionType: 'fast:action' })])
      let signalSeen: AbortSignal | undefined
      registerScheduledAction('fast:action', async (_payload, _action, ctx) => { signalSeen = ctx?.signal }, { timeout: 1000 })

      const result = await processPendingActions()

      expect(result.succeeded).toBe(1)
      expect(signalSeen?.aborted).toBe(false)
    })

    test('a two-argument handler still works', async () => {
      mockClaim(mockMutateWithRLS, [createMockAction({ actionType: 'legacy:action' })])
      const handler = jest.fn(async (_payload: unknown, _action: ScheduledAction) => {})
      registerScheduledAction('legacy:action', handler)

      const result = await processPendingActions()

      expect(result.succeeded).toBe(1)
      expect(handler).toHaveBeenCalledTimes(1)
    })
  })

  describe('Unknown recurring intervals', () => {
    const writes = (match: string) => mockMutateWithRLS.mock.calls.filter(call => typeof call[0] === 'string' && call[0].includes(match))

    test('a row with an unsupported interval fails without running the handler or retrying', async () => {
      const { scheduleAction: mockScheduleAction } = require('@/core/lib/scheduled-actions/scheduler')
      // attempts 1 of maxRetries 3: an ordinary failure would be rescheduled, this one must not be
      mockClaim(mockMutateWithRLS, [createMockAction({ actionType: 'bad:interval', recurringInterval: 'every-day', attempts: 1, maxRetries: 3 })])
      const handler = jest.fn(async () => {})
      registerScheduledAction('bad:interval', handler)

      const result = await processPendingActions()

      expect(handler).not.toHaveBeenCalled()
      expect(result.failed).toBe(1)
      expect(result.errors[0].error).toContain('every-day')

      const failedWrites = writes("status = 'failed'")
      expect(failedWrites).toHaveLength(1)
      expect(String(failedWrites[0][1])).toContain('every-day') // errorMessage names the interval
      expect(writes("status = 'pending'").filter(call => !isClaimSql(call[0]))).toHaveLength(0) // no retry
      expect(writes("status = 'completed'")).toHaveLength(0)
      expect(mockScheduleAction).not.toHaveBeenCalled() // no next occurrence
    })

    test.each(['every-30-minutes', 'hourly', 'daily', 'weekly'])('the supported interval %s still runs and reschedules', async (interval) => {
      const { scheduleAction: mockScheduleAction } = require('@/core/lib/scheduled-actions/scheduler')
      mockClaim(mockMutateWithRLS, [createMockAction({ actionType: 'ok:interval', recurringInterval: interval })])
      const handler = jest.fn(async () => {})
      registerScheduledAction('ok:interval', handler)

      const result = await processPendingActions()

      expect(handler).toHaveBeenCalledTimes(1)
      expect(result.succeeded).toBe(1)
      expect(mockScheduleAction).toHaveBeenCalledTimes(1)
    })
  })

  describe('Error Handling', () => {
    test('should propagate database query errors', async () => {
      const dbError = new Error('Database connection failed')
      mockClaim(mockMutateWithRLS, dbError)

      await expect(processPendingActions()).rejects.toThrow('Database connection failed')
    })

    test('should handle non-Error exceptions', async () => {
      const mockAction = createMockAction({
        actionType: 'string:thrower',
        maxRetries: 0
      })
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('string:thrower', async () => {
        throw 'String error' // Non-Error exception
      })

      const result = await processPendingActions()

      expect(result.failed).toBe(1)
      expect(result.errors[0].error).toBe('Unknown error')
    })

    test('should store error message when action fails', async () => {
      const mockAction = createMockAction({ maxRetries: 0 })
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('test:action', async () => {
        throw new Error('Custom error message')
      })

      await processPendingActions()

      const failedCalls = mockMutateWithRLS.mock.calls.filter(call =>
        call[0].includes('errorMessage') && !call[0].includes('Lease expired')
      )
      expect(failedCalls.length).toBeGreaterThan(0)

      const errorMessageParam = failedCalls[0][1][1]
      expect(errorMessageParam).toBe('Custom error message')
    })
  })

  describe('Lock Groups', () => {
    test('should claim with FOR UPDATE SKIP LOCKED in one UPDATE ... RETURNING', async () => {
      mockClaim(mockMutateWithRLS, [])

      await processPendingActions()

      const sql = claimCall(mockMutateWithRLS)![0] as string
      expect(sql).toContain('FOR UPDATE OF c SKIP LOCKED')
      expect(sql).toMatch(/^\s*UPDATE/)
      expect(sql).toContain('RETURNING')
      expect(sql).toContain("sa.status = 'pending'")
    })

    test('should filter by lockGroup in query', async () => {
      mockClaim(mockMutateWithRLS, [])

      await processPendingActions()

      const sql = claimCall(mockMutateWithRLS)![0] as string
      expect(sql).toContain('lockGroup')
      expect(sql).toContain("r.status = 'running'") // a group with a running row is not claimed
    })

    test('should process action with lockGroup', async () => {
      const mockAction = createMockAction({
        lockGroup: 'client:123'
      })
      mockClaim(mockMutateWithRLS, [mockAction])
      registerScheduledAction('test:action', async () => {})

      const result = await processPendingActions()

      expect(result.succeeded).toBe(1)
    })
  })
})
