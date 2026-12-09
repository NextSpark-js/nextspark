/**
 * #697: POST /api/v1/users without a `language` creates the user with the project's default language
 * (`i18n.defaultLocale`), like a sign-up does, and not with "en"; a `language` in the body wins.
 */
import { NextRequest, NextResponse } from 'next/server'

jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: async () => ({ success: true, type: 'session', user: { id: 'sa', email: 'sa@x', role: 'superadmin' } }),
  createAuthFailureResponse: () => NextResponse.json({}, { status: 401 }),
  hasRequiredScope: () => true,
}))
jest.mock('@nextsparkjs/core/lib/api/helpers', () => ({
  readJsonObject: async (request: { json: () => Promise<unknown> }) => ({ data: await request.json() }),
  createApiResponse: (data: unknown, _meta?: unknown, status = 200) => NextResponse.json(data, { status }),
  createApiError: (error: string, status: number) => NextResponse.json({ error }, { status }),
  withApiLogging: (handler: unknown) => handler,
  handleCorsPreflightRequest: jest.fn(),
  addCorsHeaders: (response: unknown) => response,
  parseMetaParams: () => ({}),
  processEntityMetadata: jest.fn(),
  parsePaginationParams: () => ({ page: 1, limit: 10, offset: 0 }),
  parseFilters: () => ({}),
  createPaginationMeta: () => ({}),
  includeEntityMetadata: async (_t: string, rows: unknown) => rows,
  handleEntityMetadataInResponse: async (_t: string, entity: unknown) => entity,
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/config', () => ({ I18N_CONFIG: { defaultLocale: 'es' } }))

const mutateWithRLS = jest.fn(async (_sql: string, values: unknown[]) => ({ rows: [{ id: values[0] }] }))
jest.mock('@nextsparkjs/core/lib/db', () => ({
  queryWithRLS: async () => [],
  mutateWithRLS: (...args: [string, unknown[]]) => mutateWithRLS(...args),
}))

import { POST } from '../../../src/routes/api/v1/users/route'

const create = (body: Record<string, unknown>) =>
  POST(new NextRequest('http://localhost/api/v1/users', { method: 'POST', body: JSON.stringify({ email: 'n@x.test', firstName: 'N', lastName: 'N', country: 'AR', ...body }) }), undefined as never)
// INSERT INTO "users" (id, email, "firstName", "lastName", country, image, language, ...): language is the 7th value
const writtenLanguage = () => mutateWithRLS.mock.calls[0][1][6]

beforeEach(() => jest.clearAllMocks())

describe('POST /api/v1/users, the language of the new user (#697)', () => {
  it('is the default locale of the project when the body has none', async () => {
    expect((await create({})).status).toBeLessThan(300)
    expect(writtenLanguage()).toBe('es')
  })

  it('is the one in the body when there is one', async () => {
    expect((await create({ language: 'pt-BR' })).status).toBeLessThan(300)
    expect(writtenLanguage()).toBe('pt-BR')
  })
})
