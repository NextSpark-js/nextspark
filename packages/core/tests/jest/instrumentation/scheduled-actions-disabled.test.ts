import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

const initializeScheduledActions = jest.fn()
const initializeRecurringActions = jest.fn<() => Promise<void>>()
jest.mock('@/core/lib/auth/runtime-readiness', () => ({ logAuthReadinessAtStartup: jest.fn() }))
jest.mock('@/core/lib/media/storage', () => ({ logStorageAtStartup: jest.fn() }))
const scheduledActionsConfig: { enabled?: boolean; requireRecurringSeed?: boolean } = {}
jest.mock('@/core/lib/config/config-sync', () => ({ APP_CONFIG_MERGED: { scheduledActions: scheduledActionsConfig } }))
jest.mock('@/core/lib/scheduled-actions', () => ({
  initializeScheduledActions: () => initializeScheduledActions(),
  initializeRecurringActions: () => initializeRecurringActions(),
}))

import { register } from '@/core/instrumentation'

const env = process.env as Record<string, string | undefined>
const saved = { NEXT_RUNTIME: env.NEXT_RUNTIME, NODE_ENV: env.NODE_ENV, NEXT_PHASE: env.NEXT_PHASE }

describe('register() with scheduledActions.enabled: false (#742)', () => {
  beforeEach(() => {
    env.NEXT_RUNTIME = 'nodejs'
    env.NODE_ENV = 'development'
    delete env.NEXT_PHASE
    initializeScheduledActions.mockReset()
    initializeRecurringActions.mockReset().mockResolvedValue(undefined)
    scheduledActionsConfig.enabled = false
    delete scheduledActionsConfig.requireRecurringSeed
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    jest.restoreAllMocks()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete env[key]
      else env[key] = value
    }
  })

  test('registers no handlers and seeds no recurring actions', async () => {
    await register()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(initializeScheduledActions).not.toHaveBeenCalled()
    expect(initializeRecurringActions).not.toHaveBeenCalled()
  })

  test('with requireRecurringSeed it neither seeds nor stops the server', async () => {
    scheduledActionsConfig.requireRecurringSeed = true
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    await register()
    expect(initializeRecurringActions).not.toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()
  })

  test('with enabled: true it still registers and seeds', async () => {
    scheduledActionsConfig.enabled = true
    await register()
    expect(initializeScheduledActions).toHaveBeenCalledTimes(1)
    expect(initializeRecurringActions).toHaveBeenCalledTimes(1)
  })
})
