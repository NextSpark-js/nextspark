/**
 * GET /api/v1/team-invitations through core's real route module (fixtures/team-invitations/driver.mts) against a
 * throwaway cluster with core's migrations, the app on a connection with RLS (app_login) and the service connection as
 * the owner: the caller sees their own invitations with the team and the inviter, whoever they are invited by.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { apiKey, runSteps, type Step } from './_team-invitations'

test('GET /api/v1/team-invitations lists the caller\'s invitations with their team and inviter, and nobody else\'s', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await owner.query(`
    INSERT INTO users (id, email, "firstName", "lastName", role, "emailVerified") VALUES
      ('uo', 'o@example.test', 'Owner', 'One', 'member', true),
      ('u2', 'o2@example.test', NULL, NULL, 'member', true),
      ('uinv', 'Inv@Example.test', 'Invitee', NULL, 'member', true),
      ('uother', 'other@example.test', 'Other', NULL, 'member', true);
    INSERT INTO users (id, email, "firstName", role, "emailVerified") VALUES ('uunv', 'unv@example.test', 'Unverified', 'member', false);
    INSERT INTO teams (id, name, slug, "ownerId", "deletedAt") VALUES
      ('team-1', 'Team One', 'team-one', 'uo', NULL),
      ('team-2', 'Team Two', 'team-two', 'u2', NULL),
      ('team-gone', 'Team Gone', 'team-gone', 'uo', now());
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES
      ('m-uo', 'team-1', 'uo', 'owner'), ('m-u2', 'team-2', 'u2', 'owner'), ('m-uo2', 'team-gone', 'uo', 'owner');
    INSERT INTO team_invitations (id, "teamId", email, role, status, token, "invitedBy", "createdAt") VALUES
      ('inv-1', 'team-1', 'inv@example.test', 'member', 'pending', 'tok-1', 'uo', now() - interval '3 hours'),
      ('inv-2', 'team-2', 'INV@EXAMPLE.TEST', 'viewer', 'pending', 'tok-2', 'u2', now() - interval '2 hours'),
      ('inv-gone', 'team-gone', 'inv@example.test', 'member', 'pending', 'tok-3', 'uo', now() - interval '1 hour'),
      ('inv-declined', 'team-1', 'inv@example.test', 'member', 'declined', 'tok-4', 'uo', now() - interval '4 hours'),
      ('inv-other', 'team-1', 'other@example.test', 'member', 'pending', 'tok-5', 'uo', now()),
      ('inv-unv', 'team-1', 'unv@example.test', 'member', 'pending', 'tok-6', 'uo', now());
  `)
  const invitee = await apiKey(owner, 'uinv')
  const other = await apiKey(owner, 'uother')
  const get = (key: string, query = ''): Step => ({ method: 'GET', path: `/api/v1/team-invitations${query}`, key })

  const [list, page1, page2, declined, otherList, overflow] = runSteps(appUrl, ownerUrl, [
    get(invitee), get(invitee, '?limit=1&page=1'), get(invitee, '?limit=1&page=2'), get(invitee, '?status=declined'), get(other),
    get(invitee, '?page=9'),
  ])
  assert.equal(list.status, 200, JSON.stringify(list.body))
  // newest first; the team and the inviter come with each row; the deleted team's invitation and the other person's are out
  assert.deepEqual(list.body.data.map((i: any) => i.id), ['inv-2', 'inv-1'])
  assert.deepEqual(
    list.body.data.map((i: any) => [i.teamName, i.teamSlug, i.inviterName, i.inviterEmail, i.role, i.status]),
    [['Team Two', 'team-two', '', 'o2@example.test', 'viewer', 'pending'], ['Team One', 'team-one', 'Owner One', 'o@example.test', 'member', 'pending']],
  )
  assert.equal(list.body.info.total, 2)
  assert.deepEqual([page1.body.data.map((i: any) => i.id), page1.body.info.total, page1.body.info.page], [['inv-2'], 2, 1])
  assert.deepEqual([page2.body.data.map((i: any) => i.id), page2.body.info.total, page2.body.info.page], [['inv-1'], 2, 2])
  assert.deepEqual([declined.body.data.map((i: any) => i.id), declined.body.info.total], [['inv-declined'], 1])
  assert.deepEqual([otherList.body.data.map((i: any) => i.id), otherList.body.info.total], [['inv-other'], 1])
  assert.deepEqual([overflow.body.data, overflow.body.info.total], [[], 2])
  // the list carries credentials: no cache keeps it
  assert.equal(list.cacheControl, 'private, no-store')

  // a session of the invitee (a real Better Auth session) lists theirs with the token; an API key lists them without it
  const unverified = await apiKey(owner, 'uunv')
  const [session, key, unverifiedSession, unverifiedKey] = runSteps(appUrl, ownerUrl, [
    { method: 'GET', path: '/api/v1/team-invitations', sessionOf: 'uinv' },
    get(invitee),
    { method: 'GET', path: '/api/v1/team-invitations', sessionOf: 'uunv' },
    get(unverified),
  ])
  assert.equal(session.status, 200, JSON.stringify(session.body))
  assert.deepEqual(session.body.data.map((i: any) => [i.id, i.token]), [['inv-2', 'tok-2'], ['inv-1', 'tok-1']])
  assert.equal(session.cacheControl, 'private, no-store')
  assert.ok(key.body.data.length === 2 && key.body.data.every((i: any) => !('token' in i)))
  // the list is of a verified email: an account that has not verified theirs lists nothing, whatever it authenticates with
  for (const result of [unverifiedSession, unverifiedKey]) {
    assert.equal(result.status, 200, JSON.stringify(result.body))
    assert.deepEqual([result.body.data, result.body.info.total], [[], 0])
  }
})
