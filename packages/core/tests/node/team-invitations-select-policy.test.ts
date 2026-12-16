/**
 * Who reads team_invitations on the RLS-enforced connection (the documented nextspark_app cutover): the person an
 * invitation is addressed to and the owners and admins of its team (migration 050). The statements are the ones the
 * invitation routes send. Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type pg from 'pg'
import { CORE, HAS_POSTGRES, cutoverDatabase, asUser } from './_pg-cutover'

const MIGRATION = '050_team_invitations_select_policy.sql'

async function seed(owner: pg.Client) {
  await owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES
      ('owna', 'owna@example.test', 'Owner A', 'member', true),
      ('adma', 'adma@example.test', 'Admin A', 'member', true),
      ('mema', 'mema@example.test', 'Member A', 'member', true),
      ('viewa', 'viewa@example.test', 'Viewer A', 'member', true),
      ('coorda', 'coorda@example.test', 'Coordinator A', 'member', true),
      ('ownb', 'ownb@example.test', 'Owner B', 'member', true),
      ('inv', 'Inv@Example.test', 'Invitee', 'member', true),
      ('outsider', 'outsider@example.test', 'Outsider', 'member', true);
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-a', 'Team A', 'team-a', 'owna'), ('team-b', 'Team B', 'team-b', 'ownb');
    INSERT INTO team_members ("teamId", "userId", role) VALUES
      ('team-a', 'owna', 'owner'), ('team-a', 'adma', 'admin'), ('team-a', 'mema', 'member'),
      ('team-a', 'viewa', 'viewer'), ('team-a', 'coorda', 'coordinator'), ('team-b', 'ownb', 'owner');
    INSERT INTO team_invitations (id, "teamId", email, role, token, "invitedBy") VALUES
      ('inv-a', 'team-a', 'inv@example.test', 'member', 'token-a', 'owna'),
      ('inv-a2', 'team-a', 'new@example.test', 'member', 'token-a2', 'owna'),
      ('inv-b', 'team-b', 'new@example.test', 'member', 'token-b', 'ownb'),
      ('inv-m', 'team-b', 'mema@example.test', 'member', 'token-m', 'ownb');
  `)
}

test('owners and admins read their team\'s invitations; the invitee reads their own; nobody else reads any', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 240000 }, async t => {
  const { owner, app } = await cutoverDatabase(t)
  await seed(owner)
  const as = asUser(app)
  const ids = async (user: string) => (await as(user, 'SELECT id FROM "team_invitations" ORDER BY id')).rows.map(r => r.id)

  assert.deepEqual(await ids('owna'), ['inv-a', 'inv-a2'])
  assert.deepEqual(await ids('adma'), ['inv-a', 'inv-a2'])
  assert.deepEqual(await ids('ownb'), ['inv-b', 'inv-m'])
  // a member, a viewer and a role of the project's own read none of team A's; a member reads the one addressed to them
  assert.deepEqual(await ids('mema'), ['inv-m'])
  assert.deepEqual(await ids('viewa'), [])
  assert.deepEqual(await ids('coorda'), [])
  assert.deepEqual(await ids('outsider'), [])
  // the invitee, whatever the case of their email, reads theirs and nothing else
  assert.deepEqual(await ids('inv'), ['inv-a'])
  assert.equal((await as('inv', `SELECT token FROM "team_invitations" WHERE id = 'inv-a'`)).rows[0].token, 'token-a')
  assert.equal((await as('mema', `SELECT token FROM "team_invitations" WHERE id = 'inv-a2'`)).rowCount, 0)
})

test('the writes of the invitation routes keep working: create, accept, decline, expire, cancel and the join that claims one', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 240000 }, async t => {
  const { owner, app } = await cutoverDatabase(t)
  await seed(owner)
  await owner.query(`INSERT INTO team_invitations (id, "teamId", email, role, token, "invitedBy", "expiresAt") VALUES
    ('inv-old', 'team-b', 'outsider@example.test', 'member', 'token-old', 'ownb', now() - interval '1 day'),
    ('inv-dec', 'team-b', 'inv@example.test', 'member', 'token-dec', 'ownb', now() + interval '1 day')`)
  const as = asUser(app)
  const status = async (id: string) => (await owner.query(`SELECT status FROM team_invitations WHERE id = $1`, [id])).rows[0]?.status ?? null

  // create (RETURNING needs the new row to be visible to its inviter) by an admin and by an owner
  const created = await as('adma', `INSERT INTO "team_invitations" ("teamId", email, role, status, token, "invitedBy", "expiresAt")
    VALUES ('team-a', 'c1@example.test', 'member', 'pending', 'token-c1', 'adma', now() + interval '7 days') RETURNING *`)
  assert.equal(created.rows[0].token, 'token-c1')
  assert.equal((await as('owna', `INSERT INTO "team_invitations" ("teamId", email, role, status, token, "invitedBy", "expiresAt")
    VALUES ('team-a', 'c2@example.test', 'viewer', 'pending', 'token-c2', 'owna', now() + interval '7 days') RETURNING *`)).rowCount, 1)
  // a member does not create one
  await assert.rejects(as('mema', `INSERT INTO "team_invitations" ("teamId", email, role, status, token, "invitedBy")
    VALUES ('team-a', 'c3@example.test', 'member', 'pending', 'token-c3', 'mema') RETURNING *`), /row-level security/)

  // the invitee: decline (UPDATE ... RETURNING), mark an expired one expired, accept
  const declined = await as('inv', `UPDATE "team_invitations" SET status = 'declined', "declinedAt" = NOW(), "updatedAt" = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`, ['inv-dec'])
  assert.equal(declined.rowCount, 1)
  assert.equal((await as('outsider', `UPDATE "team_invitations" SET status = 'expired', "updatedAt" = CURRENT_TIMESTAMP WHERE id = 'inv-old'`)).rowCount, 1)
  assert.equal((await as('inv', `UPDATE "team_invitations" SET status = 'accepted', "acceptedAt" = NOW(), "updatedAt" = CURRENT_TIMESTAMP WHERE id = 'inv-a'`)).rowCount, 1)
  assert.deepEqual([await status('inv-dec'), await status('inv-old'), await status('inv-a')], ['declined', 'expired', 'accepted'])

  // an owner or admin marks one expired and cancels one; a member changes and deletes nothing
  assert.equal((await as('owna', `UPDATE "team_invitations" SET status = 'expired' WHERE id = 'inv-a2'`)).rowCount, 1)
  assert.equal((await as('adma', `DELETE FROM "team_invitations" WHERE id = 'inv-m' AND status = 'pending' RETURNING *`)).rowCount, 0) // team B's, not theirs
  assert.equal((await as('adma', `DELETE FROM "team_invitations" WHERE "teamId" = 'team-a' AND email = 'c1@example.test' AND status = 'pending' RETURNING *`)).rowCount, 1)
  assert.equal((await as('mema', `DELETE FROM "team_invitations" WHERE email = 'c2@example.test' RETURNING *`)).rowCount, 0)
  assert.equal((await as('mema', `UPDATE "team_invitations" SET status = 'expired' WHERE email = 'c2@example.test'`)).rowCount, 0)
  assert.equal(await status('inv-m'), 'pending')

  // the join that claims an invitation (auth_can_join_team and the claim trigger run as the function's owner)
  await owner.query(`INSERT INTO team_invitations (id, "teamId", email, role, token, "invitedBy") VALUES ('inv-join', 'team-b', 'outsider@example.test', 'member', 'token-join', 'ownb')`)
  await as('outsider', `INSERT INTO "team_members" ("teamId", "userId", role) VALUES ('team-b', 'outsider', 'member')`)
  assert.equal(await status('inv-join'), 'accepted')
})

test('a new database and one upgraded from 049 with invitations end with the same policies, and 050 can run again', { skip: !HAS_POSTGRES && 'initdb/pg_ctl not on PATH', timeout: 360000 }, async t => {
  const policies = async (db: pg.Client) =>
    (await db.query(`SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check FROM pg_policies ORDER BY schemaname, tablename, policyname`)).rows

  const fresh = await cutoverDatabase(t)
  const upgraded = await cutoverDatabase(t, { except: [MIGRATION] })
  await seed(upgraded.owner)
  const before = await upgraded.owner.query(`SELECT count(*)::int AS n FROM team_invitations`)
  assert.notDeepEqual(await policies(upgraded.owner), await policies(fresh.owner))

  const sql = fs.readFileSync(path.join(CORE, 'migrations', MIGRATION), 'utf8')
  await upgraded.owner.query(sql)
  assert.deepEqual(await policies(upgraded.owner), await policies(fresh.owner))
  await upgraded.owner.query(sql)
  assert.deepEqual(await policies(upgraded.owner), await policies(fresh.owner))

  // the rows stay, and a member reads the one addressed to them
  assert.deepEqual((await upgraded.owner.query(`SELECT count(*)::int AS n FROM team_invitations`)).rows, before.rows)
  assert.deepEqual((await asUser(upgraded.app)('mema', 'SELECT id FROM "team_invitations" ORDER BY id')).rows.map(r => r.id), ['inv-m'])
  // 050 changes only the select policy of team_invitations: every other policy of the database is the one 049 had
  const rest = (rows: any[]) => rows.filter(r => !(r.tablename === 'team_invitations' && r.policyname === 'invitations_select_policy'))
  assert.deepEqual(rest(await policies(upgraded.owner)), rest(await policies(fresh.owner)))
})
