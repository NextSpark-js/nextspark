/**
 * Email code checks on core's real auth route and Better Auth, against a throwaway cluster with core's migrations
 * (fixtures/registration-gates/driver.mts): only the right code for a code stored with the app's secret passes. An
 * empty or malformed code, a code stored in plain digits (before codes were encrypted) and one encrypted with another
 * secret are refused, on sign-in, email verification, reset by code and the code check alike.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'

const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'
const FIXTURE = path.join(CORE, 'tests/node/fixtures/registration-gates')
const ORIGIN = 'http://localhost:5173'

type Try = { op: 'otp-try'; email: string; path: string; type: 'sign-in' | 'email-verification' | 'forget-password'; stored: 'right' | 'plain' | 'other-secret'; otp: unknown }
type Step = { op: 'password'; email: string } | Try
type Result = Step & { status: number; code?: string }

function runSteps(databaseUrl: string, steps: Step[]): Result[] {
  const run = spawnSync(process.execPath, ['--import', 'tsx', path.join(FIXTURE, 'driver.mts')], {
    cwd: CORE,
    encoding: 'utf8',
    timeout: 180000,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'test',
      TSX_TSCONFIG_PATH: path.join(FIXTURE, 'tsconfig.json'),
      DATABASE_URL: databaseUrl,
      BETTER_AUTH_SECRET: 'otp-verification-secret-0123456789abcdef',
      BETTER_AUTH_URL: ORIGIN,
      NEXT_PUBLIC_APP_URL: ORIGIN,
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_otpverificationotpverification',
      RESEND_FROM_EMAIL: 'noreply@example.test',
      DISABLE_RATE_LIMITING: 'true',
      REGISTRATION_GATES_APP_CONFIG: JSON.stringify({ teams: { mode: 'multi-tenant' }, auth: { registration: { mode: 'open' }, methods: ['email-otp', 'email-password'], emailAndPassword: { enabled: true } } }),
      REGISTRATION_GATES_STEPS: JSON.stringify(steps),
    },
  })
  const results = run.stdout.split('\n').filter(l => l.startsWith('RESULT ')).map(l => JSON.parse(l.slice(7)) as Result)
  assert.equal(results.length, steps.length, `the driver ran every step\n${run.stdout}\n${run.stderr}`)
  return results
}

const ROUTES = [
  { path: '/api/auth/sign-in/email-otp', type: 'sign-in' },
  { path: '/api/auth/email-otp/verify-email', type: 'email-verification' },
  { path: '/api/auth/email-otp/reset-password', type: 'forget-password' },
  { path: '/api/auth/email-otp/check-verification-otp', type: 'sign-in' },
] as const

test('only the right code for a code stored with the app secret passes, on every route that checks a code', { skip, timeout: 300000 }, async t => {
  const { ownerUrl } = await cutoverDatabase(t)
  const steps: Step[] = []
  const cases: Array<[string, Try['stored'], unknown, boolean]> = [
    ['an empty code, code stored in plain digits', 'plain', '', false],
    ['the digits of a code stored in plain', 'plain', '123456', false],
    ['an empty code, code encrypted with another secret', 'other-secret', '', false],
    ['the digits, code encrypted with another secret', 'other-secret', '123456', false],
    ['an empty code, code stored with the app secret', 'right', '', false],
    ['a code that is not six digits', 'right', '12345a', false],
    ['a code that is not a string', 'right', 123456, false],
    ['the right code', 'right', '123456', true],
  ]
  let n = 0
  for (const route of ROUTES) {
    for (const [, stored, otp] of cases) {
      const email = `otp-${++n}@example.test`
      // only sign-in creates the account; the other routes need one
      if (!route.path.endsWith('/sign-in/email-otp')) steps.push({ op: 'password', email })
      steps.push({ op: 'otp-try', email, path: route.path, type: route.type, stored, otp })
    }
  }
  const tries = runSteps(ownerUrl, steps).filter((r): r is Result & Try => r.op === 'otp-try')
  let i = 0
  for (const route of ROUTES) {
    for (const [label, , , passes] of cases) {
      const r = tries[i++]
      if (passes) assert.equal(r.status, 200, `${route.path}, ${label}: ${JSON.stringify(r)}`)
      else assert.ok(r.status >= 400 && r.status < 500, `${route.path}, ${label}: ${JSON.stringify(r)}`)
    }
  }
})
