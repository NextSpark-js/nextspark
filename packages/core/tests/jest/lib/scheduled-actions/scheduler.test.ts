/**
 * Unit Tests: Scheduled Actions Scheduler
 * Tests scheduling of one-time and recurring actions
 */

import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals'
import { scheduleAction, scheduleRecurringAction, cancelScheduledAction } from '@/core/lib/scheduled-actions/scheduler'
import { mutateWithRLS, getTransactionClient } from '@/core/lib/db'

// Mock transaction client
const mockTransactionQuery = jest.fn()
const mockTransactionCommit = jest.fn()
const mockTransactionRollback = jest.fn()
const mockTransactionClient = {
  query: mockTransactionQuery,
  commit: mockTransactionCommit,
  rollback: mockTransactionRollback
}

// Params of the INSERT sent through the transaction client (recurring actions are inserted there)
const txInsertParams = () => {
  const call = mockTransactionQuery.mock.calls.find(c => String(c[0]).includes('INSERT')) as unknown[]
  return call[1] as unknown[]
}

// Mock database functions
jest.mock('@/core/lib/db', () => ({
  mutateWithRLS: jest.fn(),
  getTransactionClient: jest.fn()
}))

// Mock config
jest.mock('@/core/lib/config/config-sync', () => ({
  APP_CONFIG_MERGED: {
    scheduledActions: {
      deduplication: {
        windowSeconds: 5
      }
    }
  }
}))

describe('Scheduled Actions Scheduler', () => {
  const mockMutateWithRLS = mutateWithRLS as jest.MockedFunction<typeof mutateWithRLS>
  const mockGetTransactionClient = getTransactionClient as jest.MockedFunction<typeof getTransactionClient>

  beforeEach(() => {
    jest.clearAllMocks()
    mockMutateWithRLS.mockResolvedValue({ rowCount: 1, rows: [] })
    // Default: transaction client with empty results (no duplicates)
    mockTransactionQuery.mockResolvedValue([])
    mockTransactionCommit.mockResolvedValue(undefined)
    mockTransactionRollback.mockResolvedValue(undefined)
    mockGetTransactionClient.mockResolvedValue(mockTransactionClient as any)
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  describe('scheduleAction', () => {
    test('should schedule action with minimal parameters', async () => {
      const actionId = await scheduleAction('webhook:send', { test: 'data' })

      expect(actionId).toBeDefined()
      expect(typeof actionId).toBe('string')
      expect(mockMutateWithRLS).toHaveBeenCalledTimes(1)
    })

    test('should insert action with correct SQL', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const call = mockMutateWithRLS.mock.calls[0]
      expect(call[0]).toContain('INSERT INTO "scheduled_actions"')
      expect(call[0]).toContain('actionType')
      expect(call[0]).toContain('status')
      expect(call[0]).toContain('payload')
      expect(call[0]).toContain('teamId')
      expect(call[0]).toContain('scheduledAt')
      expect(call[0]).toContain('recurringInterval')
      expect(call[0]).toContain('lockGroup')
      expect(call[0]).toContain('maxRetries')
      expect(call[0]).toContain('recurrenceType')
    })

    test('should use system RLS context (null)', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const call = mockMutateWithRLS.mock.calls[0]
      expect(call[2]).toBeNull() // Third parameter is RLS context
    })

    test('should set status to pending', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params).toContain('pending')
    })

    test('should pass payload as object (JSONB)', async () => {
      // Use payload WITHOUT entityId to avoid dedup path
      const payload = { eventType: 'create', nested: { value: 42 } }
      await scheduleAction('webhook:send', payload)

      const params = mockMutateWithRLS.mock.calls[0][1]
      const payloadParam = params[3] // payload is 4th parameter
      expect(payloadParam).toEqual(payload)
    })

    test('should use current time as default scheduledAt', async () => {
      const beforeCall = new Date()
      await scheduleAction('webhook:send', { test: 'data' })
      const afterCall = new Date()

      const params = mockMutateWithRLS.mock.calls[0][1]
      const scheduledAt = new Date(params[5] as string)

      expect(scheduledAt.getTime()).toBeGreaterThanOrEqual(beforeCall.getTime())
      expect(scheduledAt.getTime()).toBeLessThanOrEqual(afterCall.getTime())
    })

    test('should use provided scheduledAt when specified', async () => {
      const futureDate = new Date('2025-12-31T23:59:59Z')
      await scheduleAction('webhook:send', { test: 'data' }, { scheduledAt: futureDate })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[5]).toBe(futureDate.toISOString())
    })

    test('should set teamId when provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' }, { teamId: 'team-123' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[4]).toBe('team-123')
    })

    test('should set teamId to null when not provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[4]).toBeNull()
    })

    test('should set recurringInterval when provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' }, { recurringInterval: 'daily' })

      const params = txInsertParams()
      expect(params[6]).toBe('daily')
    })

    test('should set recurringInterval to null when not provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[6]).toBeNull()
    })

    test('should set lockGroup when provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' }, { lockGroup: 'client:123' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[7]).toBe('client:123')
    })

    test('should set lockGroup to null when not provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[7]).toBeNull()
    })

    test('should set maxRetries to 3 by default', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[8]).toBe(3) // maxRetries default
    })

    test('should set custom maxRetries when provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' }, { maxRetries: 5 })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[8]).toBe(5)
    })

    test('should set maxRetries to 0 for no-retry actions', async () => {
      await scheduleAction('webhook:send', { test: 'data' }, { maxRetries: 0 })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[8]).toBe(0)
    })

    test('should set recurrenceType when provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' }, {
        recurringInterval: 'daily',
        recurrenceType: 'rolling'
      })

      const params = txInsertParams()
      expect(params[9]).toBe('rolling')
    })

    test('should set recurrenceType to null when not provided', async () => {
      await scheduleAction('webhook:send', { test: 'data' })

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[9]).toBeNull()
    })

    test('should generate unique action IDs', async () => {
      const id1 = await scheduleAction('webhook:send', { test: '1' })
      const id2 = await scheduleAction('webhook:send', { test: '2' })
      const id3 = await scheduleAction('webhook:send', { test: '3' })

      expect(id1).not.toBe(id2)
      expect(id2).not.toBe(id3)
      expect(id1).not.toBe(id3)
    })

    test('should handle all options together', async () => {
      const scheduledAt = new Date('2025-06-15T10:30:00Z')
      const payload = { test: 'data', nested: { value: 42 } }

      await scheduleAction('billing:check', payload, {
        scheduledAt,
        teamId: 'team-456',
        recurringInterval: 'weekly',
        lockGroup: 'billing:team-456',
        maxRetries: 5,
        recurrenceType: 'fixed'
      })

      const params = txInsertParams()
      expect(params[1]).toBe('billing:check')        // actionType
      expect(params[2]).toBe('pending')                // status
      expect(params[3]).toEqual(payload)               // payload
      expect(params[4]).toBe('team-456')               // teamId
      expect(params[5]).toBe(scheduledAt.toISOString()) // scheduledAt
      expect(params[6]).toBe('weekly')                 // recurringInterval
      expect(params[7]).toBe('billing:team-456')       // lockGroup
      expect(params[8]).toBe(5)                        // maxRetries
      expect(params[9]).toBe('fixed')                  // recurrenceType
    })
  })

  describe('Deduplication', () => {
    test('should use transaction client when deduplicating', async () => {
      const payload = { entityId: 'task-123', entityType: 'task', data: {} }
      await scheduleAction('webhook:send', payload)

      expect(mockGetTransactionClient).toHaveBeenCalledWith(null)
    })

    test('should acquire advisory lock via transaction', async () => {
      const payload = { entityId: 'task-123', entityType: 'task', data: {} }
      await scheduleAction('webhook:send', payload)

      // First query should be the advisory lock
      expect(mockTransactionQuery).toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock'),
        expect.any(Array)
      )
    })

    test('should check for existing duplicate via transaction', async () => {
      const payload = { entityId: 'task-123', entityType: 'task', data: {} }
      await scheduleAction('webhook:send', payload)

      // Second query should be the duplicate check
      const calls = mockTransactionQuery.mock.calls
      const checkCall = calls.find((call: any) =>
        typeof call[0] === 'string' && call[0].includes('SELECT id')
      )
      expect(checkCall).toBeDefined()
      expect(checkCall![0]).toContain('scheduled_actions')
      expect(checkCall![0]).toContain('pending')
    })

    test('should update payload when duplicate found', async () => {
      // First call: advisory lock (returns [])
      // Second call: duplicate check (returns existing action)
      mockTransactionQuery
        .mockResolvedValueOnce([]) // advisory lock
        .mockResolvedValueOnce([{ id: 'existing-action-id' }]) // duplicate found
        .mockResolvedValueOnce(undefined) // UPDATE

      const payload = { entityId: 'task-123', entityType: 'task', data: { title: 'Updated' } }
      const result = await scheduleAction('webhook:send', payload)

      // Should return the existing action ID
      expect(result).toBe('existing-action-id')

      // Should have committed the transaction
      expect(mockTransactionCommit).toHaveBeenCalled()

      // Should NOT have rolled back
      expect(mockTransactionRollback).not.toHaveBeenCalled()
    })

    test('should create new action via transaction when no duplicate found', async () => {
      // First call: advisory lock
      // Second call: duplicate check (empty - no duplicate)
      // Third call: INSERT
      mockTransactionQuery
        .mockResolvedValueOnce([]) // advisory lock
        .mockResolvedValueOnce([]) // no duplicate
        .mockResolvedValueOnce(undefined) // INSERT

      const payload = { entityId: 'task-123', entityType: 'task', data: {} }
      const result = await scheduleAction('webhook:send', payload)

      // Should return a new UUID
      expect(result).toBeDefined()
      expect(typeof result).toBe('string')

      // Should have committed the transaction
      expect(mockTransactionCommit).toHaveBeenCalled()

      // Should NOT use mutateWithRLS for dedup path
      expect(mockMutateWithRLS).not.toHaveBeenCalled()
    })

    test('should rollback transaction on error', async () => {
      mockTransactionQuery
        .mockResolvedValueOnce([]) // advisory lock
        .mockRejectedValueOnce(new Error('DB error')) // duplicate check fails

      const payload = { entityId: 'task-123', entityType: 'task', data: {} }

      await expect(scheduleAction('webhook:send', payload)).rejects.toThrow('DB error')

      // Should have rolled back
      expect(mockTransactionRollback).toHaveBeenCalled()
      expect(mockTransactionCommit).not.toHaveBeenCalled()
    })

    test('should skip deduplication when no entityId in payload', async () => {
      const payload = { data: { title: 'No entity' } }
      await scheduleAction('webhook:send', payload)

      // Should not use transaction client
      expect(mockGetTransactionClient).not.toHaveBeenCalled()

      // Should directly insert via mutateWithRLS
      expect(mockMutateWithRLS).toHaveBeenCalledWith(
        expect.stringContaining('INSERT'),
        expect.any(Array),
        null
      )
    })

    test('should skip the entityId window for recurring actions', async () => {
      const payload = { entityId: 'task-123', entityType: 'task', data: {} }
      await scheduleAction('webhook:send', payload, { recurringInterval: 'daily' })

      // The window check (payload->>'entityId') is not used; the recurring key is
      const sqls = mockTransactionQuery.mock.calls.map(c => String(c[0])).join('\n')
      expect(sqls).not.toContain("payload->>'entityId'")
      expect(sqls).toContain('"recurringInterval" IS NOT NULL')
    })
  })

  describe('scheduleRecurringAction', () => {
    test('should schedule recurring action with interval', async () => {
      const actionId = await scheduleRecurringAction('billing:check', {}, 'daily')

      expect(actionId).toBeDefined()
      expect(mockMutateWithRLS).not.toHaveBeenCalled()
      expect(mockTransactionCommit).toHaveBeenCalledTimes(1)
    })

    test('should set recurringInterval from interval parameter', async () => {
      await scheduleRecurringAction('billing:check', { test: 'data' }, 'hourly')

      const params = txInsertParams()
      expect(params[6]).toBe('hourly')
    })

    test('should support all predefined intervals', async () => {
      const intervals = ['hourly', 'daily', 'weekly', 'every-30-minutes']

      for (const interval of intervals) {
        jest.clearAllMocks()
        mockTransactionQuery.mockResolvedValue([])
        mockGetTransactionClient.mockResolvedValue(mockTransactionClient as any)
        await scheduleRecurringAction('test:action', {}, interval)

        const params = txInsertParams()
        expect(params[6]).toBe(interval)
      }
    })

    test.each(['every-day', 'every-6-hours', 'every-15-minutes', '0 * * * *', '', 'Daily'])('rejects the unsupported interval %p without touching the database', async (interval) => {
      await expect(scheduleRecurringAction('test:action', {}, interval as never)).rejects.toThrow(/interval/i)
      expect(mockGetTransactionClient).not.toHaveBeenCalled()
      expect(mockMutateWithRLS).not.toHaveBeenCalled()
    })

    test('the error names the offending interval and the supported ones', async () => {
      await expect(scheduleRecurringAction('test:action', {}, 'every-day' as never)).rejects.toThrow(/every-day.*every-30-minutes.*hourly.*daily.*weekly/s)
    })

    test('should accept recurrenceType option', async () => {
      await scheduleRecurringAction('token:refresh', {}, 'every-30-minutes', {
        recurrenceType: 'rolling'
      })

      const params = txInsertParams()
      expect(params[6]).toBe('every-30-minutes')
      expect(params[9]).toBe('rolling')
    })

    test('should accept teamId option', async () => {
      await scheduleRecurringAction('billing:check', {}, 'daily', { teamId: 'team-789' })

      const params = txInsertParams()
      expect(params[4]).toBe('team-789')
    })

    test('should accept scheduledAt option for first run', async () => {
      const firstRun = new Date('2025-01-01T00:00:00Z')
      await scheduleRecurringAction('billing:check', {}, 'daily', { scheduledAt: firstRun })

      const params = txInsertParams()
      expect(params[5]).toBe(firstRun.toISOString())
    })

    test('should accept lockGroup option', async () => {
      await scheduleRecurringAction('billing:check', {}, 'daily', {
        lockGroup: 'billing:global'
      })

      const params = txInsertParams()
      expect(params[7]).toBe('billing:global')
    })
  })

  describe('scheduleRecurringAction idempotence', () => {
    const existingRow = (sqlIncludes: string, rows: unknown[]) =>
      mockTransactionQuery.mockImplementation(async (sql: string) => (String(sql).includes(sqlIncludes) ? rows : []))

    test('does not insert when a pending row with the same key exists', async () => {
      existingRow('SELECT id', [{ id: 'existing-1' }])

      const id = await scheduleRecurringAction('sweep', {}, 'daily', { teamId: 'team-1' })

      expect(id).toBe('existing-1')
      expect(mockTransactionQuery.mock.calls.some(c => String(c[0]).includes('INSERT'))).toBe(false)
      expect(mockTransactionCommit).toHaveBeenCalledTimes(1)
    })

    test('keys on actionType, teamId and payload, only against pending or running recurring rows', async () => {
      await scheduleRecurringAction('sweep', { a: 1 }, 'daily', { teamId: 'team-1' })

      const [lockSql, lockParams] = mockTransactionQuery.mock.calls[0] as [string, unknown[]]
      expect(lockSql).toContain('pg_advisory_xact_lock')
      expect(lockParams).toEqual(['recurring:sweep:team-1'])
      const [selectSql, selectParams] = mockTransactionQuery.mock.calls[1] as [string, unknown[]]
      expect(selectSql).toContain("status = 'pending'")
      expect(selectSql).toContain('payload IS NOT DISTINCT FROM $3::jsonb')
      expect(selectSql).toContain('"teamId" IS NOT DISTINCT FROM $2')
      expect(selectParams).toEqual(['sweep', 'team-1', '{"a":1}'])
    })

    test('a different team uses a different lock key', async () => {
      await scheduleRecurringAction('sweep', {}, 'daily')
      expect((mockTransactionQuery.mock.calls[0] as unknown[])[1]).toEqual(['recurring:sweep:'])
    })

    test('rolls back when the insert fails', async () => {
      mockTransactionQuery.mockImplementation(async (sql: string) => {
        if (String(sql).includes('INSERT')) throw new Error('boom')
        return []
      })

      await expect(scheduleRecurringAction('sweep', {}, 'daily')).rejects.toThrow('boom')
      expect(mockTransactionRollback).toHaveBeenCalledTimes(1)
    })

    test('a non-recurring action never takes the recurring path', async () => {
      await scheduleAction('sweep', {})

      expect(mockGetTransactionClient).not.toHaveBeenCalled()
      expect(mockMutateWithRLS).toHaveBeenCalledTimes(1)
    })
  })

  describe('cancelScheduledAction', () => {
    test('should cancel pending action successfully', async () => {
      mockMutateWithRLS.mockResolvedValue({ rowCount: 1, rows: [] })

      const result = await cancelScheduledAction('action-123')

      expect(result).toBe(true)
      expect(mockMutateWithRLS).toHaveBeenCalledTimes(1)
    })

    test('should return false when action not found', async () => {
      mockMutateWithRLS.mockResolvedValue({ rowCount: 0, rows: [] })

      const result = await cancelScheduledAction('nonexistent-id')

      expect(result).toBe(false)
    })

    test('should update action with failed status', async () => {
      await cancelScheduledAction('action-123')

      const call = mockMutateWithRLS.mock.calls[0]
      expect(call[0]).toContain("status = 'failed'")
    })

    test('should set error message to cancellation reason', async () => {
      await cancelScheduledAction('action-123')

      const call = mockMutateWithRLS.mock.calls[0]
      expect(call[0]).toContain('errorMessage')
    })

    test('should only cancel pending actions', async () => {
      await cancelScheduledAction('action-123')

      const call = mockMutateWithRLS.mock.calls[0]
      expect(call[0]).toContain("status = 'pending'")
    })

    test('should use system RLS context (null)', async () => {
      await cancelScheduledAction('action-123')

      const call = mockMutateWithRLS.mock.calls[0]
      expect(call[2]).toBeNull()
    })

    test('should pass action ID as parameter', async () => {
      await cancelScheduledAction('action-456')

      const params = mockMutateWithRLS.mock.calls[0][1]
      expect(params[0]).toBe('action-456')
    })

    test('should log warning when cancellation fails', async () => {
      mockMutateWithRLS.mockResolvedValue({ rowCount: 0, rows: [] })
      const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation()

      await cancelScheduledAction('action-789')

      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Could not cancel action action-789')
      )

      consoleWarnSpy.mockRestore()
    })

    test('should log success when cancellation succeeds', async () => {
      mockMutateWithRLS.mockResolvedValue({ rowCount: 1, rows: [] })
      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation()

      await cancelScheduledAction('action-123')

      expect(consoleLogSpy).toHaveBeenCalledWith(
        expect.stringContaining('Cancelled action: action-123')
      )

      consoleLogSpy.mockRestore()
    })
  })

  describe('Error Handling', () => {
    test('should propagate database errors from scheduleAction', async () => {
      const dbError = new Error('Database connection failed')
      mockMutateWithRLS.mockRejectedValue(dbError)

      await expect(scheduleAction('test:action', {})).rejects.toThrow('Database connection failed')
    })

    test('should propagate database errors from scheduleRecurringAction', async () => {
      const dbError = new Error('Database connection failed')
      mockTransactionQuery.mockRejectedValue(dbError)

      await expect(scheduleRecurringAction('test:action', {}, 'daily')).rejects.toThrow(
        'Database connection failed'
      )
    })

    test('should propagate database errors from cancelScheduledAction', async () => {
      const dbError = new Error('Database connection failed')
      mockMutateWithRLS.mockRejectedValue(dbError)

      await expect(cancelScheduledAction('action-123')).rejects.toThrow('Database connection failed')
    })
  })
})
