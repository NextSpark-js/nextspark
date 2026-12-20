jest.mock('../../../src/lib/db', () => ({ queryWithRLS: jest.fn(), mutateWithRLS: jest.fn() }))
jest.mock('../../../src/lib/config', () => ({ APP_CONFIG_MERGED: {} }))
jest.mock('../../../src/lib/scheduled-actions/registry', () => ({ getActionHandler: jest.fn() }))
jest.mock('../../../src/lib/scheduled-actions/handlers', () => ({ registerCoreHandlers: jest.fn() }))
jest.mock('../../../src/lib/scheduled-actions/scheduler', () => ({ scheduleAction: jest.fn() }))

import { executeWithTimeout } from '../../../src/lib/scheduled-actions/processor'

/** The timeout timer must not outlive the action, or a one-off cron/script process waits for it (#689). */
describe('executeWithTimeout', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('leaves no pending timer after a fast action resolves or rejects', async () => {
    await expect(executeWithTimeout(Promise.resolve('ok'), 30000, 'timeout')).resolves.toBe('ok')
    expect(jest.getTimerCount()).toBe(0)
    await expect(executeWithTimeout(Promise.reject(new Error('boom')), 30000, 'timeout')).rejects.toThrow('boom')
    expect(jest.getTimerCount()).toBe(0)
  })

  it('still times out a slow action', async () => {
    const result = executeWithTimeout(new Promise(() => {}), 1000, 'timed out')
    const assertion = expect(result).rejects.toThrow('timed out')
    jest.advanceTimersByTime(1000)
    await assertion
    expect(jest.getTimerCount()).toBe(0)
  })
})
