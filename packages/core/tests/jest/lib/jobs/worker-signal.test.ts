/**
 * The jobs worker hands each scheduled-action handler a third argument (#741): `{ signal }`, and the signal is the
 * AbortSignal pg-boss created for that job, so a handler that honours it stops when pg-boss expires the job.
 * pg-boss is replaced by a controlled fake: no database.
 */
import { describe, test, expect, jest } from '@jest/globals'

type WorkHandler = (jobs: Array<{ id: string; data: unknown; retryCount: number; signal?: AbortSignal }>) => Promise<void>
const captured: { work?: WorkHandler } = {}

jest.mock('pg-boss', () => ({
  PgBoss: class {
    on() {}
    async start() {}
    async stop() {}
    async getQueue() { return null }
    async createQueue() {}
    async updateQueue() {}
    async work(_name: string, _options: unknown, handler: WorkHandler) { captured.work = handler; return 'worker-id' }
    async schedule() {}
    async unschedule() {}
    async getSchedules() { return [] }
  }
}))

import { startJobsWorker } from '@/core/lib/jobs/worker'

describe('jobs worker handler context', () => {
  const start = async (handler: (...args: unknown[]) => Promise<void>) => {
    await startJobsWorker({
      connectionString: 'postgresql://unused',
      config: { enabled: true, queues: { 'send-report': { handler: 'report:send' } } },
      getHandler: () => ({ name: 'report:send', handler: handler as never }),
      log: () => {},
    })
    return captured.work!
  }

  test("the handler's third argument carries the job's own AbortSignal", async () => {
    const handler = jest.fn(async (..._args: unknown[]) => {})
    const work = await start(handler)
    const controller = new AbortController()

    await work([{ id: 'job-1', data: { a: 1 }, retryCount: 0, signal: controller.signal }])

    expect(handler).toHaveBeenCalledTimes(1)
    const [payload, action, context] = handler.mock.calls[0] as [unknown, { id: string }, { signal: AbortSignal }]
    expect(payload).toEqual({ a: 1 })
    expect(action.id).toBe('job-1')
    expect(context.signal).toBe(controller.signal)
  })

  test('a handler sees the abort pg-boss raises on its job', async () => {
    let aborted = false
    const work = await start(async (...args: unknown[]) => {
      const { signal } = args[2] as { signal: AbortSignal }
      await new Promise<void>(resolve => signal.addEventListener('abort', () => { aborted = true; resolve() }))
    })
    const controller = new AbortController()
    const running = work([{ id: 'job-2', data: {}, retryCount: 0, signal: controller.signal }])
    controller.abort()
    await running
    expect(aborted).toBe(true)
  })

  test('a job without a signal still gets a usable one that is not aborted', async () => {
    const handler = jest.fn(async (..._args: unknown[]) => {})
    const work = await start(handler)
    await work([{ id: 'job-3', data: {}, retryCount: 0 }])
    expect((handler.mock.calls[0][2] as { signal: AbortSignal }).signal.aborted).toBe(false)
  })
})
