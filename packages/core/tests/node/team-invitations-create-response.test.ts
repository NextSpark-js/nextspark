/**
 * POST /api/v1/teams/:teamId/members through core's real route (fixtures/team-invitations/driver.mts) against a
 * throwaway cluster: the 201 lists the invitation's fields, and the accept link goes in the email.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { apiKey, runSteps } from './_team-invitations'

test('creating an invitation answers 201 with its fields and no token, and the email carries the accept link', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('uo', 'o@example.test', 'Owner', 'member', true);
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-1', 'Team', 'team-1', 'uo');
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES ('m-uo', 'team-1', 'uo', 'owner');
  `)
  const key = await apiKey(owner, 'uo')
  const [created] = runSteps(appUrl, ownerUrl, [{ method: 'POST', path: '/api/v1/teams/team-1/members', key, body: { email: 'new@example.test', role: 'member' } }])
  assert.equal(created.status, 201, JSON.stringify(created.body))
  assert.ok(!JSON.stringify(created.body).toLowerCase().includes('token'), JSON.stringify(created.body))
  const row = (await owner.query(`SELECT * FROM team_invitations WHERE email = 'new@example.test'`)).rows[0]
  assert.deepEqual(
    { id: created.body.data.id, teamId: created.body.data.teamId, email: created.body.data.email, role: created.body.data.role, status: created.body.data.status, invitedBy: created.body.data.invitedBy },
    { id: row.id, teamId: 'team-1', email: 'new@example.test', role: 'member', status: 'pending', invitedBy: 'uo' },
  )
  assert.ok(created.body.data.expiresAt)
  assert.equal(created.body.info.created, true)
  assert.equal(created.mails.length, 1)
  assert.ok(created.mails[0].data.acceptUrl.endsWith(`/accept-invite/${row.token}`), created.mails[0].data.acceptUrl)
})
