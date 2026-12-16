/**
 * The invitation routes for the roles that hold team.members.invite without being an owner or an admin (a role of the
 * project's own, and an app role teams.appRoleBypass lets skip team permissions), through core's real route modules
 * (fixtures/team-invitations/driver.mts) against a throwaway cluster, the app on a connection with RLS. The policy of
 * team_invitations shows an invitation to the invitee and to the owners and admins of its team (migration 050); these
 * roles list, check for a duplicate and cancel on the service connection, after the permission check.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { apiKey, runSteps, type Step } from './_team-invitations'

async function seed(owner: import('pg').Client) {
  await owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES
      ('uo', 'o@example.test', 'Owner', 'member', true),
      ('ua', 'a@example.test', 'Admin', 'member', true),
      ('uc', 'c@example.test', 'Coordinator', 'member', true),
      ('ud', 'd@example.test', 'Developer', 'developer', true),
      ('um', 'm@example.test', 'Member', 'member', true);
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-1', 'Team', 'team-1', 'uo'), ('team-2', 'Team Two', 'team-2', 'uo');
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES
      ('m-uo', 'team-1', 'uo', 'owner'), ('m-ua', 'team-1', 'ua', 'admin'), ('m-uc', 'team-1', 'uc', 'coordinator'),
      ('m-ud', 'team-1', 'ud', 'member'), ('m-um', 'team-1', 'um', 'member'), ('m-uo2', 'team-2', 'uo', 'owner');
    INSERT INTO team_invitations (id, "teamId", email, role, token, "invitedBy", "createdAt") VALUES
      ('inv-x', 'team-1', 'x@example.test', 'member', 'tok-x', 'uo', now() - interval '2 hours'),
      ('inv-y', 'team-1', 'y@example.test', 'viewer', 'tok-y', 'uo', now() - interval '1 hour'),
      ('inv-z', 'team-1', 'z@example.test', 'member', 'tok-z', 'uo', now()),
      ('inv-t2a', 'team-2', 'q@example.test', 'member', 'tok-t2a', 'uo', now()),
      ('inv-t2b', 'team-2', 'r@example.test', 'member', 'tok-t2b', 'uo', now());
  `)
}

const list: Step = { method: 'GET', path: '/api/v1/teams/team-1/invitations', key: '' }

test('a role with team.members.invite lists, is told an invitation exists, cancels, and a failed email removes the row', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await seed(owner)
  const exists = async (id: string) => (await owner.query(`SELECT 1 FROM team_invitations WHERE id = $1`, [id])).rowCount === 1

  // the two who are not owners or admins and may invite are the project's coordinator (a team role) and the developer (an app role that skips team permissions)
  for (const [user, name] of [['uc', 'coordinator'], ['ud', 'developer']] as const) {
    const key = await apiKey(owner, user)
    const [listed, duplicate, cancelled] = runSteps(appUrl, ownerUrl, [
      { ...list, key },
      { method: 'POST', path: '/api/v1/teams/team-1/members', key, body: { email: 'z@example.test', role: 'member' } },
      { method: 'DELETE', path: `/api/v1/teams/team-1/invitations?id=${user === 'uc' ? 'inv-x' : 'inv-y'}`, key },
    ])
    assert.equal(listed.status, 200, `${name}: ${JSON.stringify(listed.body)}`)
    assert.deepEqual(listed.body.data.map((i: any) => i.id).filter((id: string) => id.startsWith('inv-')), user === 'uc' ? ['inv-z', 'inv-y', 'inv-x'] : ['inv-z', 'inv-y'], name)
    assert.equal(listed.body.info.total, 3, name) // the developer's list also holds the one the coordinator created
    assert.ok(listed.body.data.every((i: any) => !('token' in i)), `${name}: the list carries no token`)
    assert.deepEqual([duplicate.status, duplicate.body.code], [409, 'INVITATION_EXISTS'], `${name}: ${JSON.stringify(duplicate.body)}`)
    // an address with a pending invitation to another team only is not a duplicate: the invitation is created and its email is sent
    const [other] = runSteps(appUrl, ownerUrl, [
      { method: 'POST', path: '/api/v1/teams/team-1/members', key, body: { email: user === 'uc' ? 'q@example.test' : 'r@example.test', role: 'member' } },
    ])
    assert.equal(other.status, 201, `${name}: ${JSON.stringify(other.body)}`)
    assert.equal(other.mails.length, 1, name)
    assert.equal(cancelled.status, 200, `${name}: ${JSON.stringify(cancelled.body)}`)
  }
  assert.deepEqual([await exists('inv-x'), await exists('inv-y'), await exists('inv-z')], [false, false, true])

  // the invitation row is removed when its email cannot be sent, for the coordinator as for anyone
  const [failed] = runSteps(appUrl, ownerUrl, [
    { method: 'CREATE', path: 'create', actor: { id: 'uc', email: 'c@example.test' }, teamId: 'team-1', input: { email: 'new@example.test', role: 'member' }, emailFails: true },
  ])
  assert.equal(failed.status, 503, JSON.stringify(failed.body))
  assert.equal((await owner.query(`SELECT 1 FROM team_invitations WHERE email = 'new@example.test'`)).rowCount, 0)
})

test('an admin lists, answers INVITATION_EXISTS and cancels, and a member without the permission is refused and changes nothing', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await seed(owner)
  const admin = await apiKey(owner, 'ua')
  const member = await apiKey(owner, 'um')
  const count = async () => (await owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE "teamId" = 'team-1'`)).rows[0].n

  const [memberList, memberPost, memberDelete] = runSteps(appUrl, ownerUrl, [
    { ...list, key: member },
    { method: 'POST', path: '/api/v1/teams/team-1/members', key: member, body: { email: 'x@example.test', role: 'member' } },
    { method: 'DELETE', path: '/api/v1/teams/team-1/invitations?id=inv-x', key: member },
  ])
  assert.deepEqual([memberList.status, memberList.body.code], [404, 'TEAM_NOT_FOUND'])
  assert.deepEqual([memberPost.status, memberPost.body.error], [403, 'You do not have permission: team.members.invite'])
  assert.equal(memberDelete.status, 403, JSON.stringify(memberDelete.body))
  assert.equal(await count(), 3)

  const [adminList, adminPost, adminDelete] = runSteps(appUrl, ownerUrl, [
    { ...list, key: admin },
    { method: 'POST', path: '/api/v1/teams/team-1/members', key: admin, body: { email: 'y@example.test', role: 'member' } },
    { method: 'DELETE', path: '/api/v1/teams/team-1/invitations?id=inv-z', key: admin },
  ])
  assert.equal(adminList.status, 200, JSON.stringify(adminList.body))
  assert.equal(adminList.body.info.total, 3)
  assert.deepEqual([adminPost.status, adminPost.body.code], [409, 'INVITATION_EXISTS'])
  assert.equal(adminDelete.status, 200, JSON.stringify(adminDelete.body))
  assert.equal(await count(), 2)
})
