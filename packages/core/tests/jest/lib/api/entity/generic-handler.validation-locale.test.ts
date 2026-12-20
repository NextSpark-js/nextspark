/**
 * Generic Entity Handler — the language of the validation errors (#358)
 *
 * With `api.validationLocale` unset the create/update routes answer in English as always; with a locale (or
 * `'accept-language'`) they answer with the core catalog of that locale. The schema generator is the real one.
 */

import { describe, test, expect, jest, beforeEach } from '@jest/globals'
import { NextResponse } from 'next/server'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'

const mockGetApplicationConfig = jest.fn<() => Promise<unknown>>()
// lib/locale.ts (loaded only for 'accept-language') imports the auth stack, which has no place in this suite
jest.mock('@nextsparkjs/core/lib/auth', () => ({ auth: {} }))
jest.mock('@nextsparkjs/core/lib/auth/session-hint', () => ({ hasSessionCookie: jest.fn() }))
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }))
jest.mock('@nextsparkjs/core/lib/config', () => ({
  getApplicationConfig: () => mockGetApplicationConfig(),
  I18N_CONFIG: { supportedLocales: ['en', 'es', 'fr'], defaultLocale: 'en' },
}))

jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: jest.fn(),
  hasRequiredScope: jest.fn(),
  canBypassTeamContext: jest.fn(),
}))

jest.mock('@nextsparkjs/core/lib/api/entity/resolver', () => ({
  resolveEntityFromUrl: jest.fn(),
  validateEntityOperation: jest.fn(),
}))

jest.mock('@nextsparkjs/core/lib/db', () => ({
  queryWithRLS: jest.fn(),
  mutateWithRLS: jest.fn(),
  queryOneWithRLS: jest.fn(),
}))

jest.mock('@nextsparkjs/core/lib/api/helpers', () => ({
  readJsonObject: async (request: { json: () => Promise<unknown> }) => ({ data: await request.json() }),
  createApiResponse: jest.fn(),
  createApiError: jest.fn(),
  parsePaginationParams: jest.fn(),
  createPaginationMeta: jest.fn(),
  parseMetaParams: jest.fn(),
  parseChildParams: jest.fn(),
  includeEntityMetadata: jest.fn(),
  includeEntityChildren: jest.fn(),
  processEntityMetadata: jest.fn(),
  handleEntityMetadataInResponse: jest.fn(),
  addCorsHeaders: jest.fn(),
  handleCorsPreflightRequest: jest.fn(),
}))

jest.mock('@nextsparkjs/core/lib/permissions/check', () => ({
  checkPermission: jest.fn(),
  publishPermissionFor: () => null,
  declaredPublishPermission: () => null,
}))
jest.mock('@nextsparkjs/core/lib/entities/queries', () => ({ getChildEntities: jest.fn() }))

jest.mock('@nextsparkjs/core/lib/blocks/pattern-resolver', () => ({
  extractPatternIds: jest.fn(),
}))

jest.mock('@nextsparkjs/core/types/pattern-reference', () => ({
  isPatternReference: jest.fn(),
}))

jest.mock('@nextsparkjs/core/lib/services/pattern-usage.service', () => ({
  PatternUsageService: { getExistingPatternIds: jest.fn() },
}))

jest.mock('@nextsparkjs/core/lib/services/subscription.service', () => ({
  SubscriptionService: { canPerformAction: jest.fn() },
}))

jest.mock('@nextsparkjs/core/lib/services/usage.service', () => ({
  UsageService: { track: jest.fn() },
}))

// entity-hooks.ts registers pattern/block-usage tracking as a side effect
// of being imported (`initPatternUsageHooks()` at module scope), which
// pulls in the entity registry and the scheduled-actions system — neither
// relevant here and neither safe to load outside a generated project. It
// only wires ACTION hooks ('entity.created' etc.), so neutralizing it does
// not touch the before_create FILTER hook under test.
jest.mock('@nextsparkjs/core/lib/entities/pattern-usage-hooks', () => ({
  initPatternUsageHooks: jest.fn(),
}))

import { handleGenericCreate, handleGenericUpdate, handleChildCreate } from '@nextsparkjs/core/lib/api/entity/generic-handler'
import { authenticateRequest, hasRequiredScope, canBypassTeamContext } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { resolveEntityFromUrl, validateEntityOperation } from '@nextsparkjs/core/lib/api/entity/resolver'
import { createApiError, addCorsHeaders } from '@nextsparkjs/core/lib/api/helpers'
import { checkPermission } from '@nextsparkjs/core/lib/permissions/check'
import { queryOneWithRLS } from '@nextsparkjs/core/lib/db'
import { getChildEntities } from '@nextsparkjs/core/lib/entities/queries'

const entityConfig = {
  slug: 'items',
  enabled: true,
  names: { singular: 'item', plural: 'Items' },
  fields: [{ name: 'title', type: 'text', required: true, api: { readOnly: false }, display: { label: 'Title', showInForm: true } }],
  access: { public: false, api: true, metadata: false, shared: false },
} as unknown as EntityConfig

const request = (headers: Record<string, string> = {}) =>
  ({
    url: 'http://localhost/api/v1/items',
    nextUrl: { pathname: '/api/v1/items', origin: 'http://localhost' },
    headers: new Headers({ 'x-team-id': 'team-1', ...headers }),
    json: async () => ({}),
  }) as any

async function createMessage(config: Record<string, unknown>, headers: Record<string, string> = {}) {
  mockGetApplicationConfig.mockResolvedValue({ api: config })
  const response = await handleGenericCreate(request(headers))
  expect(response.status).toBe(400)
  return (await response.json()).details[0].message as string
}

describe('generic routes - validation locale', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(resolveEntityFromUrl as jest.Mock).mockResolvedValue({ entityName: 'items', entityConfig, isValidEntity: true })
    ;(validateEntityOperation as jest.Mock).mockReturnValue(true)
    ;(authenticateRequest as jest.Mock).mockResolvedValue({ success: true, type: 'api-key', user: { id: 'user-1', role: 'member' }, scopes: ['items:write'] })
    ;(hasRequiredScope as jest.Mock).mockReturnValue(true)
    ;(canBypassTeamContext as jest.Mock).mockResolvedValue(true)
    ;(checkPermission as jest.Mock).mockResolvedValue(true)
    ;(getChildEntities as jest.Mock).mockReturnValue([{ name: 'notes', config: { fields: [{ name: 'body', type: 'text', required: true, display: { label: 'Body', showInForm: true } }] } }])
    ;(queryOneWithRLS as jest.Mock).mockResolvedValue({ id: 'item-1' })
    ;(createApiError as jest.Mock).mockImplementation(((message: string, status = 400, details?: unknown, code?: string) =>
      NextResponse.json({ success: false, error: message, code, details }, { status })) as any)
    ;(addCorsHeaders as jest.Mock).mockImplementation((async (response: unknown) => response) as any)
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })

  test('unset: English, as always', async () => {
    expect(await createMessage({})).toBe('Title is required')
  })

  test('a fixed locale answers in it', async () => {
    expect(await createMessage({ validationLocale: 'es' })).toBe('Title es obligatorio')
  })

  test('accept-language answers per request, English when the header names no supported locale', async () => {
    expect(await createMessage({ validationLocale: 'accept-language' }, { 'accept-language': 'fr-CA,fr;q=0.9,en;q=0.5' })).toBe('Title est obligatoire')
    expect(await createMessage({ validationLocale: 'accept-language' }, { 'accept-language': 'ja' })).toBe('Title is required')
    expect(await createMessage({ validationLocale: 'accept-language' })).toBe('Title is required')
  })

  test('a locale with no catalog answers in English', async () => {
    expect(await createMessage({ validationLocale: 'xx' })).toBe('Title is required')
  })

  test('update answers in the locale too', async () => {
    mockGetApplicationConfig.mockResolvedValue({ api: { validationLocale: 'es' } })
    const body = { title: '' }
    const response = await handleGenericUpdate({ ...request(), json: async () => body, method: 'PATCH' }, { params: Promise.resolve({ entity: 'items', id: 'item-1' }) })
    const json = await response.json()
    expect(response.status).toBe(400)
    expect(json.details[0].message).toBe('Title es obligatorio')
  })

  test('child routes answer in the locale too', async () => {
    mockGetApplicationConfig.mockResolvedValue({ api: { validationLocale: 'es' } })
    const response = await handleChildCreate(request(), { params: Promise.resolve({ id: 'item-1', childType: 'notes' }) } as any)
    expect(response.status).toBe(400)
    expect((await response.json()).details[0].message).toBe('Body es obligatorio')
  })

  test('a regional locale falls back to its language', async () => {
    expect(await createMessage({ validationLocale: 'es-AR' })).toBe('Title es obligatorio')
  })

  test('a fixed value that is not a locale tag answers in English', async () => {
    expect(await createMessage({ validationLocale: '../x' })).toBe('Title is required')
    expect(await createMessage({ validationLocale: '../messages/es' })).toBe('Title is required')
    expect(await createMessage({ validationLocale: '__proto__' })).toBe('Title is required')
  })

  test('a message the field declares wins, in English too (same text as the form)', async () => {
    const own = { ...entityConfig, fields: [{ ...(entityConfig as any).fields[0], display: { label: 'Title', showInForm: true, validationMessages: { required: 'Falta {label}' } } }] }
    ;(resolveEntityFromUrl as jest.Mock).mockResolvedValue({ entityName: 'items', entityConfig: own, isValidEntity: true })
    expect(await createMessage({})).toBe('Falta Title')
  })

  test('the validation logs of a create and an update carry the field errors, not the request body', async () => {
    const MARKER = 'body-marker-7f3a'
    const previous = process.env.NEXTSPARK_DEBUG
    process.env.NEXTSPARK_DEBUG = 'true' // the update log is debug-only: switch it on so it is checked too
    mockGetApplicationConfig.mockResolvedValue({ api: {} })
    const body = { title: '', note: MARKER }
    try {
      expect((await handleGenericCreate({ ...request(), json: async () => body })).status).toBe(400)
      expect((await handleGenericUpdate({ ...request(), json: async () => body, method: 'PATCH' }, { params: Promise.resolve({ entity: 'items', id: 'item-1' }) })).status).toBe(400)
    } finally {
      if (previous === undefined) delete process.env.NEXTSPARK_DEBUG
      else process.env.NEXTSPARK_DEBUG = previous
    }
    const logged = [...(console.error as jest.Mock).mock.calls, ...(console.log as jest.Mock).mock.calls]
    const validation = logged.filter(call => String(call[0]).includes('Validation failed'))
    expect(validation).toHaveLength(2)
    expect(JSON.stringify(logged)).not.toContain(MARKER)
  })
})
