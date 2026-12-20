/**
 * DELETE /api/v1/teams/:id with a subscription (#738), through core's real team route (fixtures/team-invitations/
 * driver.mts) against a throwaway cluster, the app on a connection with RLS. A team whose subscription is paid and
 * `active`, `trialing` or `past_due` is refused with 409 TEAM_HAS_PAID_SUBSCRIPTION and stays as it was; a free
 * plan, a canceled subscription or none at all deletes. The last test races the deletion against a paid
 * subscription that is being created in another transaction.
 *
 * Skipped when initdb and pg_ctl are not on the PATH, unless NEXTSPARK_REQUIRE_PG=1: then it fails.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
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
