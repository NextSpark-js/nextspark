/**
 * #613: a builder entity with the SEO panel accepts and writes the panel's columns (title, description, keywords,
 * social image, noindex, nofollow), the flags as booleans and the rest as strings, and returns them; an entity
 * without the panel does not. Uses the real schema generator through the harness mock.
 */

import { harness, makeRequest, SESSION_AUTH } from './__helpers__/generic-handler-harness'
import { handleGenericCreate, handleGenericUpdate } from '@/core/lib/api/entity/generic-handler'
import type { EntityConfig } from '@/core/lib/entities/types'

const { mocks } = harness

// #614: the custom fields are stored through MetaService; which entities have a metas table comes from the registry
const mockSetEntityMeta = jest.fn(async () => {})
const mockDeleteEntityMeta = jest.fn(async () => {})
jest.mock('@/core/lib/services/meta.service', () => ({
  MetaService: { setEntityMeta: (...a: unknown[]) => mockSetEntityMeta(...(a as [])), deleteEntityMeta: (...a: unknown[]) => mockDeleteEntityMeta(...(a as [])) },
}))
jest.mock('@/core/types/meta.types', () => ({ getEntityMetaConfig: (type: string) => ({ metaTableName: `${type}_metas` }) }))

type Res = { status: number }
const HEADERS = { 'x-team-id': 'team-1', 'x-builder-source': 'true' }

const field = (name: string) => ({
  name,
  type: 'text',
  required: name === 'title',
  display: { label: name, description: '', showInList: true, showInDetail: true, showInForm: true, order: 1 },
  validation: {},
  api: { searchable: false, sortable: false, readOnly: false },
})

const entity = (builder?: Record<string, unknown>) =>
  ({ slug: 'pages', tableName: 'pages', access: { api: true }, fields: [field('title'), field('slug')], ...(builder ? { builder } : {}) }) as unknown as EntityConfig

const use = (config: EntityConfig) => mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: config, entityName: 'pages' })

const post = (body: Record<string, unknown>) =>
  handleGenericCreate(
    makeRequest({ method: 'POST', url: 'http://localhost/api/v1/pages', headers: HEADERS, body }),
    { params: Promise.resolve({ entity: 'pages' }) }
  ) as unknown as Promise<Res>

const patch = (body: Record<string, unknown>) =>
  handleGenericUpdate(
    makeRequest({ method: 'PATCH', url: 'http://localhost/api/v1/pages/row-1', headers: HEADERS, body }),
    { params: Promise.resolve({ entity: 'pages', id: 'row-1' }) }
  ) as unknown as Promise<Res>

// The entity's own writes, not the audit-log row every request leaves
const writes = (verb: 'INSERT' | 'UPDATE') =>
  mocks.mutateWithRLS.mock.calls.filter(([sql]: [string]) => sql.trimStart().startsWith(verb) && !sql.includes('api_audit_log')) as Array<[string, unknown[]]>
const selects = () => mocks.queryWithRLS.mock.calls.map(([sql]: [string]) => sql).filter((sql: string) => /^\s*SELECT/i.test(sql))

beforeEach(() => {
  harness.reset()
  mocks.authenticateRequest.mockResolvedValue(SESSION_AUTH())
  const { generateEntitySchemas } = jest.requireActual('@/core/lib/entities/schema-generator') as typeof import('@/core/lib/entities/schema-generator')
  mocks.generateEntitySchemas.mockImplementation(generateEntitySchemas)
  mocks.mutateWithRLS.mockResolvedValue({ rows: [{ id: 'row-1', title: 'T', slug: 'about' }] })
})

describe('the SEO panel columns of a builder entity', () => {
  it('update writes the flags and the text columns, trimmed', async () => {
    use(entity({ enabled: true, seo: true }))
    const res = await patch({ noindex: true, nofollow: false, seoTitle: '  A title ', seoDescription: null })
    expect(res.status).toBe(200)
    const [[sql, params]] = writes('UPDATE')
    for (const column of ['noindex', 'nofollow', 'seoTitle', 'seoDescription']) expect(sql).toContain(`"${column}" = `)
    expect(params).toEqual(expect.arrayContaining([true, false, 'A title', null]))
  })

  it('create writes them too, with the panel on by default', async () => {
    use(entity({ enabled: true }))
    const res = await post({ title: 'Home', slug: 'home', noindex: true, ogImage: '/img.png' })
    expect(res.status).toBe(201)
    const [[sql, params]] = writes('INSERT')
    expect(sql).toContain('"noindex"')
    expect(sql).toContain('"ogImage"')
    expect(params).toEqual(expect.arrayContaining([true, '/img.png']))
  })

  it('accepts only booleans for the flags and strings for the text', async () => {
    use(entity({ enabled: true }))
    for (const body of [{ noindex: 'yes' }, { nofollow: 1 }, { seoTitle: 5 }, { ogImage: { url: 'x' } }, { seoTitle: 'x'.repeat(256) }, { seoDescription: 'a\u0000b' }]) {
      expect((await patch(body)).status).toBe(400)
    }
    expect(writes('UPDATE')).toHaveLength(0)
  })

  // #617: the social image is a URL or a stored path, as in any image field
  it('accepts an http(s) URL, a stored path, an empty string or null as the social image', async () => {
    use(entity({ enabled: true }))
    for (const ogImage of ['https://cdn.example.com/a.png', '/uploads/a.png', '', null]) {
      expect((await patch({ ogImage })).status).toBe(200)
    }
    expect(writes('UPDATE')).toHaveLength(4)
  })

  it('refuses a social image that is not a URL or a stored path', async () => {
    use(entity({ enabled: true }))
    for (const ogImage of ['javascript:alert(1)', 'just some text', '//evil.example.com/a.png', 'blob:https://x/1', 'data:image/png;base64,AAAA']) {
      expect((await patch({ ogImage })).status).toBe(400)
      expect((await post({ title: 'Home', slug: 'home', ogImage })).status).toBe(400)
    }
    expect(writes('UPDATE')).toHaveLength(0)
    expect(writes('INSERT')).toHaveLength(0)
  })

  // #622: the refusal names the field and says why, in the first issue, for the editor to show
  it('answers a bad social image with the field and a message in details', async () => {
    use(entity({ enabled: true }))
    const res = (await patch({ ogImage: 'just some text' })) as unknown as { status: number; body: { details: Array<{ path: unknown[]; message: string }> } }
    expect(res.status).toBe(400)
    expect(res.body.details[0]).toMatchObject({ path: ['ogImage'], message: 'Must be an http(s) URL or a path of this app' })
  })

  it('rejects the columns on an entity without the panel or without the builder', async () => {
    for (const config of [entity({ enabled: true, seo: false }), entity()]) {
      use(config)
      expect((await patch({ noindex: true })).status).toBe(400)
      expect((await post({ title: 'Home', slug: 'home', nofollow: true })).status).toBe(400)
    }
    expect(writes('UPDATE')).toHaveLength(0)
    expect(writes('INSERT')).toHaveLength(0)
  })

  it('selects the columns for an entity with the panel only', async () => {
    use(entity({ enabled: true }))
    await post({ title: 'Home', slug: 'home' })
    expect(selects().some((sql: string) => sql.includes('t.noindex') && sql.includes('t."seoTitle"'))).toBe(true)
    mocks.queryWithRLS.mockClear()
    use(entity({ enabled: true, seo: false }))
    await post({ title: 'Home', slug: 'home' })
    expect(selects().some((sql: string) => sql.includes('t.noindex'))).toBe(false)
  })
})

// #614: the custom fields of a builder entity are checked before the row is written and stored after it
describe('the custom fields', () => {
  // The catalog answers whether the metas table exists; the rest is the row the handler reads back
  const withMetaTable = (exists: boolean) =>
    mocks.queryWithRLS.mockImplementation(async (sql: string) => (sql.includes('to_regclass') ? [{ found: exists }] : [{ id: 'row-1', title: 'T', slug: 'about' }]))
  const editor = (customFields: unknown) => ({ title: 'Home', settings: { seo: {}, customFields } })
  beforeEach(() => { mockSetEntityMeta.mockClear(); mockDeleteEntityMeta.mockClear() })

  it('refuses a malformed list with a 400 on create and update, and writes nothing', async () => {
    use(entity({ enabled: true }))
    withMetaTable(true)
    for (const customFields of [[{ key: 'a', value: 3 }], [{ key: 'a', value: '1' }, { key: ' a ', value: '2' }], 'text']) {
      expect((await patch({ metas: { customFields } })).status).toBe(400)
      expect((await post({ title: 'Home', slug: 'home', metas: { customFields } })).status).toBe(400)
    }
    expect((await patch(editor([{ key: 'a', value: 'x'.repeat(2001) }]))).status).toBe(400)
    expect(writes('UPDATE')).toHaveLength(0)
    expect(writes('INSERT')).toHaveLength(0)
    expect(mockSetEntityMeta).not.toHaveBeenCalled()
  })

  it('stores the editor list from settings, cleaned, as a public json meta after the row', async () => {
    use(entity({ enabled: true }))
    withMetaTable(true)
    expect((await patch(editor([{ key: ' color ', value: 'red' }, { key: ' ', value: 'x' }]))).status).toBe(200)
    expect(writes('UPDATE')).toHaveLength(1)
    // in the transaction of the row (the last argument), which commits once (#653)
    expect(mockSetEntityMeta).toHaveBeenCalledWith('pages', 'row-1', 'customFields', [{ key: 'color', value: 'red' }], 'session-user-1', { isPublic: true, dataType: 'json' }, expect.objectContaining({ mutate: expect.any(Function) }))
    expect(mocks.txCommit).toHaveBeenCalledTimes(1)
    expect((await post({ ...editor([{ key: 'a', value: 'b' }]), slug: 'home' })).status).toBe(201)
    expect(mockSetEntityMeta).toHaveBeenLastCalledWith('pages', expect.any(String), 'customFields', [{ key: 'a', value: 'b' }], 'session-user-1', expect.anything(), expect.objectContaining({ mutate: expect.any(Function) }))
    expect(mocks.txCommit).toHaveBeenCalledTimes(2)
  })

  it('an empty list removes the meta on update and writes nothing on create', async () => {
    use(entity({ enabled: true }))
    withMetaTable(true)
    expect((await patch(editor([]))).status).toBe(200)
    expect(mockDeleteEntityMeta).toHaveBeenCalledWith('pages', 'row-1', 'customFields', 'session-user-1', expect.objectContaining({ mutate: expect.any(Function) }))
    mockDeleteEntityMeta.mockClear()
    expect((await post({ ...editor([{ key: '', value: '' }]), slug: 'home' })).status).toBe(201)
    expect(mockDeleteEntityMeta).not.toHaveBeenCalled()
    expect(mockSetEntityMeta).not.toHaveBeenCalled()
  })

  // #653: the list is written with the row, not after it
  it('rolls the row back when the custom fields cannot be written, on update and on create (a 500, nothing saved)', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    use(entity({ enabled: true }))
    withMetaTable(true)
    mockSetEntityMeta.mockRejectedValue(new Error('metas table down'))
    expect((await patch(editor([{ key: 'a', value: 'b' }]))).status).toBe(500)
    expect((await post({ ...editor([{ key: 'a', value: 'b' }]), slug: 'home' })).status).toBe(500)
    expect(mocks.txCommit).not.toHaveBeenCalled()
    expect(mocks.txRollback).toHaveBeenCalledTimes(2)
    mockSetEntityMeta.mockResolvedValue(undefined)
  })

  it('stores no custom fields for a row that is not found, on a save with fields and on one with only metas (#651)', async () => {
    use(entity({ enabled: true }))
    mocks.queryWithRLS.mockImplementation(async (sql: string) => (sql.includes('to_regclass') ? [{ found: true }] : []))
    mocks.mutateWithRLS.mockResolvedValue({ rows: [] })
    expect((await patch(editor([{ key: 'a', value: 'b' }]))).status).toBe(404)
    expect((await patch({ metas: { customFields: [{ key: 'a', value: 'b' }] } })).status).toBe(404)
    expect((await patch({ metas: { customFields: [] } })).status).toBe(404)
    expect(mockSetEntityMeta).not.toHaveBeenCalled()
    expect(mockDeleteEntityMeta).not.toHaveBeenCalled()
  })

  it('a save that carries only settings.customFields works like one that carries metas.customFields (200, not "No fields to update")', async () => {
    use(entity({ enabled: true }))
    withMetaTable(true)
    expect((await patch({ settings: { customFields: [{ key: 'a', value: 'b' }] } })).status).toBe(200)
    expect((await patch({ metas: { customFields: [{ key: 'c', value: 'd' }] } })).status).toBe(200)
    expect(writes('UPDATE')).toHaveLength(0)
    expect(mockSetEntityMeta).toHaveBeenCalledTimes(2)
    expect(mocks.txCommit).toHaveBeenCalledTimes(2)
  })

  it('null clears the custom fields, as an empty list does', async () => {
    use(entity({ enabled: true }))
    withMetaTable(true)
    expect((await patch({ metas: { customFields: null } })).status).toBe(200)
    expect(mockDeleteEntityMeta).toHaveBeenCalledWith('pages', 'row-1', 'customFields', 'session-user-1', expect.anything())
    expect(mockSetEntityMeta).not.toHaveBeenCalled()
  })

  it('a caller who may not create the row is refused (403) before its custom fields are judged (not a 400)', async () => {
    use(entity({ enabled: true }))
    withMetaTable(true)
    mocks.checkPermission.mockResolvedValue(false)
    expect((await post({ title: 'Home', slug: 'home', metas: { customFields: 'text' } })).status).toBe(403)
    expect(writes('INSERT')).toHaveLength(0)
  })

  it('an entity without a metas table refuses fields (400, nothing written) and saves as before without them', async () => {
    // Another entity name: the table found for pages is remembered
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity({ enabled: true }), entityName: 'patterns' })
    withMetaTable(false)
    const refused = await patch(editor([{ key: 'author', value: 'Ana' }]))
    expect(refused.status).toBe(400)
    // the editor tells this refusal from a malformed list by the reason, and says it from its catalog (#628)
    expect((await refused.json()).details[0]).toMatchObject({ path: ['metas', 'customFields'], params: { reason: 'noMetaTable' } })
    expect(writes('UPDATE')).toHaveLength(0)
    expect((await patch(editor([{ key: '', value: '' }]))).status).toBe(200)
    expect(writes('UPDATE')).toHaveLength(1)
    expect(mockSetEntityMeta).not.toHaveBeenCalled()
    expect(mockDeleteEntityMeta).not.toHaveBeenCalled()
  })

  it('leaves another entity alone: it has no custom fields to check or store', async () => {
    use(entity())
    mocks.queryWithRLS.mockResolvedValue([{ id: 'row-1', title: 'T', slug: 'about' }])
    expect((await patch({ metas: { customFields: 'anything' } })).status).toBe(200)
    expect(mockSetEntityMeta).not.toHaveBeenCalled()
  })
})
