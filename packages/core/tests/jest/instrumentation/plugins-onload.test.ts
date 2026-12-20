import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

// #743: with cacheComponents the root layout is layout.ppr.tsx, which never calls initializeAll(), so a plugin's
// onLoad ran only under layout.tsx. register() runs once per server whichever layout there is, and awaits it.
let release: () => void
const initializeAll = jest.fn(
  () => new Promise<void>(resolve => { release = resolve })
)
jest.mock('@/core/lib/services/plugin.service', () => ({ PluginService: { initializeAll: () => initializeAll() } }))
jest.mock('@/core/lib/auth/runtime-readiness', () => ({ logAuthReadinessAtStartup: jest.fn() }))
jest.mock('@/core/lib/config/config-sync', () => ({ APP_CONFIG_MERGED: {} }))
jest.mock('@/core/lib/scheduled-actions', () => ({
  initializeScheduledActions: jest.fn(),
  initializeRecurringActions: jest.fn(async () => {}),
}))

const env = process.env as Record<string, string | undefined>
const saved = { NEXT_RUNTIME: env.NEXT_RUNTIME, STORAGE_DRIVER: env.STORAGE_DRIVER }

describe('register() and the plugins onLoad hooks (#743)', () => {
  let register: () => Promise<void>
  beforeEach(async () => {
    jest.resetModules()
    ;({ register } = await import('@/core/instrumentation'))
    env.NEXT_RUNTIME = 'nodejs'
    delete env.STORAGE_DRIVER
    initializeAll.mockClear()
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete env[key]
      else env[key] = value
    }
  })

  test('calls PluginService.initializeAll() once and waits for it', async () => {
    let done = false
    const running = register().then(() => { done = true })
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(initializeAll).toHaveBeenCalledTimes(1)
    expect(done).toBe(false)

    release()
    await running
    expect(done).toBe(true)
  })

  test('does not call it outside the node runtime', async () => {
    env.NEXT_RUNTIME = 'edge'
    await register()
    expect(initializeAll).not.toHaveBeenCalled()
  })
})
