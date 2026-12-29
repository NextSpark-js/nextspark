/**
 * API key cache invalidation (#92)
 *
 * validateApiKey() keeps the key row in an in-process cache, but reads the key's
 * status and its owner's role on every request, so a revocation or a suspension
 * made on another instance (or in SQL) counts at once; a status change also
 * drops the cached entry.
 */
import { describe, test, expect, jest, beforeEach } from '@jest/globals'
import type { NextRequest } from 'next/server'

jest.mock('../../../../src/lib/db', () => ({
  queryOne: jest.fn(),
}))

import { queryOne } from '../../../../src/lib/db'
import { ApiKeyManager } from '../../../../src/lib/api/keys'
import {
  validateApiKey,
  invalidateApiKeyCache,
  invalidateApiKeyCacheById,
} from '../../../../src/lib/api/auth'

const mockedQueryOne = queryOne as unknown as jest.Mock

function requestWithKey(key: string): NextRequest {
  return {
    headers: {
      get: (header: string) => (header.toLowerCase() === 'authorization' ? `Bearer ${key}` : null),
    },
  } as unknown as NextRequest
}

function activeRow(id: string, userId = 'user-1') {
  return {
    id,
    userId,
    scopes: ['users:read'],
    status: 'active',
    expiresAt: null,
    failedAttempts: 0,
    lockedUntil: null,
  }
}

/** Only count the SELECT that looks the key up (not lastUsedAt updates etc.) */
function lookupCalls() {
  return mockedQueryOne.mock.calls.filter(([sql]) => String(sql).includes('WHERE "keyHash"')).length
}

/** The rows the two reads see: the key lookup by hash (cached) and the per-request status and role read */
const db = { status: 'active', role: 'member', owner: {}, exists: true }
function serveKey(id: string, hash?: string) {
  mockedQueryOne.mockImplementation(async (sql: string) => {
    if (String(sql).includes('WHERE "keyHash"')) return db.exists ? { ...activeRow(id), status: db.status } : null
    if (String(sql).includes('FROM "api_key" k')) return db.exists ? { status: db.status, role: db.role, ...db.owner } : null
    if (hash && String(sql).includes('SELECT "keyHash"')) return { keyHash: hash }
    return null
  })
}
const statusReads = () => mockedQueryOne.mock.calls.filter(([sql]) => String(sql).includes('FROM "api_key" k')).length

describe('API key cache invalidation (#92)', () => {
  beforeEach(() => {
    mockedQueryOne.mockReset()
    Object.assign(db, { status: 'active', role: 'member', owner: {}, exists: true })
  })

  test('a key revoked elsewhere stops authenticating on the next request, though this process cached it', async () => {
    const { key } = await ApiKeyManager.generateApiKey()
    serveKey('key-revoke-test')
    expect(await validateApiKey(requestWithKey(key))).toMatchObject({ keyId: 'key-revoke-test' })
    expect(lookupCalls()).toBe(1)

    db.status = 'inactive' // revoked on another instance: this process's cache still says active
    expect(await validateApiKey(requestWithKey(key))).toBeNull()
    expect(lookupCalls()).toBe(1) // the cached row was used, the status was read anyway
    expect(statusReads()).toBe(2)

    // the stale entry is dropped: the next request looks the key up again
    expect(await validateApiKey(requestWithKey(key))).toBeNull()
    expect(lookupCalls()).toBe(2)
  })

  test('a deleted key stops authenticating on the next request', async () => {
    const { key } = await ApiKeyManager.generateApiKey()
    serveKey('key-deleted-test')
    expect(await validateApiKey(requestWithKey(key))).toMatchObject({ keyId: 'key-deleted-test' })
    db.exists = false
    expect(await validateApiKey(requestWithKey(key))).toBeNull()
  })

  test('invalidateApiKeyCache and invalidateApiKeyCacheById drop the entry', async () => {
    const { key, hash } = await ApiKeyManager.generateApiKey()
    serveKey('key-by-id-test', hash)
    expect(await validateApiKey(requestWithKey(key))).toMatchObject({ keyId: 'key-by-id-test' })
    await invalidateApiKeyCacheById('key-by-id-test')
    expect(await validateApiKey(requestWithKey(key))).toMatchObject({ keyId: 'key-by-id-test' })
    expect(lookupCalls()).toBe(2)
    invalidateApiKeyCache(hash)
    expect(await validateApiKey(requestWithKey(key))).toMatchObject({ keyId: 'key-by-id-test' })
    expect(lookupCalls()).toBe(3)
  })

  test('the owner\'s role is read on every request, past the key cache: a suspension counts at once', async () => {
    const { key } = await ApiKeyManager.generateApiKey()
    serveKey('key-owner-role')
    expect(await validateApiKey(requestWithKey(key))).toMatchObject({ keyId: 'key-owner-role' })
    db.role = 'suspended' // set elsewhere (another instance, or SQL): this process's key cache still holds the key
    expect(await validateApiKey(requestWithKey(key))).toBeNull()
    expect(lookupCalls()).toBe(1)
    expect(statusReads()).toBe(2)
  })

  test('a key saved while its owner was being deleted is refused', async () => {
    const { key } = await ApiKeyManager.generateApiKey()
    serveKey('key-deleted-owner')
    db.owner = { id: 'u1', email: 'deleted+u1@deleted.invalid' }
    expect(await validateApiKey(requestWithKey(key))).toBeNull()
  })

  test('a request validates its key once, however many callers ask: one lookup and one status read', async () => {
    const { key } = await ApiKeyManager.generateApiKey()
    serveKey('key-once')
    const request = requestWithKey(key)
    await validateApiKey(request)
    await validateApiKey(request)
    expect(statusReads()).toBe(1)
  })
})
