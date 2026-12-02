/**
 * #613: a builder entity with the SEO panel accepts and writes the panel's columns (title, description, keywords,
 * social image, noindex, nofollow), the flags as booleans and the rest as strings, and returns them; an entity
 * without the panel does not. Uses the real schema generator through the harness mock.
 */

import { harness, makeRequest, SESSION_AUTH } from './__helpers__/generic-handler-harness'
import { handleGenericCreate, handleGenericUpdate } from '@/core/lib/api/entity/generic-handler'
import type { EntityConfig } from '@/core/lib/entities/types'

const { mocks } = harness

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
