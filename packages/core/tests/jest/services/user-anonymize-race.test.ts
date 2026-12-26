/**
 * #788: an account that is deleted while it becomes the owner of a team, against a real PostgreSQL. Whichever comes
 * first wins, and no team is left owned by a deleted account. And every deletion of a user locks rows in the order the
 * other writers do, so removing a member or transferring a team at the same moment ends in no deadlock. The test starts
 * a throwaway cluster.
 */
import fs from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import { NextRequest } from 'next/server'
import { HAS_POSTGRES, startCluster, type ThrowawayCluster } from '../../support/throwaway-postgres'

jest.setTimeout(30000)

jest.mock('@nextsparkjs/core/lib/auth/authorization-session', () => ({
  getAuthorizationSession: async () => ({ session: { id: 's' }, user: { id: 'admin', role: 'developer' } }),
}))
jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  ...jest.requireActual('@nextsparkjs/core/lib/api/auth/dual-auth'),
  authenticateRequest: async () => ({ success: true, type: 'session', user: { id: 'admin', role: 'developer' } }),
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({
  ...jest.requireActual('@nextsparkjs/core/lib/api/rate-limit'),
  withRateLimitTier: (handler: unknown) => handler,
}))

const CORE = path.resolve(__dirname, '../../..')
const describeWithPostgres = HAS_POSTGRES ? describe : describe.skip

describeWithPostgres('deleting an account while it gets a team (#788)', () => {
  let cluster: ThrowawayCluster
  let db: Client
  let other: Client
  let UserService: typeof import('@nextsparkjs/core/lib/services/user.service').UserService
  let TeamService: typeof import('@nextsparkjs/core/lib/services/team.service').TeamService
  let TeamMemberService: typeof import('@nextsparkjs/core/lib/services/team-member.service').TeamMemberService
  let createTeam: typeof import('@nextsparkjs/core/lib/teams/actions').createTeam

  beforeAll(async () => {
    cluster = await startCluster('user-anonymize-race-pg')
    const url = `postgresql://owner@127.0.0.1:${cluster.port}/postgres?sslmode=disable`
    db = new Client({ connectionString: url })
    other = new Client({ connectionString: url })
    for (const client of [db, other]) {
      client.on('error', () => {})
      await client.connect()
    }
    for (const file of fs.readdirSync(path.join(CORE, 'migrations')).filter(f => f.endsWith('.sql') && f !== '090_sample_data.sql').sort()) {
      await db.query(fs.readFileSync(path.join(CORE, 'migrations', file), 'utf8'))
    }
    process.env.DATABASE_URL = url
    delete process.env.DATABASE_SERVICE_URL
    UserService = require('@nextsparkjs/core/lib/services/user.service').UserService
    TeamService = require('@nextsparkjs/core/lib/services/team.service').TeamService
    TeamMemberService = require('@nextsparkjs/core/lib/services/team-member.service').TeamMemberService
    createTeam = require('@nextsparkjs/core/lib/teams/actions').createTeam
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
  }, 120000)

  afterAll(async () => {
    await require('@nextsparkjs/core/lib/db').pool.end()
    await other?.end()
    await db?.end()
    cluster?.stop()
  })

  beforeEach(async () => {
    await db.query(`DELETE FROM teams; DELETE FROM users`)
    await db.query(`
      INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('u1', 'u1@example.test', 'U1', 'member', true), ('boss', 'boss@example.test', 'Boss', 'member', true), ('admin', 'admin@example.test', 'Admin', 'developer', true);
      INSERT INTO "session" (id, "userId", token, "expiresAt") VALUES ('s1', 'u1', 'tok', NOW() + INTERVAL '1 day');
      INSERT INTO "account" (id, "accountId", "providerId", "userId", password) VALUES ('a1', 'u1', 'credential', 'u1', 'old');
      INSERT INTO "api_key" (id, "userId", name, "keyHash", "keyPrefix", scopes, status) VALUES ('k1', 'u1', 'k', 'hash-k1', 'k', '{}', 'active');
    `)
  })
  afterEach(async () => { await other.query('ROLLBACK') })

  /** Waits until n queries of the code under test are waiting for a lock. */
  async function waiting(n: number) {
    for (let i = 0; i < 100; i++) {
      const { rows } = await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)
      if (rows[0].n >= n) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`fewer than ${n} queries are waiting`)
  }
  const outcome = (promise: Promise<unknown>) => promise.then(() => 'done', (error: { code?: string }) => error.code)
  const orphans = async () => (await db.query(`SELECT t.id FROM teams t JOIN users u ON u.id = t."ownerId" WHERE u.email LIKE 'deleted+%'`)).rows
  const teamOfBoss = async () => {
    const team = await TeamService.create('boss', 'Boss team')
    await db.query(`INSERT INTO team_members ("teamId", "userId", role, "joinedAt") VALUES ($1, 'u1', 'member', NOW())`, [team.id])
    return team.id
  }

  test.each([
    ['TeamService.create', () => TeamService.create('u1')],
    ['createTeam (deprecated)', () => createTeam('u1')],
  ])('%s during the deletion is refused', async (_name, create) => {
    // the deletion is held once it has written the user
    await other.query('BEGIN')
    await other.query(`SELECT 1 FROM "api_key" WHERE id = 'k1' FOR UPDATE`)
    const deletion = outcome(UserService.anonymizeAccount('u1'))
    await waiting(1)
    const creation = outcome(create())
    await waiting(2)
    await other.query('COMMIT')

    expect(await deletion).toBe('done')
    expect(await creation).toBe('ACCOUNT_DELETED')
    expect((await db.query('SELECT 1 FROM teams')).rows).toHaveLength(0)
  })

  test('a transfer to the account during its deletion is refused, and the team keeps its owner', async () => {
    const teamId = await teamOfBoss()
    await other.query('BEGIN')
    await other.query(`SELECT 1 FROM "api_key" WHERE id = 'k1' FOR UPDATE`)
    const deletion = outcome(UserService.anonymizeAccount('u1'))
    await waiting(1)
    const transfer = outcome(TeamMemberService.transferOwnership(teamId, 'u1', 'boss'))
    await waiting(2)
    await other.query('COMMIT')

    expect(await deletion).toBe('done')
    expect(await transfer).toBe('NOT_A_MEMBER')
    expect(await orphans()).toEqual([])
    expect((await db.query(`SELECT "userId", role FROM team_members WHERE "teamId" = $1`, [teamId])).rows).toEqual([{ userId: 'boss', role: 'owner' }])
  })

  test('the deletion waits for a team being created for the account, and is refused', async () => {
    await other.query('BEGIN')
    await other.query(`INSERT INTO teams (name, slug, "ownerId") VALUES ('Slow team', 'team-slow', 'u1')`)
    const deletion = outcome(UserService.anonymizeAccount('u1'))
    await waiting(1)
    await other.query('COMMIT')

    expect(await deletion).toBe('OWNS_TEAMS')
    expect((await db.query(`SELECT email FROM users WHERE id = 'u1'`)).rows).toEqual([{ email: 'u1@example.test' }])
    expect((await db.query(`SELECT 1 FROM "session" WHERE id = 's1'`)).rows).toHaveLength(1)
  })

  const status = (response: Promise<Response>) => response.then(r => r.status)
  const request = (url: string) => new NextRequest(`http://localhost${url}`, { method: 'DELETE' })
  const deletions: Array<[string, () => Promise<unknown>, unknown]> = [
    ['their own deletion', () => outcome(UserService.anonymizeAccount('u1')), 'done'],
    ['the superadmin route', () => status(require('../../../src/routes/api/superadmin/users/[userId]/route').DELETE(request('/api/superadmin/users/u1'), { params: Promise.resolve({ userId: 'u1' }) })), 200],
    ['DELETE /api/v1/users/:id', () => status(require('../../../src/routes/api/v1/users/[id]/route').DELETE(request('/api/v1/users/u1'), { params: Promise.resolve({ id: 'u1' }) })), 200],
  ]

  describe.each(['member', 'superadmin'])('a %s who is being removed from a team', role => {
    test.each(deletions)('%s waits for the removal, with no deadlock', async (_name, remove, done) => {
      const teamId = await teamOfBoss()
      // an MCP connection: its end, in the triggers of the removal, needs the user's row
      await db.query(`UPDATE users SET role = $1 WHERE id = 'u1'`, [role])
      await db.query(`INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('other-sa', 'sa@example.test', 'SA', 'superadmin', true)`)
      await db.query(`INSERT INTO "oauthClient" (id, "clientId", "redirectUris") VALUES ('c1', 'c1', '[]') ON CONFLICT DO NOTHING`)
      await db.query(`INSERT INTO "oauthConsent" (id, "clientId", "userId", "referenceId", scopes, "createdAt", "updatedAt") VALUES ('consent-1', 'c1', 'u1', $1, '[]', NOW(), NOW())`, [teamId])
      await db.query(`INSERT INTO "oauthRefreshToken" (id, token, "clientId", "sessionId", "userId", "referenceId", "expiresAt", "createdAt", scopes) VALUES ('rt-1', 'rt-1', 'c1', 's1', 'u1', $1, NOW() + INTERVAL '1 day', NOW(), '[]')`, [teamId])

      await other.query('BEGIN')
      await other.query(`SELECT 1 FROM team_members WHERE "teamId" = $1 AND "userId" = 'u1' FOR UPDATE`, [teamId])
      const deletion = remove()
      await waiting(1)
      await other.query(`DELETE FROM team_members WHERE "teamId" = $1 AND "userId" = 'u1'`, [teamId])
      await other.query('COMMIT')

      expect(await deletion).toBe(done)
      expect((await db.query(`SELECT 1 FROM "oauthConsent"`)).rows).toHaveLength(0)
      expect((await db.query(`SELECT 1 FROM users WHERE email = 'u1@example.test'`)).rows).toHaveLength(0)
    })
  })

  // the statements of Better Auth's changePassword with revokeOtherSessions, one by one
  test.each(deletions)('%s waits for a password change, with no deadlock, and ends the session it created', async (_name, remove, done) => {
    await other.query('BEGIN')
    await other.query(`DELETE FROM "session" WHERE "userId" = 'u1'`)
    const deletion = remove()
    await waiting(1)
    await other.query(`UPDATE "account" SET password = 'new' WHERE "userId" = 'u1'`)
    await other.query(`INSERT INTO "session" (id, token, "userId", "expiresAt", "createdAt", "updatedAt") VALUES ('s-new', 't-new', 'u1', now() + interval '1 day', now(), now())`)
    await other.query('COMMIT')

    expect(await deletion).toBe(done)
    expect((await db.query(`SELECT 1 FROM "session" WHERE "userId" = 'u1'`)).rows).toHaveLength(0)
    expect((await db.query(`SELECT 1 FROM users WHERE email = 'u1@example.test'`)).rows).toHaveLength(0)
  })

  // changePassword without revokeOtherSessions, as the page sends it by default, and a password reset: one UPDATE, whose
  // trigger needs the user's row
  test.each(deletions)('%s waits for a password change that keeps the sessions, with no deadlock', async (_name, remove, done) => {
    await other.query('BEGIN')
    await other.query(`SELECT 1 FROM "account" WHERE id = 'a1' FOR UPDATE`)
    const deletion = remove()
    await waiting(1)
    await other.query(`UPDATE "account" SET password = 'new' WHERE "userId" = 'u1'`)
    await other.query('COMMIT')

    expect(await deletion).toBe(done)
    expect((await db.query(`SELECT 1 FROM "account" WHERE "userId" = 'u1'`)).rows).toHaveLength(0)
  })

  let raceTeam = ''
  // what a role change (with a System Admin Team) and the deletion of any superadmin do: the user, then the member row
  test.each([
    ...deletions,
    ['disconnectAs', () => require('@nextsparkjs/core/lib/mcp/oauth/connection-store').disconnectAs('u1', () => true, 'boss', 'c1', raceTeam), false],
  ] as typeof deletions)('%s waits for a request that holds the user and then removes a membership, with no deadlock', async (_name, run, done) => {
    const teamId = raceTeam = await teamOfBoss()
    await other.query('BEGIN')
    await other.query(`SELECT 1 FROM users WHERE id = 'u1' FOR NO KEY UPDATE`)
    const result = run()
    await waiting(1)
    // a request that waits holding the member row would deadlock here
    await other.query(`DELETE FROM team_members WHERE "teamId" = $1 AND "userId" = 'u1'`, [teamId])
    await other.query('COMMIT')

    expect(await result).toBe(done)
  })

  test('the superadmin route waits for the user to transfer their team away, and the team stays', async () => {
    const team = await TeamService.create('u1', 'Team of u1')
    await db.query(`INSERT INTO team_members ("teamId", "userId", role, "joinedAt") VALUES ($1, 'boss', 'member', NOW())`, [team.id])
    // the statements of transferOwnership, one by one
    await other.query('BEGIN')
    await other.query(`SELECT "ownerId" FROM teams WHERE id = $1 FOR UPDATE`, [team.id])
    const deletion = deletions[1][1]()
    await waiting(1)
    await other.query(`UPDATE team_members SET role = 'owner' WHERE "teamId" = $1 AND "userId" = 'boss'`, [team.id])
    await other.query(`UPDATE team_members SET role = 'admin' WHERE "teamId" = $1 AND "userId" = 'u1'`, [team.id])
    await other.query(`UPDATE teams SET "ownerId" = 'boss' WHERE id = $1`, [team.id])
    await other.query('COMMIT')

    expect(await deletion).toBe(200)
    expect((await db.query(`SELECT "ownerId" FROM teams WHERE id = $1`, [team.id])).rows).toEqual([{ ownerId: 'boss' }])
    expect((await db.query(`SELECT "userId", role FROM team_members WHERE "teamId" = $1`, [team.id])).rows).toEqual([{ userId: 'boss', role: 'owner' }])
  })
})
