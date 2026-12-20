/**
 * Metadata updates apply the same filters as other updates: a request that only carries `metas` selects the row with
 * the team and owner filters of the UPDATE, and stores nothing when no row matches (#651: the writer is a spy, not a no-op).
 */

import { harness, makeRequest, SESSION_AUTH } from './__helpers__/generic-handler-harness'
import { handleGenericUpdate } from '@/core/lib/api/entity/generic-handler'
import type { EntityConfig } from '@/core/lib/entities/types'

const { mocks } = harness

const field = (name: string) => ({
  name,
  type: 'text',
  required: name === 'title',
  display: { label: name, description: '', showInList: true, showInDetail: true, showInForm: true, order: 1 },
  validation: {},
  api: { searchable: false, sortable: false, readOnly: false },
})

const entity = (access: Record<string, unknown>) =>
  ({ slug: 'notes', tableName: 'notes', access: { api: true, ...access }, fields: [field('title')] }) as unknown as EntityConfig

const patchMetas = () =>
  handleGenericUpdate(
    makeRequest({ method: 'PATCH', url: 'http://localhost/api/v1/notes/row-1', headers: { 'x-team-id': 'team-1' }, body: { metas: { label: 'x' } } }),
    { params: Promise.resolve({ entity: 'notes', id: 'row-1' }) }
  ) as unknown as Promise<{ status: number }>

const rowSelect = () => mocks.queryWithRLS.mock.calls.find(([sql]: [string]) => /FROM "notes" WHERE id = \$1/.test(sql)) as [string, unknown[]] | undefined

beforeEach(() => {
  harness.reset()
  mocks.authenticateRequest.mockResolvedValue(SESSION_AUTH())
  mocks.mutateWithRLS.mockResolvedValue({ rows: [] })
})

describe('an update that carries only metas', () => {
  it('selects the row with the team and owner filters on a private entity', async () => {
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity({}), entityName: 'notes' })
    mocks.queryWithRLS.mockResolvedValue([{ id: 'row-1', title: 'T' }])
    expect((await patchMetas()).status).toBe(200)
    const [sql, params] = rowSelect() as [string, unknown[]]
    expect(sql).toContain('"teamId" = $2')
    expect(sql).toContain('"userId" = $3')
    expect(params).toEqual(['row-1', 'team-1', 'session-user-1'])
  })

  it('filters by team only on a shared entity', async () => {
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity({ shared: true }), entityName: 'notes' })
    mocks.queryWithRLS.mockResolvedValue([{ id: 'row-1', title: 'T' }])
    expect((await patchMetas()).status).toBe(200)
    const [sql, params] = rowSelect() as [string, unknown[]]
    expect(sql).not.toContain('"userId"')
    expect(params).toEqual(['row-1', 'team-1'])
  })

  it('adds the role ownership filter for a role it applies to', async () => {
    const ownership = { roles: ['member'], field: 'assignedTo' }
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity({ shared: true, ownershipFilter: ownership }), entityName: 'notes' })
    mocks.queryWithRLS.mockResolvedValue([{ id: 'row-1', title: 'T' }])
    expect((await patchMetas()).status).toBe(200)
    const [sql, params] = rowSelect() as [string, unknown[]]
    expect(sql).toContain('"assignedTo" = $3')
    expect(params).toEqual(['row-1', 'team-1', 'session-user-1'])
  })

  it('leaves the role ownership filter out with the admin bypass, as the UPDATE does', async () => {
    mocks.canBypassTeamContext.mockResolvedValue(true)
    const ownership = { roles: ['member'], field: 'assignedTo' }
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity({ shared: true, ownershipFilter: ownership }), entityName: 'notes' })
    mocks.queryWithRLS.mockResolvedValue([{ id: 'row-1', title: 'T' }])
    expect((await patchMetas()).status).toBe(200)
    const [sql, params] = rowSelect() as [string, unknown[]]
    expect(sql).not.toContain('"assignedTo"')
    expect(params).toEqual(['row-1', 'team-1'])
  })

  it('answers 404 and stores nothing when no row matches', async () => {
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity({}), entityName: 'notes' })
    mocks.queryWithRLS.mockResolvedValue([])
    expect((await patchMetas()).status).toBe(404)
    // the metadata writer itself is the spy (the harness no longer replaces it with a no-op): it is never asked
    expect(mocks.processEntityMetadata).not.toHaveBeenCalled()
  })

  it('stores the metas of the row it found, for the signed-in user', async () => {
    mocks.resolveEntityFromUrl.mockResolvedValue({ isValidEntity: true, entityConfig: entity({}), entityName: 'notes' })
    mocks.queryWithRLS.mockResolvedValue([{ id: 'row-1', title: 'T' }])
    expect((await patchMetas()).status).toBe(200)
    expect(mocks.processEntityMetadata).toHaveBeenCalledTimes(1)
    expect(mocks.processEntityMetadata).toHaveBeenCalledWith('notes', 'row-1', { label: 'x' }, 'session-user-1')
  })
})
