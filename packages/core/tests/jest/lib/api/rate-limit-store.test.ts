/**
 * Where the rate limits are counted is reported as it is (`/api/health` for an authenticated caller), a production
 * start without Upstash says so once, and a budget can be cleared on either store (a successful sign-in clears its
 * per-email failures).
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { NextRequest } from 'next/server'

jest.mock('@/core/lib/db', () => ({ queryWithRLS: jest.fn(async () => [{ '?column?': 1 }]) }))
jest.mock('@/core/lib/auth', () => ({ auth: { api: { getSession: jest.fn(async () => null) } } }))
jest.mock('@/core/lib/config/config-client', () => ({ APP_CONFIG_MERGED: {}, API_CONFIG: {} }))
jest.mock('@/core/lib/api/auth/dual-auth', () => ({ authenticateRequest: jest.fn(async () => ({ success: true, user: { id: 'u1' } })) }))

const mockReset = jest.fn(async () => undefined)
jest.mock('@upstash/redis', () => ({ Redis: class {} }))
jest.mock('@upstash/ratelimit', () => {
  class Ratelimit {
    static slidingWindow = (limit: number, window: string) => ({ limit, window })
    async limit() {
      return { success: true, remaining: 1, reset: Date.now() + 1000, limit: 2 }
    }
    resetUsedTokens(id: string) {
      return mockReset(id)
    }
  }
  return { Ratelimit }
})

import { checkDistributedRateLimit, resetDistributedRateLimit, rateLimitStore } from '@/core/lib/api/rate-limit'
import { warnRateLimitStoreAtStartup } from '@/core/lib/rate-limit-redis'
import { GET as health } from '@/app/api/health/route'

const saved = { ...process.env }
beforeEach(() => {
  delete process.env.DISABLE_RATE_LIMITING
  delete process.env.UPSTASH_REDIS_REST_URL
  delete process.env.UPSTASH_REDIS_REST_TOKEN
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  process.env = { ...saved }
  jest.restoreAllMocks()
})

describe('rateLimitStore', () => {
  it('is memory without Upstash, disabled with DISABLE_RATE_LIMITING, redis with it', async () => {
    expect(await rateLimitStore()).toBe('memory')
    process.env.DISABLE_RATE_LIMITING = 'true'
    expect(await rateLimitStore()).toBe('disabled')
    delete process.env.DISABLE_RATE_LIMITING
    process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.com'
    process.env.UPSTASH_REDIS_REST_TOKEN = 't'
    expect(await rateLimitStore()).toBe('redis')
  })

  it('/api/health reports it to an authenticated caller, not "disabled" for the in-memory limits', async () => {
    const response = await health(new NextRequest('https://example.com/api/health', { headers: { 'x-forwarded-for': '203.0.113.40' } }))
    expect((await response.json()).services.rateLimit).toBe('memory')
  })
})

describe('resetDistributedRateLimit', () => {
  it('clears an in-memory budget', async () => {
    const key = `reset-test-${Date.now()}`
    for (let i = 0; i < 5; i++) await checkDistributedRateLimit(key, 'authIdentifier')
    expect((await checkDistributedRateLimit(key, 'authIdentifier')).allowed).toBe(false)
    await resetDistributedRateLimit(key, 'authIdentifier')
    expect((await checkDistributedRateLimit(key, 'authIdentifier')).allowed).toBe(true)
  })

  it('clears a Redis budget through Upstash', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.com'
    process.env.UPSTASH_REDIS_REST_TOKEN = 't'
    await resetDistributedRateLimit('some-key', 'authAccount')
    expect(mockReset).toHaveBeenCalledWith('some-key')
  })
})

describe('warnRateLimitStoreAtStartup', () => {
  it('warns once in production without Upstash, and never with it, outside production or when disabled', () => {
    const warn = console.warn as jest.Mock
    warnRateLimitStoreAtStartup({ NODE_ENV: 'development' })
    warnRateLimitStoreAtStartup({ NODE_ENV: 'production', DISABLE_RATE_LIMITING: 'true' })
    warnRateLimitStoreAtStartup({ NODE_ENV: 'production', UPSTASH_REDIS_REST_URL: 'u', UPSTASH_REDIS_REST_TOKEN: 't' })
    expect(warn).not.toHaveBeenCalled()
    warnRateLimitStoreAtStartup({ NODE_ENV: 'production' })
    warnRateLimitStoreAtStartup({ NODE_ENV: 'production' })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toMatch(/UPSTASH_REDIS_REST_URL.*per|process only/)
  })
})
