/**
 * An address that already declined or accepted an invitation to a team can answer a new one, through core's real routes
 * (fixtures/team-invitations/driver.mts) against a throwaway cluster, the app on a connection with RLS: declining twice,
 * and accepting, leaving the team and accepting again, by the token that the invitee's list gives and by the token of
 * the email link; an expired invitation answers 410 more than once. Two pending invitations are still refused.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HAS_POSTGRES } from './_pg-cutover'
import { seedInvitee } from './_team-invitations'

const SKIP = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'

test('declining a second invitation to the same team works, by the list and by the link', { skip: SKIP, timeout: 300000 }, async t => {
  const s = await seedInvitee(t)
  assert.equal(s.invite().status, 201)
  const listed = s.list()
  assert.equal(listed.status, 200, JSON.stringify(listed.body))
  const first = listed.body.data[0]
  assert.ok(first?.token, 'the list gives the invitee the token of the invitation')
  const declined = s.answer(first.token, 'decline')
  assert.equal(declined.status, 200, JSON.stringify(declined.body))

  assert.equal(s.invite().status, 201)
  const second = s.answer(await s.token('pending'), 'decline') // the token of the email link
  assert.equal(second.status, 200, JSON.stringify(second.body))
  assert.equal((await s.owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE status = 'declined'`)).rows[0].n, 2)

  assert.equal(s.invite().status, 201)
  const third = s.answer((s.list()).body.data[0].token, 'decline')
  assert.equal(third.status, 200, JSON.stringify(third.body))
})

test('accepting, leaving the team and accepting a new invitation works, by the list and by the link', { skip: SKIP, timeout: 300000 }, async t => {
  const s = await seedInvitee(t)
  for (const via of ['list', 'link'] as const) {
    assert.equal(s.invite().status, 201)
    const tok = via === 'list' ? (s.list()).body.data[0].token : await s.token('pending')
    const accepted = s.answer(tok, 'accept')
    assert.equal(accepted.status, 201, `${via}: ${JSON.stringify(accepted.body)}`)
    await s.owner.query(`DELETE FROM team_members WHERE "teamId" = 'team-1' AND "userId" = 'ui'`)
  }
  assert.equal((await s.owner.query(`SELECT count(*)::int AS n FROM team_invitations WHERE status = 'accepted'`)).rows[0].n, 2)
})

test('an expired invitation answers 410 for each of two invitations, and two pending ones are still refused', { skip: SKIP, timeout: 300000 }, async t => {
  const s = await seedInvitee(t)
  for (let round = 0; round < 2; round++) {
    assert.equal(s.invite().status, 201)
    await s.expire(`WHERE status = 'pending'`, '1 hour')
    const expired = s.answer(await s.token('pending'), 'accept')
    assert.deepEqual([expired.status, expired.body.code], [410, 'INVITATION_EXPIRED'], `round ${round}: ${JSON.stringify(expired.body)}`)
  }
  assert.equal(s.invite().status, 201)
  const duplicate = s.invite()
  assert.deepEqual([duplicate.status, duplicate.body.code], [409, 'INVITATION_EXISTS'], JSON.stringify(duplicate.body))
})
