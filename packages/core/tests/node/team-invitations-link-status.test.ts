/**
 * What an invitation link says once it was answered, through core's real route (fixtures/team-invitations/driver.mts)
 * against a throwaway cluster: the status goes before the expiry date, so an accepted or declined invitation older than
 * its expiry is not "expired"; a pending one past it is.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES } from './_pg-cutover'
import { runSteps, seedInvitee } from './_team-invitations'

const SKIP = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'

test('a link whose invitation was accepted or declined is not "expired" after the expiry date', { skip: SKIP, timeout: 300000 }, async t => {
  const s = await seedInvitee(t)
  assert.equal(s.invite().status, 201)
  const declinedToken = await s.token('pending')
  assert.equal(s.answer(declinedToken, 'decline').status, 200)
  assert.equal(s.invite().status, 201)
  const acceptedToken = await s.token('pending')
  assert.equal(s.answer(acceptedToken, 'accept').status, 201)
  await s.expire('', '30 days')
  const get = (tok: string) => runSteps(s.appUrl, s.ownerUrl, [{ method: 'GET', path: `/api/v1/team-invitations/${tok}`, key: s.inviteeKey }])[0]
  const [declined, accepted] = [get(declinedToken), get(acceptedToken)]
  assert.deepEqual([declined.status, declined.body.code], [409, 'INVITATION_DECLINED'], JSON.stringify(declined.body))
  assert.deepEqual([accepted.status, accepted.body.code], [409, 'INVITATION_ACCEPTED'], JSON.stringify(accepted.body))
})

test('a pending invitation that is past its expiry date still answers INVITATION_EXPIRED', { skip: SKIP, timeout: 300000 }, async t => {
  const s = await seedInvitee(t)
  assert.equal(s.invite().status, 201)
  await s.expire('', '1 hour')
  const got = runSteps(s.appUrl, s.ownerUrl, [{ method: 'GET', path: `/api/v1/team-invitations/${await s.token('pending')}`, key: s.inviteeKey }])[0]
  assert.deepEqual([got.status, got.body.code], [410, 'INVITATION_EXPIRED'], JSON.stringify(got.body))
})
