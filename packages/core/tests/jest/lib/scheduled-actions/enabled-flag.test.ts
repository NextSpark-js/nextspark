/**
 * scheduledActions.enabled: false switches the whole system off (#742):
 * nothing is scheduled, nothing is processed, and no database call is made.
 */
import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals'
import { scheduleAction, scheduleRecurringAction } from '@/core/lib/scheduled-actions/scheduler'
import { processPendingActions } from '@/core/lib/scheduled-actions/processor'
import { queryWithRLS, mutateWithRLS, getTransactionClient } from '@/core/lib/db'

jest.mock('@/core/lib/db', () => ({
  queryWithRLS: jest.fn().mockResolvedValue([]),
  mutateWithRLS: jest.fn().mockResolvedValue({ rowCount: 0, rows: [] }),
  getTransactionClient: jest.fn(),
}))

const mockCfg: { enabled: boolean; deduplication: { windowSeconds: number } } = {
  enabled: false,
  deduplication: { windowSeconds: 5 },
}
jest.mock('@/core/lib/config/config-sync', () => ({ APP_CONFIG_MERGED: { get scheduledActions() { return mockCfg } } }))
jest.mock('@/core/lib/config', () => ({ APP_CONFIG_MERGED: { get scheduledActions() { return mockCfg } } }))

describe('scheduledActions.enabled: false', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCfg.enabled = false
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  describe('scheduler', () => {
    test('scheduleAction rejects with a clear error and writes nothing', async () => {
      await expect(scheduleAction('test:action', { entityId: 'e1', entityType: 't' }))
        .rejects.toThrow(/scheduledActions\.enabled/)
      expect(mutateWithRLS).not.toHaveBeenCalled()
      expect(getTransactionClient).not.toHaveBeenCalled()
    })

    test('scheduleRecurringAction rejects with a clear error and writes nothing', async () => {
      await expect(scheduleRecurringAction('test:recurring', {}, '1h'))
        .rejects.toThrow(/scheduledActions\.enabled/)
      expect(mutateWithRLS).not.toHaveBeenCalled()
      expect(getTransactionClient).not.toHaveBeenCalled()
    })
  })

  describe('processor', () => {
    test('processPendingActions returns processed: 0 without touching the database', async () => {
      const result = await processPendingActions()
      expect(result).toEqual({ processed: 0, succeeded: 0, failed: 0, errors: [] })
      expect(queryWithRLS).not.toHaveBeenCalled()
      expect(mutateWithRLS).not.toHaveBeenCalled()
    })
  })
})
