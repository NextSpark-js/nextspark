/**
 * The only public subpath for scheduled actions is `@nextsparkjs/core/lib/scheduled-actions` (#741): the interval list
 * and the guard are runtime exports of its index, the types are checked at compile time (ts-jest type-checks this file).
 */
import { describe, test, expect, jest } from '@jest/globals'

jest.mock('@/core/lib/db', () => ({ queryWithRLS: jest.fn(), mutateWithRLS: jest.fn(), getTransactionClient: jest.fn() }))
jest.mock('@/core/lib/config', () => ({ APP_CONFIG_MERGED: {} }))
jest.mock('@/core/lib/config/config-sync', () => ({ APP_CONFIG_MERGED: {} }))

import * as pub from '@/core/lib/scheduled-actions'
import type { RecurringInterval, ScheduledActionContext, ScheduledActionHandler } from '@/core/lib/scheduled-actions'

describe('scheduled-actions public index', () => {
  test('exports RECURRING_INTERVALS and isRecurringInterval', () => {
    expect([...pub.RECURRING_INTERVALS]).toEqual(['every-30-minutes', 'hourly', 'daily', 'weekly'])
    expect(pub.isRecurringInterval('daily')).toBe(true)
    expect(pub.isRecurringInterval('every-day')).toBe(false)
    expect(pub.isRecurringInterval('0 * * * *')).toBe(false)
  })

  test('exports the types a project needs to type a handler and an interval', () => {
    const interval: RecurringInterval = 'hourly'
    const handler: ScheduledActionHandler = async (_payload, _action, ctx: ScheduledActionContext) => { void ctx.signal }
    // @ts-expect-error a cron expression is not a RecurringInterval
    const bad: RecurringInterval = '0 * * * *'
    expect([interval, typeof handler, bad]).toHaveLength(3)
  })
})
