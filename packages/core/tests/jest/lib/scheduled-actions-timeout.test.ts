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
    await expect(executeWithTimeout(() => Promise.resolve('ok'), 30000, 'timeout')).resolves.toBe('ok')
    expect(jest.getTimerCount()).toBe(0)
    await expect(executeWithTimeout(() => Promise.reject(new Error('boom')), 30000, 'timeout')).rejects.toThrow('boom')
    expect(jest.getTimerCount()).toBe(0)
  })

  it('still times out a slow action', async () => {
    const result = executeWithTimeout(() => new Promise(() => {}), 1000, 'timed out')
    const assertion = expect(result).rejects.toThrow('timed out')
    jest.advanceTimersByTime(1000)
    await assertion
    expect(jest.getTimerCount()).toBe(0)
  })

  it('creates the signal before the handler runs, and aborts it with the timeout error when time is up', async () => {
    let seen: AbortSignal | undefined
    const result = executeWithTimeout((signal) => { seen = signal; return new Promise(() => {}) }, 1000, 'timed out')
    expect(seen).toBeDefined() // handed over synchronously, before any wait
    expect(seen!.aborted).toBe(false)
    const assertion = expect(result).rejects.toThrow('timed out')
    jest.advanceTimersByTime(1000)
    await assertion
    expect(seen!.aborted).toBe(true)
    expect((seen!.reason as Error).message).toBe('timed out')
  })

  it('does not abort a signal whose action settled in time', async () => {
    let seen: AbortSignal | undefined
    await executeWithTimeout((signal) => { seen = signal; return Promise.resolve() }, 1000, 'timed out')
    jest.advanceTimersByTime(5000)
    expect(seen!.aborted).toBe(false)
  })
})
