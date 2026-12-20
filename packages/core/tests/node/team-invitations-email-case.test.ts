/**
 * Invitations by email address, through core's real routes (fixtures/team-invitations/driver.mts) against a throwaway
 * cluster, the app on a connection with RLS: the address is stored in lower case without spaces, and a pending
 * invitation or a member of the same address in another case is found, also among rows stored with capitals.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { apiKey, runSteps } from './_team-invitations'

test('an address in another case is the same address: pending invitations, members, and what is stored', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES
      ('uo', 'o@example.test', 'Owner', 'member', true),
      ('um', 'member@example.test', 'Member', 'member', true),
      ('ux', 'Mixed@Example.test', 'Stored with capitals', 'member', true);
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-1', 'Team', 'team-1', 'uo');
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES
      ('m-uo', 'team-1', 'uo', 'owner'), ('m-um', 'team-1', 'um', 'member'), ('m-ux', 'team-1', 'ux', 'member');
    INSERT INTO team_invitations (id, "teamId", email, role, token, "invitedBy") VALUES
      ('inv-old', 'team-1', 'DEC@example.test', 'member', 'tok-old', 'uo');
  `)
  const key = await apiKey(owner, 'uo')
  const invite = (email: string) => ({ method: 'POST' as const, path: '/api/v1/teams/team-1/members', key, body: { email, role: 'member' } })
  const count = async (where: string) => (await owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE ${where}`)).rows[0].n

  const results = runSteps(appUrl, ownerUrl, [
    invite('dec@example.test'),
    invite('  Dec@Example.TEST '),
    invite('Member@Example.test'),
    invite('mixed@example.test'),
    invite(' New@Example.TEST '),
    invite('NEW@example.test'),
  ])
  const [dec, decSpaces, member, mixed, created, again] = results
  assert.deepEqual([dec.status, dec.body.code], [409, 'INVITATION_EXISTS'], JSON.stringify(dec.body))
  assert.deepEqual([decSpaces.status, decSpaces.body.code], [409, 'INVITATION_EXISTS'], JSON.stringify(decSpaces.body))
  assert.deepEqual([member.status, member.body.code], [409, 'ALREADY_MEMBER'], JSON.stringify(member.body))
  assert.deepEqual([mixed.status, mixed.body.code], [409, 'ALREADY_MEMBER'], JSON.stringify(mixed.body))
  assert.equal(created.status, 201, JSON.stringify(created.body))
  assert.equal(created.body.data.email, 'new@example.test')
  assert.equal(created.mails[0].data.inviteeEmail, 'new@example.test')
  assert.deepEqual([again.status, again.body.code], [409, 'INVITATION_EXISTS'], JSON.stringify(again.body))
  assert.equal(await count(`lower(email) = 'dec@example.test'`), 1)
  assert.equal(await count(`lower(email) = 'new@example.test'`), 1)
  assert.equal(await count(`email <> lower(email)`), 1) // the row that was stored with capitals, untouched
})

test('the invitation email is in the invitee\'s language if they have an account, else the inviter\'s, else the default', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified", language) VALUES
      ('uo', 'o@example.test', 'Owner', 'member', true, 'fr'),
      ('uo2', 'o2@example.test', 'Owner Two', 'member', true, 'xx'),
      ('ues', 'es@example.test', 'Spanish', 'member', true, 'es'),
      ('uxx', 'xx@example.test', 'Unknown', 'member', true, 'xx');
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-1', 'Team', 'team-1', 'uo'), ('team-2', 'Team 2', 'team-2', 'uo2');
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES ('m-uo', 'team-1', 'uo', 'owner'), ('m-uo2', 'team-2', 'uo2', 'owner');
  `)
  const key = await apiKey(owner, 'uo')
  const key2 = await apiKey(owner, 'uo2')
  const invite = (teamId: string, k: typeof key, email: string) => ({ method: 'POST' as const, path: `/api/v1/teams/${teamId}/members`, key: k, body: { email, role: 'member' } })
  const results = runSteps(appUrl, ownerUrl, [
    invite('team-1', key, 'es@example.test'), // the invitee's account: es, over the inviter's fr
    invite('team-1', key, 'nobody@example.test'), // no account: the inviter's fr
    invite('team-1', key, 'xx@example.test'), // an account with a language that is not supported: the inviter's fr
    invite('team-2', key2, 'nobody@example.test'), // no account, and an inviter with an unsupported language: the default
  ])
  assert.deepEqual(results.map(r => r.status), [201, 201, 201, 201], JSON.stringify(results.map(r => r.body)))
  assert.deepEqual(results.map(r => r.mails[0].locale), ['es', 'fr', 'fr', 'en'])
})
