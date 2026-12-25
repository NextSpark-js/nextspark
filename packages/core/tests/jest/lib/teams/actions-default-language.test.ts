/** createTeam names the personal team in the project's default language (#649). */
import { describe, test, expect, jest } from '@jest/globals'

const mockQueryOneWithRLS = jest.fn<() => Promise<unknown>>()
const mockTxQuery = jest.fn(async (..._args: unknown[]) => [{ id: 'team-1' }])

jest.mock('@/core/lib/db', () => ({
  queryWithRLS: jest.fn(),
  queryOneWithRLS: mockQueryOneWithRLS,
  getServiceTransactionClient: jest.fn(async () => ({ query: mockTxQuery, commit: jest.fn(), rollback: jest.fn() })),
}))
jest.mock('@/core/lib/config', () => ({ I18N_CONFIG: { defaultLocale: 'es' } }))

import { createTeam } from '@/core/lib/teams/actions'

describe('createTeam in a project whose default language is es', () => {
  test('the personal team is named in Spanish', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {})
    mockQueryOneWithRLS.mockResolvedValue({ id: 'u1', email: 'ada@example.test', name: 'Ada' })
    await createTeam('u1')
    expect((mockTxQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO "teams"'))?.[1] as unknown[])[0]).toBe('Equipo de Ada')
  })
})
