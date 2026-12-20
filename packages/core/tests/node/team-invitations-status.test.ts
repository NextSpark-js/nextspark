/**
 * GET /api/v1/teams/:teamId/invitations through core's real route module (fixtures/team-invitations/driver.mts)
 * against a throwaway cluster: a status the list does not know is a 400 the caller can read.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'
import { apiKey, runSteps } from './_team-invitations'

test('GET /api/v1/teams/:teamId/invitations answers 400 VALIDATION_ERROR for a status it does not know', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 300000 }, async t => {
  const { owner, appUrl, ownerUrl } = await cutoverDatabase(t)
  await owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('uo', 'o@example.test', 'Owner', 'member', true);
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-1', 'Team', 'team-1', 'uo');
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES ('m-uo', 'team-1', 'uo', 'owner');
    INSERT INTO team_invitations (id, "teamId", email, role, token, "invitedBy", status) VALUES
      ('inv-1', 'team-1', 'a@example.test', 'member', 'tok-1', 'uo', 'pending'),
      ('inv-2', 'team-1', 'b@example.test', 'member', 'tok-2', 'uo', 'declined');
  `)
  const key = await apiKey(owner, 'uo')
  const get = (query: string) => ({ method: 'GET' as const, path: `/api/v1/teams/team-1/invitations${query}`, key })
  const [bogus, empty, declined, noStatus] = runSteps(appUrl, ownerUrl, [get('?status=bogus'), get('?status='), get('?status=declined'), get('')])
  assert.deepEqual([bogus.status, bogus.body.code], [400, 'VALIDATION_ERROR'], JSON.stringify(bogus.body))
  assert.deepEqual([noStatus.status, noStatus.body.data.map((i: any) => i.id)], [200, ['inv-1']])
  assert.deepEqual([empty.status, empty.body.data.map((i: any) => i.id)], [200, ['inv-1']])
  assert.deepEqual([declined.status, declined.body.data.map((i: any) => i.id)], [200, ['inv-2']])
})
