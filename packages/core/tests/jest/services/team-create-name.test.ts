/** The team name TeamService.create derives from its owner (#279). */
import { describe, test, expect, jest } from '@jest/globals'

const mockQueryOneWithRLS = jest.fn<() => Promise<unknown>>()
const mockTxQuery = jest.fn(async (..._args: unknown[]) => [{ id: 'team-1' }])
const mockTxQueryOne = jest.fn(async (..._args: unknown[]) => ({ id: 'team-1' }))

jest.mock('@/core/lib/db', () => ({
  queryWithRLS: jest.fn(),
  queryOneWithRLS: mockQueryOneWithRLS,
  getServiceTransactionClient: jest.fn(async () => ({ query: mockTxQuery, queryOne: mockTxQueryOne, commit: jest.fn(), rollback: jest.fn() })),
}))

import { TeamService } from '@/core/lib/services/team.service'

describe('TeamService.create', () => {
  test('a name without a last name leaves no stray space in the team name', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {})
    mockQueryOneWithRLS.mockResolvedValue({ id: 'u1', email: 'ada@example.test', name: 'Ada ' })
    await TeamService.create('u1')
    expect((mockTxQueryOne.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO "teams"'))?.[1] as unknown[])[0]).toBe("Ada's Team")
  })

  test('a blank name falls back to the derived one', async () => {
    mockTxQueryOne.mockClear()
    mockQueryOneWithRLS.mockResolvedValue({ id: 'u1', email: 'ada@example.test', name: 'Ada' })
    await TeamService.create('u1', '   ')
    expect((mockTxQueryOne.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO "teams"'))?.[1] as unknown[])[0]).toBe("Ada's Team")
  })
})
