/** GET /api/v1/cron/process accepts the secret as `Authorization: Bearer` (Vercel Cron) or as `x-cron-secret`. */
import { NextRequest } from 'next/server'

const processPendingActions = jest.fn()
jest.mock('@nextsparkjs/core/lib/scheduled-actions', () => ({
  processPendingActions: (...args: unknown[]) => processPendingActions(...args),
  cleanupOldActions: jest.fn().mockResolvedValue(0),
}))

import { GET } from '../../../src/routes/api/v1/cron/process/route'

const call = (headers: Record<string, string>) =>
  GET(new NextRequest('http://localhost:3000/api/v1/cron/process', { headers }))

describe('GET /api/v1/cron/process authentication', () => {
  const secret = process.env.CRON_SECRET
  beforeEach(() => {
    process.env.CRON_SECRET = 'cron-secret'
    processPendingActions.mockReset().mockResolvedValue({ processed: 0 })
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.restoreAllMocks()
    process.env.CRON_SECRET = secret
  })

  it('accepts Authorization: Bearer', async () => {
    expect((await call({ authorization: 'Bearer cron-secret' })).status).toBe(200)
  })
  it('accepts x-cron-secret', async () => {
    expect((await call({ 'x-cron-secret': 'cron-secret' })).status).toBe(200)
  })
  it('rejects a wrong secret in either header, and no header', async () => {
    expect((await call({ authorization: 'Bearer nope' })).status).toBe(401)
    expect((await call({ 'x-cron-secret': 'nope' })).status).toBe(401)
    expect((await call({ authorization: 'cron-secret' })).status).toBe(401)
    expect((await call({})).status).toBe(401)
    expect(processPendingActions).not.toHaveBeenCalled()
  })

  it('answers 500 and processes nothing when CRON_SECRET is empty or unset, whatever the request sends', async () => {
    for (const value of ['', undefined]) {
      if (value === undefined) delete process.env.CRON_SECRET
      else process.env.CRON_SECRET = value
      for (const headers of [{ 'x-cron-secret': '' }, { authorization: 'Bearer ' }, { authorization: 'Bearer' }, {}]) {
        const response = await call(headers)
        expect(response.status).toBe(500)
        expect(await response.json()).toMatchObject({ code: 'CRON_SECRET_NOT_CONFIGURED' })
      }
    }
    expect(processPendingActions).not.toHaveBeenCalled()
  })
})
