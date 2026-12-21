/**
 * What the team-invitation node tests share: the driver that runs core's real invitation routes (fixtures/
 * team-invitations/driver.mts) against a throwaway cluster, and an API key for a seeded user.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import type pg from 'pg'
import { CORE, cutoverDatabase } from './_pg-cutover'

const FIXTURE = path.join(CORE, 'tests/node/fixtures/team-invitations')

export type Step =
  | { method: 'GET' | 'POST' | 'DELETE'; path: string; key: string; body?: unknown }
  | { method: 'GET'; path: string; sessionOf: string }
  | { method: 'POST'; path: string; anon: true; body?: unknown }
  | { method: 'ALL'; path: string; steps: Step[] }
  | { method: 'CREATE'; path: string; actor: { id: string; email: string }; teamId: string; input: unknown; emailFails?: boolean }
export type Result = { method: string; path: string; status: number; body: any; cacheControl?: string | null; mails: Array<{ slug: string; locale?: string; data: any }> }

function driverEnv(appUrl: string, ownerUrl: string, steps: Step[], extraEnv: Record<string, string> = {}) {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'test',
    EMAIL_PROVIDER: 'console',
    TSX_TSCONFIG_PATH: path.join(FIXTURE, 'tsconfig.json'),
    // the routes run on the app pool (RLS evaluated); authentication and the post-check writes use the service pool
    DATABASE_URL: appUrl,
    DATABASE_SERVICE_URL: ownerUrl,
    BETTER_AUTH_SECRET: 'team-invitations-secret-0123456789abcdef0123',
    BETTER_AUTH_URL: 'http://localhost:5173',
    NEXT_PUBLIC_APP_URL: 'http://localhost:5173',
    DISABLE_RATE_LIMITING: 'true',
    TEAM_INVITATIONS_STEPS: JSON.stringify(steps),
    ...extraEnv,
  }
}

function parseResults(stdout: string, stderr: string, steps: Step[]) {
  const results = stdout.split('\n').filter(l => l.startsWith('RESULT ')).map(l => JSON.parse(l.slice(7)) as Result)
  assert.equal(results.length, steps.length, `the driver ran every step\n${stdout}\n${stderr}`)
  return results
}

export function runSteps(appUrl: string, ownerUrl: string, steps: Step[], extraEnv: Record<string, string> = {}): Result[] {
  const run = spawnSync(process.execPath, ['--import', 'tsx', path.join(FIXTURE, 'driver.mts')], {
    cwd: CORE,
    encoding: 'utf8',
    timeout: 120000,
    env: driverEnv(appUrl, ownerUrl, steps, extraEnv),
  })
  return parseResults(run.stdout, run.stderr, steps)
}

/** `runSteps` without blocking the test, for a request that has to run while the test holds a transaction open. */
export function runStepsAsync(appUrl: string, ownerUrl: string, steps: Step[], extraEnv: Record<string, string> = {}): Promise<Result[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', path.join(FIXTURE, 'driver.mts')], {
      cwd: CORE,
      env: driverEnv(appUrl, ownerUrl, steps, extraEnv),
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', chunk => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', chunk => (stderr += chunk))
    const timer = setTimeout(() => child.kill(), 120000)
    child.on('error', reject)
    child.on('close', () => {
      clearTimeout(timer)
      try { resolve(parseResults(stdout, stderr, steps)) } catch (error) { reject(error) }
    })
  })
}

export async function apiKey(owner: pg.Client, userId: string, scopes = ['teams:read', 'teams:write']) {
  const key = `sk_test_${randomBytes(32).toString('hex')}`
  await owner.query(
    `INSERT INTO api_key ("keyHash", "keyPrefix", name, "userId", scopes) VALUES ($1, $2, 'test', $3, $4)`,
    [createHash('sha256').update(key).digest('hex'), key.slice(0, 16), userId, scopes],
  )
  return key
}

/** A team with its owner and an invitee, each with an API key; `invite`, `answer` and `list` run the real routes. */
export async function seedInvitee(t: Parameters<typeof cutoverDatabase>[0]) {
  const db = await cutoverDatabase(t)
  await db.owner.query(`
    INSERT INTO users (id, email, name, role, "emailVerified") VALUES
      ('uo', 'o@example.test', 'Owner', 'member', true),
      ('ui', 'invitee@example.test', 'Invitee', 'member', true);
    INSERT INTO teams (id, name, slug, "ownerId") VALUES ('team-1', 'Team', 'team-1', 'uo');
    INSERT INTO team_members (id, "teamId", "userId", role) VALUES ('m-uo', 'team-1', 'uo', 'owner');
  `)
  const { owner } = db
  const ownerKey = await apiKey(db.owner, 'uo')
  const inviteeKey = await apiKey(db.owner, 'ui')
  const token = async (status: string) =>
    (await db.owner.query(`SELECT token FROM team_invitations WHERE "teamId" = 'team-1' AND status = $1 ORDER BY "createdAt" DESC LIMIT 1`, [status])).rows[0].token as string
  const invite = () => runSteps(db.appUrl, db.ownerUrl, [
    { method: 'POST', path: '/api/v1/teams/team-1/members', key: ownerKey, body: { email: 'invitee@example.test', role: 'member' } },
  ])[0]
  const answer = (tok: string, action: 'accept' | 'decline') => runSteps(db.appUrl, db.ownerUrl, [
    { method: 'POST', path: `/api/v1/team-invitations/${tok}/${action}`, key: inviteeKey },
  ])[0]
  // the terms of an invitation are fixed by a trigger; the clock of the test moves the expiry with it off
  const expire = (where: string, interval: string) => owner.query(`
    ALTER TABLE team_invitations DISABLE TRIGGER team_invitations_fixed_terms;
    ALTER TABLE team_invitations DISABLE TRIGGER auto_expire_invitations_trigger;
    UPDATE team_invitations SET "expiresAt" = now() - interval '${interval}' ${where};
    ALTER TABLE team_invitations ENABLE TRIGGER auto_expire_invitations_trigger;
    ALTER TABLE team_invitations ENABLE TRIGGER team_invitations_fixed_terms;`)
  // the token is in the list of a session, the invitee's own browser
  const list = () => runSteps(db.appUrl, db.ownerUrl, [{ method: 'GET', path: '/api/v1/team-invitations', sessionOf: 'ui' }])[0]
  return { ...db, expire, ownerKey, inviteeKey, token, invite, answer, list }
}
