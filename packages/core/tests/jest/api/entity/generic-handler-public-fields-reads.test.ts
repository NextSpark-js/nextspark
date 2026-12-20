/**
 * `access.publicFields`: an anonymous read of a public entity sorts, searches, filters and projects by its public
 * fields only. A field outside the list answers as a field that does not exist (the same rule `access.fieldVisibility`
 * applies to a team role); the columns every public archive orders by (`id`, `createdAt`, `updatedAt`) and the
 * `status` the server already forces to `published` stay available; an entity without `publicFields`, and a signed-in
 * request, behave as before.
 */

import { harness, makeRequest, listUrl, SESSION_AUTH } from './__helpers__/generic-handler-harness'
import { renderToStaticMarkup } from 'react-dom/server'
import { handleGenericList } from '@/core/lib/api/entity/generic-handler'
import { PublicEntityGrid, readAnonymous } from '@/core/components/public/entities/PublicEntityGrid'
import { SYSTEM_TIMESTAMP_FIELDS } from '@/core/lib/entities/system-fields'
import type { EntityConfig } from '@/core/lib/entities/types'

jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
jest.mock('@/core/lib/i18n/public-translations', () => ({
  getPublicLocale: async () => 'en',
  getPublicTranslations: async () => (key: string) => key,
}))

const { mocks } = harness
type Res = { status: number; body: { code?: string; error?: string; data?: unknown } }

const field = (name: string, type = 'text') => ({ name, type, api: { readOnly: false } })
const dated = (name: string) => ({ ...field(name), type: 'datetime' })
const FIELDS = [field('name'), field('title'), field('status'), field('secret'), dated('createdAt'), dated('updatedAt'), { ...field('seen'), type: 'datetime' }, { ...field('shown'), type: 'datetime' }]
const TAXONOMIES = { enabled: true, types: [{ type: 'pet_category', field: 'categories' }, { type: 'pet_tag', field: 'internalTags' }] }

const ENTITY = (access: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  slug: 'pets',
  tableName: 'pets',
  fields: FIELDS,
  access: { api: true, public: true, ...access },
  ...extra,
}) as unknown as EntityConfig

const PUBLIC_FIELDS = ['name', 'status', 'shown']
const SIGNED_OUT = { success: false, type: 'none', user: null }

const use = (entity: EntityConfig) => {
  mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity, entityName: 'pets' })
  mocks.queryOneWithRLS.mockResolvedValue({ id: 'm1' })
}
const list = (params: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  handleGenericList(makeRequest({ url: listUrl(params), headers })) as unknown as Promise<Res>
const sql = () => (mocks.queryWithRLS.mock.calls.find(([text]: [string]) => text.includes('FROM "pets"')) as [string])[0]
const queried = () => mocks.queryWithRLS.mock.calls.some(([text]: [string]) => text.includes('FROM "pets"'))

beforeEach(() => {
  harness.reset()
  mocks.authenticateRequest.mockResolvedValue(SIGNED_OUT)
  mocks.queryWithRLS.mockResolvedValue([{ id: 'pet-1', name: 'Rex' }])
})

describe('an anonymous read of an entity with publicFields', () => {
  beforeEach(() => use(ENTITY({ publicFields: PUBLIC_FIELDS })))

  it.each([
    ['filtering by a field that is not public', { secret: 'x' }, 'INVALID_FILTER'],
    ['sorting by it', { sortBy: 'secret' }, 'INVALID_SORT_FIELD'],
    ['sorting by it with the `sort` alias', { sort: 'secret' }, 'INVALID_SORT_FIELD'],
    ['sorting by the team column', { sortBy: 'teamId' }, 'INVALID_SORT_FIELD'],
    ['filtering by a declared createdAt that is not public', { createdAt: '2026-01-01' }, 'INVALID_FILTER'],
    ['filtering by a declared updatedAt that is not public', { updatedAt: '2026-01-01' }, 'INVALID_FILTER'],
    ['searching with it', { search: 'x', searchField: 'secret' }, 'INVALID_SEARCH_FIELD'],
    ['listing its distinct values', { distinct: 'true', fields: 'secret' }, 'INVALID_FIELD'],
    ['listing the distinct values of another field that is not public', { distinct: 'true', fields: 'title' }, 'INVALID_FIELD'],
    ['listing the distinct values of a declared createdAt that is not public', { distinct: 'true', fields: 'createdAt' }, 'INVALID_FIELD'],
    ['narrowing a distinct list by the parent column', { distinct: 'true', fields: 'name', parentId: 'p1' }, 'INVALID_FILTER'],
  ])('answers 400 when %s, as for a field that does not exist', async (_what, params, code) => {
    const denied = await list(params)
    expect(denied.status).toBe(400)
    expect(denied.body.code).toBe(code)
    expect(queried()).toBe(false)
  })

  it('answers a field that is not public the way it answers one that does not exist', async () => {
    const unknown = await list({ nothing: 'x' })
    const hidden = await list({ secret: 'x' })
    expect([hidden.status, hidden.body.code]).toEqual([unknown.status, unknown.body.code])
    const unknownSort = await list({ sortBy: 'nothing' })
    const hiddenSort = await list({ sortBy: 'secret' })
    expect([hiddenSort.status, hiddenSort.body.code]).toEqual([unknownSort.status, unknownSort.body.code])
  })

  it('keeps the public fields, the base columns an archive orders by and the status it already forces', async () => {
    for (const params of [{ name: 'Rex' }, { status: 'published' }, { sortBy: 'name' }, { sortBy: 'shown' }, { sortBy: 'createdAt' }, { sortBy: 'updatedAt' }, { sort: 'id' }, { distinct: 'true', fields: 'name' }]) {
      mocks.queryWithRLS.mockClear()
      const ok = await list(params)
      expect([params, ok.status]).toEqual([params, 200])
    }
  })

  it('still accepts the `status=published` filter of a public client when status is not public', async () => {
    use(ENTITY({ publicFields: ['name'] }))
    expect((await list({ status: 'published' })).status).toBe(200)
    expect(sql()).toContain(`t."status" = 'published'`)
  })

  it('searches only the public fields among name, title, slug and content', async () => {
    await list({ search: 'x' })
    expect(sql()).toContain('t."name" ILIKE')
    expect(sql()).not.toContain('t."title" ILIKE')
  })

  it('does not select a field that is not public when `fields` asks for it', async () => {
    await list({ fields: 'name,secret' })
    expect(sql()).toContain('t.name')
    expect(sql()).not.toContain('secret')
  })

  it('does not filter by the range of a date field that is not public', async () => {
    await list({ dateField: 'seen', from: '2020-01-01' })
    expect(sql()).not.toContain('t."seen" >=')

    mocks.queryWithRLS.mockClear()
    await list({ dateField: 'shown', from: '2020-01-01' })
    expect(sql()).toContain('t."shown" >=')
  })

  it('does not filter by the range of a declared createdAt that is not public', async () => {
    await list({ dateField: 'createdAt', from: '2020-01-01' })
    expect(sql()).not.toContain('t."createdAt" >=')
  })

  it('ignores an empty parentId and an empty field filter alike', async () => {
    expect((await list({ parentId: '' })).status).toBe(200)
    expect((await list({ secret: '' })).status).toBe(200)
  })

  it('returns the data of a distinct list of a public field', async () => {
    mocks.queryWithRLS.mockResolvedValue([{ value: 'Rex', label: 'Rex', entityType: 'pets' }])
    const res = await list({ distinct: 'true', fields: 'name' })
    expect((res.body.data as unknown[])[0]).toMatchObject({ value: 'Rex', label: 'Rex' })
  })

  it('does not run a query of its own to decide it', async () => {
    await list({ sortBy: 'name' })
    expect(mocks.queryOneWithRLS).not.toHaveBeenCalled()
    expect(mocks.queryWithRLS).toHaveBeenCalledTimes(1)
  })
})

describe('an anonymous read of an entity with two taxonomies, one of them public', () => {
  const visible = () => use(ENTITY({ publicFields: [...PUBLIC_FIELDS, 'categories'] }, { taxonomies: TAXONOMIES }))

  it('filters by the taxonomy parameters, narrowed to the types whose field is public', async () => {
    visible()
    expect((await list({ categoryId: 'c1' })).status).toBe(200)
    const call = mocks.queryWithRLS.mock.calls.find(([text]: [string]) => text.includes('entity_taxonomy_relations')) as [string, unknown[]]
    expect(call[0]).toContain('type = ANY(')
    expect(call[1]).toEqual(expect.arrayContaining(['c1', ['pet_category']]))
  })

  it('refuses them when no taxonomy field is public', async () => {
    use(ENTITY({ publicFields: PUBLIC_FIELDS }, { taxonomies: TAXONOMIES }))
    const denied = await list({ categoryId: 'c1' })
    expect([denied.status, denied.body.code]).toEqual([400, 'INVALID_FILTER'])
  })

  it('does not narrow the filter when every taxonomy field is public', async () => {
    use(ENTITY({ publicFields: [...PUBLIC_FIELDS, 'categories', 'internalTags'] }, { taxonomies: TAXONOMIES }))
    await list({ taxonomyId: 't1' })
    expect(sql()).not.toContain('type = ANY(')
  })

  it('lists an entity whose taxonomies declare no types', async () => {
    use(ENTITY({ publicFields: PUBLIC_FIELDS }, { taxonomies: { enabled: true } }))
    expect((await list()).status).toBe(200)
  })
})

describe('an x-team-id header on a request without a session', () => {
  it('still narrows the list to that team\'s published items', async () => {
    use(ENTITY({ publicFields: PUBLIC_FIELDS }))
    await list({}, { 'x-team-id': 'team-1' })
    expect(sql()).toContain('t."teamId" = $1')
    expect(mocks.queryWithRLS.mock.calls.find(([text]: [string]) => text.includes('FROM "pets"'))![1]).toContain('team-1')
    expect(sql()).toContain(`t."status" = 'published'`)
  })
})

describe('a signed-in request to an entity that hides fields from its role', () => {
  const HEADERS = { 'x-team-id': 'team-1' }
  const hiding = (hideFields: string[]) => ENTITY({ shared: true, fieldVisibility: [{ roles: ['member'], hideFields }] }, { taxonomies: TAXONOMIES })
  const asMember = (entity: EntityConfig) => {
    mocks.authenticateRequest.mockResolvedValue(SESSION_AUTH())
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity, entityName: 'pets' })
    mocks.queryOneWithRLS.mockImplementation(async (text: string) => (text.includes('SELECT role') ? { role: 'member' } : { id: 'm1' }))
  }

  it('still filters by a taxonomy parameter when one taxonomy field is hidden from the role', async () => {
    asMember(hiding(['internalTags']))
    expect((await list({ categoryId: 'c1' }, HEADERS)).status).toBe(200)
    expect(mocks.queryWithRLS.mock.calls.some(([text]: [string]) => text.includes('type = ANY('))).toBe(false)
  })

  it('still accepts a parentId when the role has it hidden, as before', async () => {
    asMember(hiding(['parentId']))
    expect((await list({ distinct: 'true', fields: 'name', parentId: 'p1' }, HEADERS)).status).toBe(200)
  })

  it('refuses to sort by a declared createdAt the role hides, as before', async () => {
    asMember(hiding(['createdAt']))
    expect((await list({ sortBy: 'createdAt' }, HEADERS)).status).toBe(400)
  })
})

describe('what does not change', () => {
  const ALL = { secret: 'x', sortBy: 'secret', search: 'x', searchField: 'secret' }

  it('an entity without publicFields (or with an empty list) answers every field as before', async () => {
    for (const access of [{}, { publicFields: [] }]) {
      use(ENTITY(access))
      expect((await list(ALL)).status).toBe(200)
    }
  })

  it('a signed-in request to an entity with publicFields uses every field', async () => {
    mocks.authenticateRequest.mockResolvedValue(SESSION_AUTH())
    use(ENTITY({ publicFields: PUBLIC_FIELDS, shared: true }))
    expect((await list(ALL, { 'x-team-id': 'team-1' })).status).toBe(200)
  })
})

describe('the public archive page of an entity with publicFields', () => {
  const read = (config: EntityConfig, search: string) => readAnonymous(config, { page: 1, search, sortBy: 'createdAt', sortOrder: 'desc' })
  const render = async (config: EntityConfig, searchParams: Record<string, string> = {}) =>
    renderToStaticMarkup(await PublicEntityGrid({ entityType: 'pets', entitySlug: 'pets', entityConfig: config, searchParams, timestampFields: SYSTEM_TIMESTAMP_FIELDS }))
  const sortable = (name: string) => ({ ...field(name), api: { readOnly: false, sortable: true }, display: { label: name, showInList: true } })
  const withSortable = (access: Record<string, unknown>) => ({ ...ENTITY(access), names: { singular: 'pet', plural: 'Pets' }, fields: [sortable('name'), sortable('secret'), sortable('createdAt'), sortable('updatedAt'), sortable('title'), sortable('status')].map(f => ({ ...f, api: { ...f.api, sortable: ['name', 'secret'].includes(f.name) } })) }) as unknown as EntityConfig

  it('lists it, ordered by creation date, with and without a search', async () => {
    const config = ENTITY({ publicFields: PUBLIC_FIELDS })
    use(config)
    expect(await read(config, '')).not.toBeNull()
    mocks.queryWithRLS.mockClear()
    expect(await read(config, 'rex')).not.toBeNull()
    expect(sql()).toContain('t."name" ILIKE')
    expect(sql()).toContain('ORDER BY t."createdAt" DESC')
  })

  it('shows the search form when a default search field is public, and not when none is', async () => {
    const searchable = withSortable({ publicFields: ['name', 'status'] })
    use(searchable)
    expect(await render(searchable)).toContain('role="search"')

    const none = withSortable({ publicFields: ['status'] })
    use(none)
    mocks.queryWithRLS.mockClear()
    expect(await render(none, { search: 'rex' })).not.toContain('role="search"')
    expect(sql()).not.toContain('ILIKE')
  })

  it('offers only the public fields and the two dates to sort by', async () => {
    const config = withSortable({ publicFields: ['name', 'status'] })
    use(config)
    const html = await render(config)
    expect(html).toContain('sort=name')
    expect(html).toContain(SYSTEM_TIMESTAMP_FIELDS[0].display.label)
    expect(html).toContain('sort=updatedAt')
    expect(html).not.toContain('sort=secret')
  })
})
