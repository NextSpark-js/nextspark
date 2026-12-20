/**
 * The scheduled-actions processor against a real PostgreSQL (#740): the claim is one atomic statement, so overlapping
 * runs never execute a row twice nor two rows of one lockGroup at once; a row left in `running` is recovered through a
 * lease persisted at claim time (migration 053), never recomputed from the registry; and `maxRetries` is the total
 * number of attempts, as documented.
 *
 * The overlap is forced, not hoped for: the test holds a SHARE ROW EXCLUSIVE lock on the table, which lets both
 * processors read (SELECT ... FOR UPDATE takes ROW SHARE) and blocks every UPDATE, so both are stopped at the point
 * where the old code marked the rows `running` after its SELECT had already committed. Releasing the lock lets them
 * go on together.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as nodeModule from 'node:module'
import { pathToFileURL } from 'node:url'
import type pg from 'pg'
import { cutoverDatabase, HAS_POSTGRES } from './_pg-cutover'

// config-sync needs a generated project; the processor only reads scheduledActions from it
const HAS_HOOKS = typeof (nodeModule as { registerHooks?: unknown }).registerHooks === 'function'
if (HAS_HOOKS) {
  (nodeModule as unknown as { registerHooks: (h: { resolve: (specifier: string, context: unknown, next: (s: string, c: unknown) => unknown) => unknown }) => void }).registerHooks({
    resolve(specifier, context, nextResolve) {
      // processor.ts reaches it through lib/config (./config-sync), the scheduler through config/config-sync
      if (/(^|\/)config-sync$/.test(specifier)) {
        return { url: pathToFileURL(new URL('./_config-sync-stub.ts', import.meta.url).pathname).href, shortCircuit: true }
      }
      // the core handlers load the generated registries; the processor registers them on demand, this test registers its own
      if (specifier === './handlers') {
        return { url: pathToFileURL(new URL('./_core-handlers-stub.ts', import.meta.url).pathname).href, shortCircuit: true }
      }
      return nextResolve(specifier, context)
    },
  })
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function until(condition: () => Promise<boolean> | boolean, what: string, timeoutMs = 15000) {
  const started = Date.now()
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) assert.fail(`timed out waiting for ${what}`)
    await sleep(25)
  }
}
/** A promise that the test settles from outside: the barrier a delayed handler waits on. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>(resolve => { open = resolve })
  return { opened, open }
}

async function setup(t: Parameters<typeof cutoverDatabase>[0]) {
  const db = await cutoverDatabase(t)
  process.env.DATABASE_URL = db.ownerUrl
  delete process.env.DATABASE_SERVICE_URL
  const core = await import('../../src/lib/db')
  const processor = await import('../../src/lib/scheduled-actions/processor')
  const registry = await import('../../src/lib/scheduled-actions/registry')
  const stub = await import('./_config-sync-stub') as { APP_CONFIG_MERGED: { scheduledActions: Record<string, unknown> } }
  t.after(() => core.pool.end())
  t.mock.method(console, 'log', () => {})
  t.mock.method(console, 'warn', () => {})
  t.mock.method(console, 'error', () => {})
  stub.APP_CONFIG_MERGED.scheduledActions = { batchSize: 50, defaultTimeout: 30000, concurrencyLimit: 1 }
  registry.clearActionRegistry()

  const insert = async (id: string, fields: { type?: string, lockGroup?: string | null, maxRetries?: number, scheduledAt?: string } = {}) => {
    await db.owner.query(
      `INSERT INTO scheduled_actions (id, "actionType", status, "scheduledAt", "lockGroup", "maxRetries")
       VALUES ($1, $2, 'pending', COALESCE($3::timestamptz, now() - interval '1 minute'), $4, $5)`,
      [id, fields.type ?? 'test:action', fields.scheduledAt ?? null, fields.lockGroup ?? null, fields.maxRetries ?? 3])
  }
  const row = async (id: string) => (await db.owner.query(`SELECT * FROM scheduled_actions WHERE id = $1`, [id])).rows[0]
  return { ...db, core, processor, registry, config: stub.APP_CONFIG_MERGED, insert, row }
}

/** Holds SHARE ROW EXCLUSIVE on the table until `release()`, once `n` backends are blocked on it. */
async function holdTable(owner: pg.Client, ownerUrl: string, cleanup: (fn: () => Promise<void>) => void) {
  const { default: PgClient } = await import('pg')
  const holder = new PgClient.Client({ connectionString: ownerUrl })
  holder.on('error', () => {})
  await holder.connect()
  cleanup(async () => { await holder.query('ROLLBACK').catch(() => {}); await holder.end().catch(() => {}) }) // a failed assertion must not leave the lock held
  await holder.query('BEGIN')
  await holder.query('LOCK TABLE scheduled_actions IN SHARE ROW EXCLUSIVE MODE')
  return {
    waiting: async () => (await owner.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%scheduled_actions%' AND pid <> pg_backend_pid()`)).rows[0].n as number,
    release: async () => { await holder.query('COMMIT') },
  }
}

// one cluster and one load of lib/db for the file: the module keeps its pools for the life of the process
test('scheduled actions processor against a real PostgreSQL', { skip: (!HAS_POSTGRES || !HAS_HOOKS) && 'initdb/pg_ctl not on PATH', timeout: 600000 }, async (t) => {
  const s = await setup(t)
  const { processPendingActions } = s.processor

  /** A handler that logs its start and end with the time, and waits `gates[id]` if there is one. */
  const audit: { id: string, event: 'start' | 'end', group: string | null }[] = []
  const gates = new Map<string, ReturnType<typeof gate>>()
  const register = (type: string, options: { timeout?: number, delay?: number } = {}) =>
    s.registry.registerScheduledAction(type, async (_payload, action) => {
      audit.push({ id: action.id, event: 'start', group: action.lockGroup })
      await gates.get(action.id)?.opened
      await sleep(options.delay ?? 20)
      audit.push({ id: action.id, event: 'end', group: action.lockGroup })
    }, { timeout: options.timeout })
  const reset = async () => {
    await s.owner.query('DELETE FROM scheduled_actions')
    audit.length = 0
    gates.clear()
    s.registry.clearActionRegistry()
  }
  const executions = (id: string) => audit.filter(e => e.id === id && e.event === 'start').length
  const maxConcurrent = (group: string) => {
    let running = 0
    let max = 0
    for (const e of audit.filter(a => a.group === group)) { running += e.event === 'start' ? 1 : -1; max = Math.max(max, running) }
    return max
  }

  await t.test('two overlapping processors execute each action once', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    const ids = Array.from({ length: 12 }, (_, i) => `once-${i}`)
    for (const id of ids) await s.insert(id)

    const lock = await holdTable(s.owner, s.ownerUrl, fn => t.after(fn))
    const a = processPendingActions(50)
    const b = processPendingActions(50)
    await until(async () => (await lock.waiting()) >= 2, 'both processors to reach their UPDATE')
    await lock.release()
    const [ra, rb] = await Promise.all([a, b])

    for (const id of ids) assert.equal(executions(id), 1, `${id} ran ${executions(id)} times`)
    assert.equal(ra.processed + rb.processed, ids.length, 'every row was processed by exactly one of the two runs')
    assert.deepEqual((await s.owner.query(`SELECT DISTINCT status FROM scheduled_actions`)).rows, [{ status: 'completed' }])
    assert.equal((await s.owner.query(`SELECT max(attempts)::int AS n FROM scheduled_actions`)).rows[0].n, 1)
  })

  await t.test('rows of one lockGroup never run at the same time, across overlapping runs', { timeout: 60000 }, async () => {
    await reset()
    register('test:action', { delay: 60 })
    for (const [i, g] of ['g1', 'g1', 'g1', 'g2', 'g2', null].entries()) {
      await s.insert(`lg-${i}`, { lockGroup: g, scheduledAt: new Date(Date.now() - 60000 + i * 1000).toISOString() })
    }
    const lock = await holdTable(s.owner, s.ownerUrl, fn => t.after(fn))
    const a = processPendingActions(50)
    const b = processPendingActions(50)
    await until(async () => (await lock.waiting()) >= 2, 'both processors to reach their UPDATE')
    await lock.release()
    await Promise.all([a, b])
    // a third run, then a fourth: the groups drain one row per run
    await processPendingActions(50)
    await processPendingActions(50)

    for (const g of ['g1', 'g2']) assert.equal(maxConcurrent(g), 1, `max concurrency of ${g}`)
    for (let i = 0; i < 6; i++) assert.equal(executions(`lg-${i}`), 1, `lg-${i} ran once`)
    assert.deepEqual(
      audit.filter(e => e.group === 'g1' && e.event === 'start').map(e => e.id), ['lg-0', 'lg-1', 'lg-2'], 'the oldest of the group goes first')
  })

  await t.test('a run does not start a lockGroup that another run still has running', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('held-1', { lockGroup: 'held', scheduledAt: new Date(Date.now() - 20000).toISOString() })
    await s.insert('held-2', { lockGroup: 'held', scheduledAt: new Date(Date.now() - 10000).toISOString() })
    await s.insert('free', {})
    gates.set('held-1', gate())

    const first = processPendingActions(50)
    await until(() => executions('held-1') === 1, 'held-1 to be in its handler')
    const second = await processPendingActions(50) // runs while held-1 is `running`
    assert.equal(executions('held-2'), 0, 'held-2 waits for its group')
    assert.equal((await s.row('held-2')).status, 'pending')
    gates.get('held-1')!.open()
    await first
    await processPendingActions(50)
    assert.equal(executions('held-2'), 1)
    assert.equal(maxConcurrent('held'), 1)
    assert.ok(second.processed <= 1, 'the second run only had the ungrouped row to do')
  })

  await t.test('maxRetries is the total number of attempts: 3 means three executions, then failed', { timeout: 60000 }, async () => {
    await reset()
    let calls = 0
    s.registry.registerScheduledAction('test:fails', async () => { calls++; throw new Error('boom') })
    await s.insert('retry-3', { type: 'test:fails', maxRetries: 3 })
    await s.insert('retry-0', { type: 'test:fails', maxRetries: 0 })
    await s.insert('retry-1', { type: 'test:fails', maxRetries: 1 })

    for (let run = 1; run <= 5; run++) {
      await s.owner.query(`UPDATE scheduled_actions SET "scheduledAt" = now() - interval '1 minute' WHERE status = 'pending'`)
      await processPendingActions(50)
    }
    const r3 = await s.row('retry-3')
    assert.equal(r3.status, 'failed')
    assert.equal(r3.attempts, 3, 'attempts of retry-3')
    assert.equal((await s.row('retry-0')).attempts, 1, 'maxRetries 0: one attempt')
    assert.equal((await s.row('retry-0')).status, 'failed')
    assert.equal((await s.row('retry-1')).attempts, 1, 'maxRetries 1: one attempt')
    assert.equal(calls, 3 + 1 + 1, 'handler executions in total')
  })

  await t.test('a running row whose lease expired is recovered: back to pending with attempts left, failed without', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('exp-retry', { maxRetries: 3 })
    await s.insert('exp-last', { maxRetries: 2 })
    await s.owner.query(
      `UPDATE scheduled_actions SET status = 'running', "startedAt" = now() - interval '1 hour', attempts = CASE id WHEN 'exp-retry' THEN 1 ELSE 2 END,
         "leaseExpiresAt" = now() - interval '1 second'`)

    await processPendingActions(50)

    assert.equal(executions('exp-retry'), 1, 'the recovered row ran again in that same run')
    assert.equal((await s.row('exp-retry')).status, 'completed')
    assert.equal((await s.row('exp-retry')).attempts, 2)
    const last = await s.row('exp-last')
    assert.equal(last.status, 'failed')
    assert.equal(executions('exp-last'), 0)
    assert.match(last.errorMessage, /lease/i)
    assert.ok(last.completedAt)
  })

  await t.test('a running row with a live lease is left alone (a handler with a long timeout)', { timeout: 60000 }, async () => {
    await reset()
    register('test:long', { timeout: 10 * 60 * 1000 })
    await s.insert('long-1', { type: 'test:long' })
    gates.set('long-1', gate())

    const first = processPendingActions(50)
    await until(() => executions('long-1') === 1, 'long-1 to be in its handler')
    // the handler has been running for longer than the default timeout plus the margin would allow, by the row's startedAt
    await s.owner.query(`UPDATE scheduled_actions SET "startedAt" = now() - interval '5 minutes' WHERE id = 'long-1'`)
    const lease = (await s.row('long-1')).leaseExpiresAt as Date
    assert.ok(lease.getTime() > Date.now() + 9 * 60 * 1000, 'the lease covers the handler\'s 10 minute timeout')

    await processPendingActions(50)
    assert.equal((await s.row('long-1')).status, 'running')
    assert.equal(executions('long-1'), 1, 'not run a second time')
    gates.get('long-1')!.open()
    await first
    assert.equal((await s.row('long-1')).status, 'completed')
  })

  await t.test('rolling deploy: the lease is the one persisted at claim time, not recomputed from the registry', { timeout: 60000 }, async () => {
    await reset()
    register('test:roll', { timeout: 10 * 60 * 1000 })
    await s.insert('roll-1', { type: 'test:roll' })
    gates.set('roll-1', gate())

    const first = processPendingActions(50) // the old instance claims it with a 10 minute timeout
    await until(() => executions('roll-1') === 1, 'roll-1 to be in its handler')
    const persisted = (await s.row('roll-1')).leaseExpiresAt as Date

    // a new instance: the handler is registered with a short timeout, and later not at all
    for (const next of [{ timeout: 1 }, null]) {
      s.registry.clearActionRegistry()
      if (next) register('test:roll', next)
      s.config.scheduledActions = { ...s.config.scheduledActions, defaultTimeout: 1 }
      await s.owner.query(`UPDATE scheduled_actions SET "startedAt" = now() - interval '2 minutes' WHERE id = 'roll-1'`)
      await sleep(50)
      await processPendingActions(50)
      const now = await s.row('roll-1')
      assert.equal(now.status, 'running', 'not reclaimed before its persisted leaseExpiresAt')
      assert.equal(now.leaseExpiresAt.getTime(), persisted.getTime(), 'the lease is untouched')
      assert.equal(executions('roll-1'), 1)
    }
    s.config.scheduledActions = { ...s.config.scheduledActions, defaultTimeout: 30000 }
    gates.get('roll-1')!.open()
    await first
  })

  await t.test('a claimed row that waited for its turn past its lease is not run twice when another run recovered it', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('q-1', { scheduledAt: new Date(Date.now() - 20000).toISOString() })
    await s.insert('q-2', { scheduledAt: new Date(Date.now() - 10000).toISOString() })
    gates.set('q-1', gate())

    const first = processPendingActions(50) // claims both, runs q-1 and holds q-2 for its turn
    await until(() => executions('q-1') === 1, 'q-1 to be in its handler')
    assert.equal((await s.row('q-2')).status, 'running', 'q-2 is claimed and waiting')
    await s.owner.query(`UPDATE scheduled_actions SET "leaseExpiresAt" = now() - interval '1 second' WHERE id = 'q-2'`)
    await processPendingActions(50) // recovers q-2 and runs it
    assert.equal(executions('q-2'), 1)
    gates.get('q-1')!.open()
    await first // reaches q-2, which is no longer its own

    assert.equal(executions('q-2'), 1, 'q-2 ran once')
    assert.equal(executions('q-1'), 1)
    assert.equal((await s.row('q-2')).status, 'completed')
  })

  for (const outcome of ['succeeds', 'fails'] as const) {
    await t.test(`an old attempt that ${outcome} after another run reclaimed the row changes nothing and is not reported as a success`, { timeout: 60000 }, async () => {
      await reset()
      const attemptGates = new Map<number, ReturnType<typeof gate>>([[1, gate()], [2, gate()]])
      const started: number[] = []
      s.registry.registerScheduledAction('test:suspended', async (_payload, action) => {
        started.push(action.attempts)
        await attemptGates.get(action.attempts)!.opened
        if (action.attempts === 1 && outcome === 'fails') throw new Error('old attempt failed')
      })
      await s.insert('own-1', { type: 'test:suspended', maxRetries: 3 })
      await s.owner.query(`UPDATE scheduled_actions SET "recurringInterval" = 'daily', "recurrenceType" = 'fixed' WHERE id = 'own-1'`)
      const rowsOfType = async () => (await s.owner.query(`SELECT count(*)::int AS n FROM scheduled_actions WHERE "actionType" = 'test:suspended'`)).rows[0].n as number

      const oldRun = processPendingActions(50) // attempt 1, held inside its handler (the process is "suspended")
      await until(() => started.length === 1, 'attempt 1 to be in its handler')
      await s.owner.query(`UPDATE scheduled_actions SET "leaseExpiresAt" = now() - interval '1 second' WHERE id = 'own-1'`)
      const newRun = processPendingActions(50) // recovers the row, reclaims it: attempt 2
      await until(() => started.length === 2, 'attempt 2 to be in its handler')
      const before = await s.row('own-1')
      assert.equal(before.status, 'running')
      assert.equal(before.attempts, 2)

      attemptGates.get(1)!.open() // the old attempt resumes
      const oldResult = await oldRun

      const after = await s.row('own-1')
      assert.equal(after.status, 'running', 'the new attempt is still running')
      assert.equal(after.attempts, 2)
      assert.equal(after.leaseExpiresAt.getTime(), before.leaseExpiresAt.getTime(), 'its lease is untouched')
      assert.equal(after.errorMessage, before.errorMessage)
      assert.equal(after.completedAt, null)
      assert.equal(await rowsOfType(), 1, 'no recurrence was scheduled by the old attempt')
      assert.deepEqual(oldResult, { processed: 0, succeeded: 0, failed: 0, errors: [] }, 'the old run reports nothing for it')

      attemptGates.get(2)!.open()
      const newResult = await newRun
      assert.equal(newResult.succeeded, 1)
      assert.equal((await s.row('own-1')).status, 'completed')
      assert.equal(await rowsOfType(), 2, 'the attempt that owned the row scheduled the one recurrence')
    })
  }

  /** What the DevTools Run route does with a row: claim it by id, run it, report executed only for the owner. */
  const manualRun = async (id: string) => {
    const claimed = await s.processor.claimActionById(id)
    if (!claimed) return { executed: false, claimed: false }
    return { executed: await s.processor.executeAction(claimed), claimed: true }
  }

  await t.test('a manual run claims the row and really executes the handler once', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('man-1', { scheduledAt: new Date(Date.now() + 3600000).toISOString() }) // not due yet: a manual run is immediate

    assert.deepEqual(await manualRun('man-1'), { executed: true, claimed: true })

    assert.equal(executions('man-1'), 1)
    const row = await s.row('man-1')
    assert.equal(row.status, 'completed')
    assert.equal(row.attempts, 1)
    assert.equal(row.leaseExpiresAt, null)
    assert.deepEqual(await manualRun('man-1'), { executed: false, claimed: false }, 'a completed row cannot be run again')
  })

  await t.test('a manual run and a cron run on the same row execute the handler once, and only the owner reports it', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('man-2')

    const lock = await holdTable(s.owner, s.ownerUrl, fn => t.after(fn))
    const manual = manualRun('man-2')
    const cron = processPendingActions(50)
    await until(async () => (await lock.waiting()) >= 2, 'the manual and the cron claim to be blocked')
    await lock.release()
    const [m, c] = await Promise.all([manual, cron])

    assert.equal(executions('man-2'), 1, 'the handler ran once')
    assert.equal((await s.row('man-2')).attempts, 1)
    assert.equal(Number(m.executed) + c.succeeded, 1, 'exactly one of them reports it executed')
    assert.equal(m.executed, m.claimed)
    assert.equal(c.processed, m.claimed ? 0 : 1)
  })

  await t.test('a manual run is refused while another row of its lockGroup is running', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('mg-1', { lockGroup: 'mg', scheduledAt: new Date(Date.now() - 20000).toISOString() })
    await s.insert('mg-2', { lockGroup: 'mg', scheduledAt: new Date(Date.now() - 10000).toISOString() })
    gates.set('mg-1', gate())

    const cron = processPendingActions(50)
    await until(() => executions('mg-1') === 1, 'mg-1 to be in its handler')
    assert.deepEqual(await manualRun('mg-2'), { executed: false, claimed: false })
    assert.equal((await s.row('mg-2')).status, 'pending')
    assert.equal(executions('mg-2'), 0)

    gates.get('mg-1')!.open()
    await cron
    assert.deepEqual(await manualRun('mg-2'), { executed: true, claimed: true }, 'allowed once the group is free')
    assert.equal(maxConcurrent('mg'), 1)
  })

  await t.test('cron on the oldest row and a manual run on a younger row of one lockGroup, released together: at most one runs', { timeout: 60000 }, async () => {
    await reset()
    register('test:action', { delay: 100 })
    await s.insert('mx-x', { lockGroup: 'mx', scheduledAt: new Date(Date.now() - 20000).toISOString() })
    await s.insert('mx-y', { lockGroup: 'mx', scheduledAt: new Date(Date.now() - 10000).toISOString() })

    const lock = await holdTable(s.owner, s.ownerUrl, fn => t.after(fn))
    const cron = processPendingActions(50)
    const manual = manualRun('mx-y')
    await until(async () => (await lock.waiting()) >= 2, 'the cron and the manual claim to be blocked')
    await lock.release()
    const [c, m] = await Promise.all([cron, manual])

    assert.deepEqual(m, { executed: false, claimed: false }, 'the younger row is refused while an older one is pending')
    assert.equal(c.succeeded, 1)
    assert.equal(executions('mx-x'), 1)
    assert.equal(executions('mx-y'), 0)
    assert.equal(maxConcurrent('mx'), 1)
    assert.equal((await s.row('mx-y')).status, 'pending')
  })

  await t.test('two manual runs at once on two not-yet-due rows of one lockGroup: at most one runs', { timeout: 60000 }, async () => {
    await reset()
    register('test:action', { delay: 100 })
    await s.insert('mm-1', { lockGroup: 'mm', scheduledAt: new Date(Date.now() + 3600000).toISOString() })
    await s.insert('mm-2', { lockGroup: 'mm', scheduledAt: new Date(Date.now() + 7200000).toISOString() })

    const lock = await holdTable(s.owner, s.ownerUrl, fn => t.after(fn))
    const first = manualRun('mm-1')
    const second = manualRun('mm-2')
    await until(async () => (await lock.waiting()) >= 2, 'both manual claims to be blocked')
    await lock.release()
    const results = await Promise.all([first, second])

    assert.equal(results.filter(r => r.executed).length, 1, 'exactly one ran')
    assert.equal(results.filter(r => !r.claimed).length, 1, 'the other was refused')
    assert.equal(maxConcurrent('mm'), 1)
    assert.equal(audit.filter(e => e.event === 'start').length, 1)
  })

  await t.test('a manual run on the oldest row of a group works, a not-yet-due older row does not block it', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('mo-1', { lockGroup: 'mo', scheduledAt: new Date(Date.now() - 20000).toISOString() })
    await s.insert('mo-2', { lockGroup: 'mo', scheduledAt: new Date(Date.now() - 10000).toISOString() })
    await s.insert('mo-3', { lockGroup: 'mo2', scheduledAt: new Date(Date.now() + 3600000).toISOString() })
    await s.insert('mo-4', { lockGroup: 'mo2', scheduledAt: new Date(Date.now() + 7200000).toISOString() })

    assert.deepEqual(await manualRun('mo-2'), { executed: false, claimed: false }, 'not the oldest')
    assert.deepEqual(await manualRun('mo-1'), { executed: true, claimed: true }, 'the oldest')
    assert.deepEqual(await manualRun('mo-2'), { executed: true, claimed: true }, 'now the oldest')
    assert.deepEqual(await manualRun('mo-4'), { executed: true, claimed: true }, 'an older row that is not due does not block')
  })

  await t.test('a legacy running row (no lease) is recovered from startedAt + defaultTimeout + margin', { timeout: 60000 }, async () => {
    await reset()
    register('test:action')
    await s.insert('old-1')
    await s.insert('old-2')
    await s.owner.query(
      `UPDATE scheduled_actions SET status = 'running', attempts = 1, "leaseExpiresAt" = NULL,
         "startedAt" = CASE id WHEN 'old-1' THEN now() - interval '1 hour' ELSE now() - interval '5 seconds' END`)

    await processPendingActions(50)

    assert.equal(executions('old-1'), 1, 'the old one is recovered and runs again')
    assert.equal((await s.row('old-1')).status, 'completed')
    assert.equal(executions('old-2'), 0, 'the recent one is not touched')
    assert.equal((await s.row('old-2')).status, 'running')
  })
})
