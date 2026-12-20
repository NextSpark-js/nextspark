/**
 * #618: the per-field rules of an entity (`access.fieldVisibility` and `ownershipFilter.fieldGuards`) apply to the
 * SEO columns of a builder entity like to a declared field: a role denied write cannot change them, and a hidden
 * column is not returned to that role by list, read, create or update.
 */

import { harness, makeRequest, listUrl, SESSION_AUTH } from './__helpers__/generic-handler-harness'
import { handleGenericList, handleGenericRead, handleGenericCreate, handleGenericUpdate } from '@/core/lib/api/entity/generic-handler'
import type { EntityConfig } from '@/core/lib/entities/types'

const { mocks } = harness
type Res = { status: number; body: { code?: string; error?: string; data?: unknown } }

const field = (name: string) => ({ name, type: 'text', api: { readOnly: false } })
const ENTITY = (rules: { hide?: string[]; deny?: string[] }, declared: string[] = []) => ({
  slug: 'pages',
  tableName: 'pages',
  builder: { enabled: true },
  fields: [field('title'), field('slug'), ...declared.map(field)],
  access: {
    api: true,
    ...(rules.hide ? { fieldVisibility: [{ roles: ['member'], hideFields: rules.hide }] } : {}),
    ...(rules.deny ? { ownershipFilter: { roles: ['nobody'], field: 'ownerId', fieldGuards: [{ roles: ['member'], denyFields: rules.deny }] } } : {}),
  },
}) as unknown as EntityConfig

const ROW = { id: 'p1', title: 'Home', slug: 'home', seoTitle: 'T', seoDescription: 'D', seoKeywords: 'k', ogImage: '/a.png', noindex: true, nofollow: false }
const HEADERS = { 'x-team-id': 'team-1', 'x-builder-source': 'true' }
const SEO = ['seoTitle', 'seoDescription', 'seoKeywords', 'ogImage', 'noindex', 'nofollow']

const use = (entity: EntityConfig, role: string | null) => {
  mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity, entityName: 'pages' })
  mocks.queryOneWithRLS.mockImplementation(async (sql: string) => {
    if (sql.includes('SELECT id FROM "team_members"')) return { id: 'm1' }
    if (sql.includes('SELECT role FROM "team_members"')) return role ? { role } : null
    return { ...ROW }
  })
}
const entityWrites = () => mocks.mutateWithRLS.mock.calls.filter(([sql]: [string]) => !sql.includes('api_audit_log'))

beforeEach(() => {
  harness.reset()
  mocks.authenticateRequest.mockResolvedValue(SESSION_AUTH())
  const { generateEntitySchemas } = jest.requireActual('@/core/lib/entities/schema-generator') as typeof import('@/core/lib/entities/schema-generator')
  mocks.generateEntitySchemas.mockImplementation(generateEntitySchemas)
  mocks.queryWithRLS.mockResolvedValue([{ ...ROW }])
  mocks.mutateWithRLS.mockResolvedValue({ rows: [{ ...ROW }] })
})

const params = (id?: string) => ({ params: Promise.resolve({ entity: 'pages', ...(id ? { id } : {}) }) })
const list = () => handleGenericList(makeRequest({ url: listUrl({}), headers: HEADERS })) as unknown as Promise<Res>
const read = () => handleGenericRead(makeRequest({ url: 'http://localhost/api/v1/pages/p1', headers: HEADERS }), params('p1')) as unknown as Promise<Res>
const create = (body: Record<string, unknown>) => handleGenericCreate(makeRequest({ method: 'POST', url: 'http://localhost/api/v1/pages', headers: HEADERS, body }), params()) as unknown as Promise<Res>
const update = (body: Record<string, unknown>) => handleGenericUpdate(makeRequest({ method: 'PATCH', url: 'http://localhost/api/v1/pages/p1', headers: HEADERS, body }), params('p1')) as unknown as Promise<Res>

describe('hidden SEO columns', () => {
  it.each([
    ['list', async () => ((await list()).body.data as unknown[])[0]],
    ['read', async () => (await read()).body.data],
    ['create', async () => (await create({ title: 'Home', slug: 'home' })).body.data],
    ['update', async () => (await update({ title: 'Home' })).body.data],
  ])('%s: absent for the role, present for another role', async (_op, run) => {
    use(ENTITY({ hide: ['seoTitle', 'ogImage', 'noindex'] }), 'member')
    const hidden = (await run()) as Record<string, unknown>
    for (const column of ['seoTitle', 'ogImage', 'noindex']) expect(hidden).not.toHaveProperty(column)
    expect(hidden).toMatchObject({ seoDescription: 'D', seoKeywords: 'k', nofollow: false })

    use(ENTITY({ hide: ['seoTitle', 'ogImage', 'noindex'] }), 'owner')
    expect(await run()).toMatchObject(ROW)
  })
})

describe('write-denied SEO columns', () => {
  it.each(SEO.map((column) => [column]))('%s: a denied role gets the same 403 as for a declared field, and nothing is written', async (column) => {
    use(ENTITY({ deny: [column] }), 'member')
    const body = { [column]: column === 'noindex' || column === 'nofollow' ? true : column === 'ogImage' ? '/x.png' : 'x' }
    for (const res of [await update(body), await create({ title: 'Home', slug: 'home', ...body })]) {
      expect(res.status).toBe(403)
      expect(res.body.code).toBe('FIELD_MODIFICATION_DENIED')
      expect(res.body.error).toContain(column)
      expect(res.body.details).toEqual({ fields: [column] }) // the editor names the refused fields from it (#633)
    }
    expect(entityWrites()).toHaveLength(0)
  })

  it('another role, and a body without the column, still write', async () => {
    use(ENTITY({ deny: ['seoTitle'] }), 'owner')
    expect((await update({ seoTitle: 'x' })).status).toBe(200)
    use(ENTITY({ deny: ['seoTitle'] }), 'member')
    expect((await update({ seoDescription: 'x' })).status).toBe(200)
    expect(entityWrites()).toHaveLength(2)
  })

  it('is the same answer for a declared column of the entity', async () => {
    use(ENTITY({ deny: ['seoTitle'] }, ['seoTitle']), 'member')
    const res = await update({ seoTitle: 'x' })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('FIELD_MODIFICATION_DENIED')
  })
})

// #671: a column hidden from the role is not one it writes either
describe('hidden SEO columns on writes', () => {
  it.each(SEO.map((column) => [column]))('%s: a role it is hidden from gets 403 on create and update, and nothing is written', async (column) => {
    use(ENTITY({ hide: [column] }), 'member')
    const body = { [column]: column === 'noindex' || column === 'nofollow' ? true : column === 'ogImage' ? '/x.png' : 'x' }
    for (const res of [await update(body), await create({ title: 'Home', slug: 'home', ...body })]) {
      expect(res.status).toBe(403)
      expect(res.body.code).toBe('FIELD_MODIFICATION_DENIED')
      expect(res.body.details).toEqual({ fields: [column] })
    }
    expect(entityWrites()).toHaveLength(0)
  })

  it('another role, and a body without the column, still write', async () => {
    use(ENTITY({ hide: ['seoDescription'] }), 'owner')
    expect((await update({ seoDescription: 'x' })).status).toBe(200)
    use(ENTITY({ hide: ['seoDescription'] }), 'member')
    expect((await update({ seoTitle: 'x' })).status).toBe(200)
    expect(entityWrites()).toHaveLength(2)
  })
})

// #651: the rows above come from a mock that already has the columns, so they cannot say whether the SELECT asks for them
describe('the SELECT of the SEO columns', () => {
  const sqls = () => [...mocks.queryWithRLS.mock.calls, ...mocks.queryOneWithRLS.mock.calls].map(([sql]: [string]) => sql).filter(sql => /^\s*SELECT/i.test(sql))
  const asksForSeo = () => sqls().some(sql => sql.includes('t."seoTitle"') && sql.includes('t."seoDescription"') && sql.includes('t."seoKeywords"') && sql.includes('t."ogImage"') && sql.includes('t.noindex') && sql.includes('t.nofollow'))

  it.each([
    ['list', () => list()],
    ['read', () => read()],
    ['create', () => create({ title: 'Home', slug: 'home' })],
  ])('%s asks the database for the six columns when the entity has the SEO panel, and for none without it', async (_op, run) => {
    use(ENTITY({}), 'owner')
    await run()
    expect(asksForSeo()).toBe(true)

    mocks.queryWithRLS.mockClear()
    mocks.queryOneWithRLS.mockClear()
    use({ ...ENTITY({}), builder: { enabled: true, seo: false } } as unknown as EntityConfig, 'owner')
    await run()
    expect(sqls().some(sql => sql.includes('t.noindex') || sql.includes('t."seoTitle"'))).toBe(false)
  })
})
