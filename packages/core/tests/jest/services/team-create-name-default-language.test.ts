/** TeamService.create names the personal team in the project's default language (#649). */
import { describe, test, expect, jest } from '@jest/globals'

const mockQueryOneWithRLS = jest.fn<() => Promise<unknown>>()
const mockTxQuery = jest.fn(async (..._args: unknown[]) => [{ id: 'team-1' }])
const mockTxQueryOne = jest.fn(async (..._args: unknown[]) => ({ id: 'team-1' }))

jest.mock('@/core/lib/db', () => ({
  queryWithRLS: jest.fn(),
  queryOneWithRLS: mockQueryOneWithRLS,
  getServiceTransactionClient: jest.fn(async () => ({ query: mockTxQuery, queryOne: mockTxQueryOne, commit: jest.fn(), rollback: jest.fn() })),
}))
jest.mock('@/core/lib/config', () => ({ I18N_CONFIG: { defaultLocale: 'es' }, TEAMS_CONFIG: { mode: 'multi-tenant' } }))

import { TeamService } from '@/core/lib/services/team.service'

describe('TeamService.create in a project whose default language is es', () => {
  test('the personal team is named in Spanish', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {})
    mockQueryOneWithRLS.mockResolvedValue({ id: 'u1', email: 'ada@example.test', name: 'Ada' })
    await TeamService.create('u1')
    expect((mockTxQueryOne.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO "teams"'))?.[1] as unknown[])[0]).toBe('Equipo de Ada')
  })
})
