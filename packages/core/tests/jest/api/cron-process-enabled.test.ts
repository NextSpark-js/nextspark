/**
 * The cron route under scheduledActions.enabled: false answers 200 with processed: 0 and touches nothing (#742),
 * and under enabled: true it cleans up with scheduledActions.retentionDays, not a fixed number.
 * The processor and cleanup are real; only the database and the config are mocked.
 */
import { NextRequest } from 'next/server'
import { queryWithRLS, mutateWithRLS } from '@/core/lib/db'
import { GET } from '../../../src/routes/api/v1/cron/process/route'

jest.mock('@/core/lib/db', () => ({
  queryWithRLS: jest.fn().mockResolvedValue([]),
  mutateWithRLS: jest.fn().mockResolvedValue({ rowCount: 0, rows: [] }),
}))

const mockCfg = { enabled: true, retentionDays: 30, batchSize: 10, defaultTimeout: 30000, concurrencyLimit: 1 }
jest.mock('@/core/lib/config', () => ({ APP_CONFIG_MERGED: { get scheduledActions() { return mockCfg } } }))

const SECRET = 'a-cron-secret-of-reasonable-length'
const call = () => GET(new NextRequest('http://localhost:3000/api/v1/cron/process', { headers: { 'x-cron-secret': SECRET } }))

describe('GET /api/v1/cron/process', () => {
  const saved = process.env.CRON_SECRET
  beforeEach(() => {
    jest.clearAllMocks()
    process.env.CRON_SECRET = SECRET
    mockCfg.enabled = true
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.restoreAllMocks()
    process.env.CRON_SECRET = saved
  })

  it('with enabled: false answers 200 with processed: 0 and does not touch the database', async () => {
    mockCfg.enabled = false
    const response = await call()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.success).toBe(true)
    expect(body.data.processing.processed).toBe(0)
    expect(queryWithRLS).not.toHaveBeenCalled()
    expect(mutateWithRLS).not.toHaveBeenCalled()
  })

  it('cleans up with scheduledActions.retentionDays (30), not a fixed 7', async () => {
    const response = await call()
    expect(response.status).toBe(200)
    const cleanup = (mutateWithRLS as jest.Mock).mock.calls.find(([sql]) => String(sql).includes('DELETE FROM "scheduled_actions"'))
    expect(cleanup).toBeDefined()
    expect(cleanup![1]).toEqual([30])
  })
})
