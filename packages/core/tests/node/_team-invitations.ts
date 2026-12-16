/**
 * What the team-invitation node tests share: the driver that runs core's real invitation routes (fixtures/
 * team-invitations/driver.mts) against a throwaway cluster, and an API key for a seeded user.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import type pg from 'pg'
import { CORE } from './_pg-cutover'

const FIXTURE = path.join(CORE, 'tests/node/fixtures/team-invitations')

export type Step =
  | { method: 'GET' | 'POST' | 'DELETE'; path: string; key: string; body?: unknown }
  | { method: 'GET'; path: string; sessionOf: string }
  | { method: 'CREATE'; path: string; actor: { id: string; email: string }; teamId: string; input: unknown; emailFails?: boolean }
export type Result = { method: string; path: string; status: number; body: any; cacheControl?: string | null; mails: Array<{ slug: string; locale?: string; data: any }> }

export function runSteps(appUrl: string, ownerUrl: string, steps: Step[]): Result[] {
  const run = spawnSync(process.execPath, ['--import', 'tsx', path.join(FIXTURE, 'driver.mts')], {
    cwd: CORE,
    encoding: 'utf8',
    timeout: 120000,
    env: {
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
    },
  })
  const results = run.stdout.split('\n').filter(l => l.startsWith('RESULT ')).map(l => JSON.parse(l.slice(7)) as Result)
  assert.equal(results.length, steps.length, `the driver ran every step\n${run.stdout}\n${run.stderr}`)
  return results
}

export async function apiKey(owner: pg.Client, userId: string, scopes = ['teams:read', 'teams:write']) {
  const key = `sk_test_${randomBytes(32).toString('hex')}`
  await owner.query(
    `INSERT INTO api_key ("keyHash", "keyPrefix", name, "userId", scopes) VALUES ($1, $2, 'test', $3, $4)`,
    [createHash('sha256').update(key).digest('hex'), key.slice(0, 16), userId, scopes],
  )
  return key
}
