/**
 * `config-sync` keeps the merged config on `globalThis`, which outlives a hot reload. In development a saved
 * `config/app.config.ts` has to reach `APP_NAME` (the home page's title) without restarting the server; a production
 * server never reloads and keeps reusing the cache.
 */
import { describe, test, expect, afterEach, jest } from '@jest/globals'

const originalEnv = process.env.NODE_ENV
const setEnv = (value: string) => { (process.env as Record<string, string | undefined>).NODE_ENV = value }

// A fresh evaluation of config-sync, as a hot reload does, with the project's app.config naming the app `name`
function evaluateWith(name: string): string {
  let appName = ''
  jest.isolateModules(() => {
    jest.doMock('@/core/lib/services/theme.service', () => ({
      ThemeService: {
        getCurrentAppConfig: () => ({ app: { name } }),
        getCurrentDevConfig: () => null,
        getCurrentDashboardConfig: () => null,
      },
    }))
    appName = jest.requireActual<{ APP_NAME: string }>('@/core/lib/config/config-sync').APP_NAME
  })
  return appName
}

afterEach(() => {
  setEnv(originalEnv as string)
  delete (globalThis as Record<string, unknown>).__nextspark_app_config
  delete (globalThis as Record<string, unknown>).__nextspark_dashboard_config
  delete (globalThis as Record<string, unknown>).__nextspark_dev_config
  jest.dontMock('@/core/lib/services/theme.service')
})

describe('config-sync after a reload', () => {
  test('in development, the name saved in app.config reaches APP_NAME', () => {
    setEnv('development')
    expect(evaluateWith('Gym Desk')).toBe('Gym Desk')
    expect(evaluateWith('Gym Desk 2')).toBe('Gym Desk 2')
  })

  test('in production, a second evaluation reuses the first config', () => {
    setEnv('production')
    expect(evaluateWith('Gym Desk')).toBe('Gym Desk')
    expect(evaluateWith('Gym Desk 2')).toBe('Gym Desk')
  })
})
