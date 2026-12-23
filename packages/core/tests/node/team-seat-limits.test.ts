/**
 * Seat limits and teams.mode on the server (#744), through core's real routes (fixtures/team-invitations/driver.mts)
 * against a throwaway cluster: the plan's team_members limit and teams.options.maxMembersPerTeam bound inviting,
 * accepting and signup-with-invite (a pending invitation holds a seat, accepting uses it); teams.options.maxTeamsPerUser
 * bounds creating a team; single-user mode refuses invitations.
 *
 * The plan limits come from the billing registry mock: free 1 seat, starter 3.
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { apiKey, runSteps } from './_team-invitations'

const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'
const teamsConfig = (teams: Record<string, unknown>) => ({ REGISTRATION_GATES_APP_CONFIG: JSON.stringify({ teams }) })
const MULTI = teamsConfig({ mode: 'multi-tenant' })

/** team-1 owned by `uo` on `plan`, with the plans of the billing registry, users `ui`, `ux`, `uy` and a key for each. */
async function seed(t: Parameters<typeof cutoverDatabase>[0], plan: 'free' | 'starter' = 'free') {
  const db = await cutoverDatabase(t)
  await db.owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES
      ('uo', 'o@example.test', 'Owner', 'member', true),
      ('ui', 'ui@example.test', 'I', 'member', true),
      ('ux', 'ux@example.test', 'X', 'member', true),
      ('uy', 'uy@example.test', 'Y', 'member', true);
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-1', 'Team', 'team-1', 'uo');
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES ('m-uo', 'team-1', 'uo', 'owner');
    INSERT INTO plans (id, slug, name, type) VALUES ('free', 'free', 'Free', 'free'), ('starter', 'starter', 'Starter', 'paid');
    INSERT INTO subscriptions ("teamId", "planId", status, "billingInterval", "currentPeriodStart", "currentPeriodEnd")
      VALUES ('team-1', '${plan}', 'active', 'monthly', now(), now() + interval '30 days');
  `)
  const keys = { uo: await apiKey(db.owner, 'uo'), ui: await apiKey(db.owner, 'ui'), ux: await apiKey(db.owner, 'ux'), uy: await apiKey(db.owner, 'uy') }
  const run = (steps: Parameters<typeof runSteps>[2], env: Record<string, string> = MULTI) => runSteps(db.appUrl, db.ownerUrl, steps, env)
  const invite = (email: string, env?: Record<string, string>) =>
    run([{ method: 'POST', path: '/api/v1/teams/team-1/members', key: keys.uo, body: { email, role: 'member' } }], env)[0]
  const tokenOf = async (email: string) =>
    (await db.owner.query(`SELECT token FROM team_invitations WHERE email = $1 AND status = 'pending'`, [email])).rows[0].token as string
  const membersOf = async () => (await db.owner.query(`SELECT "userId" FROM team_members WHERE "teamId" = 'team-1' ORDER BY "userId"`)).rows.map(r => r.userId as string)
  return { ...db, keys, run, invite, tokenOf, membersOf }
}

test('inviting past the seat limit of the plan is refused, and a pending invitation holds a seat', { skip, timeout: 300000 }, async t => {
  const { invite, owner, run, keys } = await seed(t, 'starter') // 3 seats, 1 used
  const first = await invite('ui@example.test')
  const second = await invite('ux@example.test')
  assert.deepEqual([first.status, second.status], [201, 201], JSON.stringify([first.body, second.body]))
  // owner + two pending invitations: the plan's 3 seats are spoken for
  const third = await invite('uy@example.test')
  assert.equal(third.status, 403, JSON.stringify(third.body))
  assert.equal(third.body.code, 'SEAT_LIMIT_REACHED')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE status = 'pending'`)).rows[0].n, 2)
  // cancelling one gives the seat back
  const [{ id }] = (await owner.query(`SELECT id FROM team_invitations WHERE email = 'ux@example.test'`)).rows
  await run([{ method: 'DELETE', path: `/api/v1/teams/team-1/invitations?id=${id}`, key: keys.uo }])
  assert.equal((await invite('uy@example.test')).status, 201)
})

test('a team over its seats still lists and cancels its pending invitations', { skip, timeout: 300000 }, async t => {
  const { invite, owner, run, keys } = await seed(t, 'starter')
  assert.equal((await invite('ui@example.test')).status, 201)
  // the team goes back to the free plan (1 seat) with the invitation pending
  await owner.query(`UPDATE subscriptions SET "planId" = 'free' WHERE "teamId" = 'team-1'`)
  const [{ id }] = (await owner.query(`SELECT id FROM team_invitations`)).rows
  const [list, cancel] = run([
    { method: 'GET', path: '/api/v1/teams/team-1/invitations', key: keys.uo },
    { method: 'DELETE', path: `/api/v1/teams/team-1/invitations?id=${id}`, key: keys.uo },
  ])
  assert.equal(list.status, 200, JSON.stringify(list.body))
  assert.equal(list.body.data.length, 1)
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body))
})

test('a plan of 1 seat (free) refuses the first invitation', { skip, timeout: 300000 }, async t => {
  const { invite } = await seed(t, 'free')
  const refused = await invite('ui@example.test')
  assert.deepEqual([refused.status, refused.body.code], [403, 'SEAT_LIMIT_REACHED'], JSON.stringify(refused.body))
})

test('the effective limit is the smaller finite of the plan and maxMembersPerTeam; -1 and null mean unlimited', { skip, timeout: 300000 }, async t => {
  const { invite } = await seed(t, 'starter') // plan: 3 seats
  // config 2 < plan 3: owner + 1 invitation fill it
  const capped = teamsConfig({ mode: 'multi-tenant', options: { maxMembersPerTeam: 2 } })
  assert.equal((await invite('ui@example.test', capped)).status, 201)
  const full = await invite('ux@example.test', capped)
  assert.deepEqual([full.status, full.body.code], [403, 'SEAT_LIMIT_REACHED'], JSON.stringify(full.body))
  // config -1 and null leave the plan's 3 seats (one more invitation fits, the next does not)
  assert.equal((await invite('ux@example.test', teamsConfig({ mode: 'multi-tenant', options: { maxMembersPerTeam: -1 } }))).status, 201)
  assert.equal((await invite('uy@example.test', teamsConfig({ mode: 'multi-tenant', options: { maxMembersPerTeam: null } }))).status, 403)
})

test('two accepts of the last seat at once: exactly one joins, the other invitation stays pending', { skip, timeout: 300000 }, async t => {
  const { invite, tokenOf, run, keys, membersOf, owner } = await seed(t, 'starter')
  assert.equal((await invite('ui@example.test')).status, 201)
  assert.equal((await invite('ux@example.test')).status, 201)
  // the config drops to 2 seats after both were invited (owner + 2 invitations > 2): one seat is left for the two
  const [accepts] = run([{
    method: 'ALL',
    path: '/accept',
    steps: [
      { method: 'POST', path: `/api/v1/team-invitations/${await tokenOf('ui@example.test')}/accept`, key: keys.ui },
      { method: 'POST', path: `/api/v1/team-invitations/${await tokenOf('ux@example.test')}/accept`, key: keys.ux },
    ],
  }], teamsConfig({ mode: 'multi-tenant', options: { maxMembersPerTeam: 2 } }))
  const statuses = (accepts.body as Array<{ status: number }>).map(r => r.status).sort()
  assert.deepEqual(statuses, [201, 403], JSON.stringify(accepts.body))
  assert.equal((await membersOf()).length, 2)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE status = 'pending'`)).rows[0].n, 1)
  const refused = (accepts.body as Array<{ status: number; body: { code: string } }>).find(r => r.status === 403)!
  assert.equal(refused.body.code, 'SEAT_LIMIT_REACHED')
})

test('accepting an invitation that holds its seat succeeds (the reservation is used, not counted twice)', { skip, timeout: 300000 }, async t => {
  const { invite, tokenOf, run, keys, membersOf } = await seed(t, 'starter')
  await invite('ui@example.test')
  await invite('ux@example.test') // owner + 2 pending = 3 of 3
  const [accept] = run([{ method: 'POST', path: `/api/v1/team-invitations/${await tokenOf('ui@example.test')}/accept`, key: keys.ui }])
  assert.equal(accept.status, 201, JSON.stringify(accept.body))
  assert.deepEqual(await membersOf(), ['ui', 'uo'])
})

test('signup-with-invite with the team full is refused and creates nothing', { skip, timeout: 300000 }, async t => {
  const { invite, tokenOf, run, owner } = await seed(t, 'starter')
  await invite('new@example.test')
  const token = await tokenOf('new@example.test')
  // the team fills up under the invitation: the config now allows 1 member
  const [signup] = run(
    [{ method: 'POST', path: '/api/v1/auth/signup-with-invite', anon: true, body: { email: 'new@example.test', password: 'Passw0rd!long', firstName: 'N', inviteToken: token } }],
    teamsConfig({ mode: 'multi-tenant', options: { maxMembersPerTeam: 1 } }),
  )
  assert.deepEqual([signup.status, signup.body.code], [403, 'SEAT_LIMIT_REACHED'], JSON.stringify(signup.body))
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM team_members WHERE "teamId" = 'team-1'`)).rows[0].n, 1)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM users WHERE email = 'new@example.test'`)).rows[0].n, 0, 'the account is not created either')
  assert.equal((await owner.query(`SELECT status FROM team_invitations WHERE token = $1`, [token])).rows[0].status, 'pending')
})

test('two signups with invite for the last seat at once: one joins, the other is refused and leaves no account', { skip, timeout: 300000 }, async t => {
  const { invite, tokenOf, run, owner, membersOf } = await seed(t, 'starter')
  assert.equal((await invite('n1@example.test')).status, 201)
  assert.equal((await invite('n2@example.test')).status, 201)
  // the config drops to 2 seats after both were invited: one seat is left for the two invitations
  const signup = async (email: string) => ({
    method: 'POST' as const, path: '/api/v1/auth/signup-with-invite', anon: true as const,
    body: { email, password: 'Passw0rd!long', firstName: 'N', inviteToken: await tokenOf(email) },
  })
  const [signups] = run(
    [{ method: 'ALL', path: '/signups', steps: [await signup('n1@example.test'), await signup('n2@example.test')] }],
    teamsConfig({ mode: 'multi-tenant', options: { maxMembersPerTeam: 2 } }),
  )
  const results = signups.body as Array<{ status: number; body: { code?: string } }>
  assert.deepEqual(results.map(r => r.status).sort(), [201, 403], JSON.stringify(results))
  assert.equal(results.find(r => r.status === 403)!.body.code, 'SEAT_LIMIT_REACHED')
  assert.equal((await membersOf()).length, 2)
  // whether it lost before or after its account was created, the refused signup leaves no account behind
  const accounts = (await owner.query(`SELECT count(*)::int AS n FROM users WHERE email IN ('n1@example.test', 'n2@example.test')`)).rows[0].n
  assert.equal(accounts, 1, 'only the signup that joined has an account')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE status = 'pending'`)).rows[0].n, 1)
})

test('maxTeamsPerUser is enforced when creating a team', { skip, timeout: 300000 }, async t => {
  const { run, keys } = await seed(t, 'starter')
  const config = teamsConfig({ mode: 'multi-tenant', options: { maxTeamsPerUser: 2 } })
  const create = (slug: string) => run([{ method: 'POST', path: '/api/v1/teams', key: keys.uo, body: { name: slug, slug } }], config)[0]
  // `uo` already owns team-1: one more fits, the next does not
  assert.equal((await create('second-team')).status, 201)
  const refused = await create('third-team')
  assert.deepEqual([refused.status, refused.body.code], [403, 'MAX_TEAMS_REACHED'], JSON.stringify(refused.body))
})

test('single-user mode refuses invitations at the API', { skip, timeout: 300000 }, async t => {
  const { invite, owner } = await seed(t, 'starter')
  const refused = await invite('ui@example.test', teamsConfig({ mode: 'single-user' }))
  assert.deepEqual([refused.status, refused.body.code], [403, 'INVITATIONS_DISABLED'], JSON.stringify(refused.body))
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM team_invitations`)).rows[0].n, 0)
})

test('single-user mode refuses to accept an invitation created before, by accept and by signup-with-invite', { skip, timeout: 300000 }, async t => {
  const { invite, tokenOf, run, keys, membersOf, owner } = await seed(t, 'starter')
  assert.equal((await invite('ui@example.test')).status, 201)
  assert.equal((await invite('new@example.test')).status, 201)
  const single = teamsConfig({ mode: 'single-user' })
  const [accept] = run([{ method: 'POST', path: `/api/v1/team-invitations/${await tokenOf('ui@example.test')}/accept`, key: keys.ui }], single)
  assert.deepEqual([accept.status, accept.body.code], [403, 'INVITATIONS_DISABLED'], JSON.stringify(accept.body))
  const [signup] = run(
    [{ method: 'POST', path: '/api/v1/auth/signup-with-invite', anon: true, body: { email: 'new@example.test', password: 'Passw0rd!long', firstName: 'N', inviteToken: await tokenOf('new@example.test') } }],
    single,
  )
  assert.deepEqual([signup.status, signup.body.code], [403, 'INVITATIONS_DISABLED'], JSON.stringify(signup.body))
  assert.deepEqual(await membersOf(), ['uo'])
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM users WHERE email = 'new@example.test'`)).rows[0].n, 0, 'refused before the account is created')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE status = 'pending'`)).rows[0].n, 2)
})
