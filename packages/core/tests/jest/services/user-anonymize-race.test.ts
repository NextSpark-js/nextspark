/**
 * #788: an account that is deleted while it becomes the owner of a team, against a real PostgreSQL. Whichever comes
 * first wins, and no team is left owned by a deleted account. The test starts a throwaway cluster.
 */
import fs from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import { HAS_POSTGRES, startCluster, type ThrowawayCluster } from '../../support/throwaway-postgres'

jest.setTimeout(30000)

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
      INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('u1', 'u1@example.test', 'U1', 'member', true), ('boss', 'boss@example.test', 'Boss', 'member', true);
      INSERT INTO users_metas ("userId", "metaKey", "metaValue") VALUES ('u1', 'theme', '"dark"');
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
    // the deletion is held on its first write, as in the issue
    await other.query('BEGIN')
    await other.query(`SELECT 1 FROM users_metas WHERE "userId" = 'u1' FOR UPDATE`)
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
    await other.query(`SELECT 1 FROM users_metas WHERE "userId" = 'u1' FOR UPDATE`)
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
    expect((await db.query(`SELECT 1 FROM users_metas WHERE "userId" = 'u1'`)).rows).toHaveLength(1)
  })
})
