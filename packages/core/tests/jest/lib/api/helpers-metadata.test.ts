/**
 * #666: an entity without a metas table (patterns) is not asked for its metas, so a `?metas=` read
 * neither queries a missing relation nor logs it.
 */
const mockHasMetaTable = jest.fn()
jest.mock('@/core/lib/entities/custom-fields', () => ({ hasMetaTable: (...a: unknown[]) => mockHasMetaTable(...a) }))
const mockBulk = jest.fn()
const mockSingle = jest.fn()
jest.mock('@/core/lib/services/meta.service', () => ({
  MetaService: {
    getBulkEntityMetas: (...a: unknown[]) => mockBulk(...a),
    getEntityMetas: (...a: unknown[]) => mockSingle(...a),
  },
}))
jest.mock('@/core/lib/api/auth', () => ({ validateApiKey: jest.fn() }))
jest.mock('@/core/lib/auth', () => ({ auth: { api: { getSession: jest.fn() } } }))
jest.mock('@/core/lib/api/rate-limit', () => ({ checkRateLimit: jest.fn(), addRateLimitHeaders: jest.fn(), apiKeyRateLimitResponse: jest.fn() }))
jest.mock('@/core/lib/db', () => ({ mutateWithRLS: jest.fn(), queryWithRLS: jest.fn() }))
jest.mock('@/core/lib/config', () => ({ getApplicationConfig: jest.fn() }))
jest.mock('@/core/lib/services/scope.service', () => ({ ScopeService: {} }))
jest.mock('@/core/lib/entities/registry', () => ({ getEntityConfig: jest.fn() }))
jest.mock('@/core/lib/entities/queries', () => ({ getChildEntities: jest.fn(), getEntity: jest.fn() }))

import { includeEntityMetadata, includeEntityMetadataForSingle } from '@/core/lib/api/helpers'

const params = { includeMetadata: true, includeAll: true }

describe('metas of an entity without a metas table (#666)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockBulk.mockResolvedValue({ a: { k: 'v' } })
    mockSingle.mockResolvedValue({ k: 'v' })
  })

  it('does not read them', async () => {
    mockHasMetaTable.mockResolvedValue(false)
    const list = await includeEntityMetadata('patterns', [{ id: 'a' }], params, 'u')
    const one = await includeEntityMetadataForSingle('patterns', { id: 'a' }, params, 'u')
    expect(list).toEqual([{ id: 'a' }])
    expect(one).toEqual({ id: 'a' })
    expect(mockBulk).not.toHaveBeenCalled()
    expect(mockSingle).not.toHaveBeenCalled()
  })

  it('still reads them when the table exists', async () => {
    mockHasMetaTable.mockResolvedValue(true)
    expect(await includeEntityMetadata('pages', [{ id: 'a' }], params, 'u')).toEqual([{ id: 'a', metas: { k: 'v' } }])
    expect(await includeEntityMetadataForSingle('pages', { id: 'a' }, params, 'u')).toEqual({ id: 'a', metas: { k: 'v' } })
  })
})
