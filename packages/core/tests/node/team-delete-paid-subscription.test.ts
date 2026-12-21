/**
 * DELETE /api/v1/teams/:id with a subscription (#738), through core's real team route (fixtures/team-invitations/
 * driver.mts) against a throwaway cluster, the app on a connection with RLS. A team whose subscription is paid and
 * `active`, `trialing` or `past_due` is refused with 409 TEAM_HAS_PAID_SUBSCRIPTION and stays as it was; a free
 * plan, a canceled subscription or none at all deletes. The last test races the deletion against a paid
 * subscription that is being created in another transaction.
 *
 * Skipped when initdb and pg_ctl are not on the PATH, unless NEXTSPARK_REQUIRE_PG=1: then it fails.
 */
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { apiKey, runSteps, runStepsAsync } from './_team-invitations'

const skip = !HAS_POSTGRES && !process.env.NEXTSPARK_REQUIRE_PG && 'initdb/pg_ctl not on PATH'

async function seed(owner: import('pg').Client, teams: Array<[id: string, plan: 'free' | 'pro' | null, status?: string]>) {
  await owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('uo', 'o@example.test', 'Owner', 'member', true);
    INSERT INTO plans (id, slug, name, type) VALUES ('plan-free', 'free-738', 'Free', 'free'), ('plan-pro', 'pro-738', 'Pro', 'paid');
  `)
  for (const [id, plan, status] of teams) {
    await owner.query(`INSERT INTO teams (id, name, slug, "ownerId") VALUES ($1, $1, $1, 'uo')`, [id])
    await owner.query(`INSERT INTO team_members (id, "teamId", "userId", role) VALUES ($1, $2, 'uo', 'owner')`, ['m-' + id, id])
    // a trigger may give the team a subscription of its own: the case under test replaces it
    await owner.query(`DELETE FROM subscriptions WHERE "teamId" = $1`, [id])
    if (plan) await subscribe(owner, id, plan, status!)
  }
}

const subscribe = (client: import('pg').Client, teamId: string, plan: 'free' | 'pro', status: string) =>
  client.query(
    `INSERT INTO subscriptions ("teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "paymentProvider", "externalSubscriptionId")
     VALUES ($1, $2, $3, now(), now() + interval '30 days', $4, $5)`,
    [teamId, plan === 'pro' ? 'plan-pro' : 'plan-free', status, plan === 'pro' ? 'stripe' : null, plan === 'pro' ? `sub_${teamId}` : null],
  )

const deletedAt = async (owner: import('pg').Client, id: string) =>
  (await owner.query(`SELECT "deletedAt" FROM teams WHERE id = $1`, [id])).rows[0].deletedAt as Date | null

test('a paid subscription that is active, trialing or past due refuses the deletion with 409; free, canceled and none delete', { skip, timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await seed(owner, [
    ['t-active', 'pro', 'active'], ['t-trialing', 'pro', 'trialing'], ['t-past-due', 'pro', 'past_due'],
    ['t-free', 'free', 'active'], ['t-canceled', 'pro', 'canceled'], ['t-none', null],
  ])
  const key = await apiKey(owner, 'uo', ['teams:read', 'teams:write', 'teams:delete'])
  const ids = ['t-active', 't-trialing', 't-past-due', 't-free', 't-canceled', 't-none']
  const results = runSteps(appUrl, ownerUrl, ids.map(id => ({ method: 'DELETE' as const, path: `/api/v1/teams/${id}`, key })))

  for (const [i, id] of ids.slice(0, 3).entries()) {
    assert.equal(results[i].status, 409, `${id}: ${JSON.stringify(results[i].body)}`)
    assert.equal(results[i].body.code, 'TEAM_HAS_PAID_SUBSCRIPTION', id)
    assert.match(results[i].body.error, /cancel/i, `${id}: the message tells the owner to cancel first`)
    assert.equal(await deletedAt(owner, id), null, `${id} is not deleted`)
    assert.equal((await owner.query(`SELECT 1 FROM team_members WHERE "teamId" = $1`, [id])).rowCount, 1, `${id} keeps its members`)
  }
  for (const [i, id] of ids.slice(3).entries()) {
    assert.equal(results[i + 3].status, 200, `${id}: ${JSON.stringify(results[i + 3].body)}`)
    assert.notEqual(await deletedAt(owner, id), null, `${id} is deleted`)
  }
})

test('a paid subscription that is created while the team is being deleted is not left behind: the deletion waits for it and is refused', { skip, timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await seed(owner, [['t-race', 'free', 'active']])
  const key = await apiKey(owner, 'uo', ['teams:read', 'teams:write', 'teams:delete'])

  // the subscription is created (and not yet committed) in a transaction of its own
  await owner.query('BEGIN')
  await owner.query(`UPDATE subscriptions SET status = 'canceled' WHERE "teamId" = 't-race'`)
  await subscribe(owner, 't-race', 'pro', 'active')

  let settled = false
  const deletion = runStepsAsync(appUrl, ownerUrl, [{ method: 'DELETE', path: '/api/v1/teams/t-race', key }]).finally(() => { settled = true })
  // wait until the deletion is blocked behind that transaction (or has finished, which is the failure)
  const watcher = (await import('pg')).default
  const probe = new watcher.Client({ connectionString: ownerUrl })
  probe.on('error', () => {})
  await probe.connect()
  t.after(() => probe.end())
  const deadline = Date.now() + 30000
  while (!settled && Date.now() < deadline) {
    const waiting = await probe.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid()`)
    if (waiting.rowCount) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  await owner.query('COMMIT')

  const [result] = await deletion
  assert.equal(result.status, 409, JSON.stringify(result.body))
  assert.equal(result.body.code, 'TEAM_HAS_PAID_SUBSCRIPTION')
  assert.equal(await deletedAt(owner, 't-race'), null, 'the team is not deleted')
  assert.equal((await owner.query(`SELECT 1 FROM subscriptions WHERE "teamId" = 't-race' AND status = 'active'`)).rowCount, 1)
})

async function connectTo(t: TestContext, url: string) {
  const client = new pg.Client({ connectionString: url })
  client.on('error', () => {})
  await client.connect()
  t.after(() => client.end())
  return client
}

/** Waits until `count` backends wait on a lock of the given kind ('advisory' or anything else for a row lock). */
async function waitForWaiters(probe: pg.Client, count: number, kind: 'advisory' | 'row', stop: () => boolean = () => false) {
  const where = kind === 'advisory' ? `wait_event = 'advisory'` : `wait_event_type = 'Lock' AND wait_event <> 'advisory'`
  const deadline = Date.now() + 30000
  while (!stop() && Date.now() < deadline) {
    const waiting = await probe.query(`SELECT 1 FROM pg_stat_activity WHERE ${where} AND pid <> pg_backend_pid()`)
    if ((waiting.rowCount ?? 0) >= count) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

test('a canceled paid subscription reactivated before, during or after the deletion never ends active on a deleted team', { skip, timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await seed(owner, [['t-before', 'pro', 'canceled'], ['t-during', 'pro', 'canceled'], ['t-after', 'pro', 'canceled']])
  const key = await apiKey(owner, 'uo', ['teams:read', 'teams:write', 'teams:delete'])
  const probe = await connectTo(t, ownerUrl)
  const writer = await connectTo(t, ownerUrl)
  const activate = (client: pg.Client, id: string) => client.query(`UPDATE subscriptions SET status = 'active' WHERE "teamId" = $1`, [id])
  const del = (id: string) => runStepsAsync(appUrl, ownerUrl, [{ method: 'DELETE', path: `/api/v1/teams/${id}`, key }])
  const status = async (id: string) => (await owner.query(`SELECT status FROM subscriptions WHERE "teamId" = $1`, [id])).rows[0]?.status as string | undefined
  // the pause: a statement trigger on the member delete, which the deletion runs after its recheck and before its commit
  await owner.query(`
    CREATE FUNCTION pause_team_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_lock(738); PERFORM pg_advisory_unlock(738); RETURN NULL; END $$;
    CREATE TRIGGER pause_team_delete BEFORE DELETE ON team_members FOR EACH STATEMENT EXECUTE FUNCTION pause_team_delete();
  `)

  // before: the reactivation is in flight (it holds the team row) when the deletion starts: the deletion waits, rechecks, and is refused
  await writer.query('BEGIN')
  await activate(writer, 't-before')
  let settled = false
  const before = del('t-before').finally(() => { settled = true })
  await waitForWaiters(probe, 1, 'row', () => settled)
  await writer.query('COMMIT')
  const [refused] = await before
  assert.equal(refused.status, 409, JSON.stringify(refused.body))
  assert.equal(await deletedAt(owner, 't-before'), null)
  assert.equal(await status('t-before'), 'active')

  // during: the deletion has rechecked (nothing billing) and is paused before its commit; the reactivation waits for the team row, then finds the team deleted
  await owner.query('SELECT pg_advisory_lock(738)')
  settled = false
  const during = del('t-during').finally(() => { settled = true })
  await waitForWaiters(probe, 1, 'advisory', () => settled)
  const late = activate(writer, 't-during').then(() => null, (error: Error & { code?: string }) => error)
  await waitForWaiters(probe, 1, 'row')
  assert.equal(await status('t-during'), 'canceled', 'the reactivation has not gone through while the deletion holds the team')
  await owner.query('SELECT pg_advisory_unlock(738)')
  const [deleted] = await during
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body))
  const refusal = await late
  assert.equal(refusal?.code, '23514', 'the reactivation is refused once the deletion commits')
  assert.notEqual(await deletedAt(owner, 't-during'), null)
  assert.equal(await status('t-during'), 'canceled')

  // after: the team is deleted already
  const [done] = await del('t-after')
  assert.equal(done.status, 200, JSON.stringify(done.body))
  await assert.rejects(activate(writer, 't-after'), (error: Error & { code?: string }) => error.code === '23514')
  assert.equal(await status('t-after'), 'canceled')

  // the invariant: no billing paid subscription on a deleted team
  const bad = await owner.query(`SELECT s."teamId" FROM subscriptions s JOIN teams tm ON tm.id = s."teamId" JOIN plans p ON p.id = s."planId"
    WHERE tm."deletedAt" IS NOT NULL AND p.type <> 'free' AND s.status IN ('active', 'trialing', 'past_due')`)
  assert.equal(bad.rowCount, 0)
})

test('a free plan, a cancellation and a renewal of a billing row are not blocked on a deleted team', { skip, timeout: 300000 }, async t => {
  const { owner } = await cutoverDatabase(t)
  await seed(owner, [['t-free', 'free', 'canceled'], ['t-paid', 'pro', 'active']])
  await owner.query(`UPDATE teams SET "deletedAt" = now()`)
  await owner.query(`UPDATE subscriptions SET status = 'active' WHERE "teamId" = 't-free'`)
  await owner.query(`UPDATE subscriptions SET "currentPeriodEnd" = now() + interval '60 days' WHERE "teamId" = 't-paid'`)
  await owner.query(`UPDATE subscriptions SET status = 'canceled' WHERE "teamId" = 't-paid'`)
  await assert.rejects(owner.query(`UPDATE subscriptions SET status = 'past_due' WHERE "teamId" = 't-paid'`), (e: Error & { code?: string }) => e.code === '23514')
})
