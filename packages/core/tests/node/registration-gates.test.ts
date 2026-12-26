/**
 * The registration gates on core's real auth routes and Better Auth (Jest maps better-auth to a mock): password
 * sign-up, a first email-code sign-in, signup-with-invite and the Google callback, run by
 * fixtures/registration-gates/driver.mts against a throwaway cluster with core's migrations. Only Google's token
 * exchange is stubbed.
 *
 * Skipped when initdb and pg_ctl are not on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'

const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'
const FIXTURE = path.join(CORE, 'tests/node/fixtures/registration-gates')
const ORIGIN = 'http://localhost:5173'

type Step = { op: 'password'; email: string; inviteToken?: string } | { op: 'signin'; email: string; password: string } | { op: 'change-password'; email: string; password: string; newPassword: string } | { op: 'otp'; email: string } | { op: 'google'; email: string; emailVerified?: boolean } | { op: 'invite'; email: string; token: string; passwordless?: boolean } | { op: 'resend'; email: string } | { op: 'change-email'; email: string; password: string; newEmail: string }
type Result = Step & { status: number; code?: string; location?: string; emails?: { to: string; subject: string }[] }

function runSteps(databaseUrl: string, teams: string, steps: Step[], demo?: { auth: object }, auth?: object): Result[] {
  const appConfig = {
    teams: { mode: teams },
    auth: auth ?? demo?.auth ?? {
      registration: { mode: 'invitation-only' },
      methods: ['email-otp', 'email-password', 'google'],
      emailAndPassword: { enabled: true },
    },
  }
  const run = spawnSync(process.execPath, ['--import', 'tsx', path.join(FIXTURE, 'driver.mts')], {
    cwd: CORE,
    encoding: 'utf8',
    timeout: 120000,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'test',
      // the same mappings plus email templates that render outside a Next request, so a step reports the emails it sent
      TSX_TSCONFIG_PATH: path.join(CORE, 'tests/node/fixtures/otp-send-failures/tsconfig.json'),
      DATABASE_URL: databaseUrl,
      BETTER_AUTH_SECRET: 'registration-gates-secret-0123456789abcdef',
      BETTER_AUTH_URL: ORIGIN,
      NEXT_PUBLIC_APP_URL: ORIGIN,
      GOOGLE_CLIENT_ID: '1234567890-registrationgates.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'registration-gates-google-secret',
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_registrationgatesregistrationgates',
      RESEND_FROM_EMAIL: 'noreply@example.test',
      DISABLE_RATE_LIMITING: 'true',
      REGISTRATION_GATES_APP_CONFIG: JSON.stringify(appConfig),
      REGISTRATION_GATES_STEPS: JSON.stringify(steps),
      ...(demo ? { NEXTSPARK_DEMO_MODE: 'true' } : {}),
    },
  })
  const results = run.stdout.split('\n').filter(l => l.startsWith('RESULT ')).map(l => JSON.parse(l.slice(7)) as Result)
  assert.equal(results.length, steps.length, `the driver ran every step\n${run.stdout}\n${run.stderr}`)
  return results
}

const users = async (owner: pg.Client) =>
  (await owner.query<{ email: string }>('SELECT email FROM users ORDER BY email')).rows.map(r => r.email)

async function invite(owner: pg.Client, email: string, token: string, expired = false) {
  // The free plan of the registry mock has one seat; the seat limit has its own test (team-seat-limits)
  await owner.query('DELETE FROM subscriptions')
  await owner.query(
    `INSERT INTO team_invitations ("teamId", email, role, token, "invitedBy", "expiresAt")
     SELECT id, $1, 'member', $2, "ownerId", now() + ($3 || ' days')::interval FROM teams ORDER BY "createdAt" LIMIT 1`,
    [email, token, expired ? '-1' : '7'],
  )
}

const refused = (r: Result) => r.code === 'SIGNUP_RESTRICTED' || r.location?.includes('error=SIGNUP_RESTRICTED')

test('multi-tenant invitation-only: the first sign-up bootstraps, then sign-up needs an invitation', { skip, timeout: 300000 }, async t => {
  const { owner, ownerUrl } = await cutoverDatabase(t)

  // empty database: the first sign-up is the bootstrap and gets its own (not global) team
  const [first] = runSteps(ownerUrl, 'multi-tenant', [{ op: 'password', email: 'first@example.test' }])
  assert.equal(first.status, 200, JSON.stringify(first))
  assert.deepEqual((await owner.query('SELECT "isGlobal" FROM teams')).rows, [{ isGlobal: false }])

  // one team exists: no invitation, no account
  await invite(owner, 'invited-otp@example.test', 'token-otp')
  await invite(owner, 'invited-password@example.test', 'token-password')
  const results = runSteps(ownerUrl, 'multi-tenant', [
    { op: 'password', email: 'stranger-password@example.test' },
    { op: 'otp', email: 'stranger-otp@example.test' },
    { op: 'google', email: 'stranger-google@example.test' },
    // a pending invitation proves nothing about who posts its address with a password: that goes through signup-with-invite
    { op: 'password', email: 'invited-password@example.test' },
    // the code proves the address, so an invited address signs up with it
    { op: 'otp', email: 'invited-otp@example.test' },
  ])
  for (const r of results.slice(0, 4)) assert.ok(refused(r), `refused: ${JSON.stringify(r)}`)
  assert.equal(results[4].status, 200, JSON.stringify(results[4]))
  assert.deepEqual(await users(owner), ['first@example.test', 'invited-otp@example.test'])
  // the invited account waits for its invitation instead of getting a team of its own
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM teams')).rows[0].n, 1)
})

test('single-tenant invitation-only: unchanged, the global team closes sign-up', { skip, timeout: 300000 }, async t => {
  const { owner, ownerUrl } = await cutoverDatabase(t)

  const [first] = runSteps(ownerUrl, 'single-tenant', [{ op: 'password', email: 'first@example.test' }])
  assert.equal(first.status, 200, JSON.stringify(first))
  assert.deepEqual((await owner.query('SELECT "isGlobal" FROM teams')).rows, [{ isGlobal: true }])

  await invite(owner, 'invited-otp@example.test', 'token-otp')
  const results = runSteps(ownerUrl, 'single-tenant', [
    { op: 'password', email: 'stranger-password@example.test' },
    { op: 'otp', email: 'stranger-otp@example.test' },
    { op: 'otp', email: 'invited-otp@example.test' },
  ])
  assert.ok(refused(results[0]) && refused(results[1]), JSON.stringify(results))
  assert.equal(results[2].status, 200, JSON.stringify(results[2]))
  assert.deepEqual(await users(owner), ['first@example.test', 'invited-otp@example.test'])
})

test('signup-with-invite with a password: a valid invitation creates the account in the invited team, an unknown or expired token creates nothing', { skip, timeout: 300000 }, async t => {
  const { owner, ownerUrl } = await cutoverDatabase(t)
  runSteps(ownerUrl, 'multi-tenant', [{ op: 'password', email: 'first@example.test' }])
  await invite(owner, 'invited@example.test', 'token-valid')
  await invite(owner, 'late@example.test', 'token-expired', true)

  const results = runSteps(ownerUrl, 'multi-tenant', [
    { op: 'invite', email: 'invited@example.test', token: 'token-valid' },
    { op: 'invite', email: 'nobody@example.test', token: 'token-unknown' },
    { op: 'invite', email: 'late@example.test', token: 'token-expired' },
    // a direct password sign-up carrying a token is refused (here by the route gate; the plugin's own check is in its Jest test)
    { op: 'password', email: 'late@example.test', inviteToken: 'token-expired' },
  ])
  assert.equal(results[0].status, 201, JSON.stringify(results[0]))
  assert.deepEqual([results[1].status, results[1].code], [404, 'INVITATION_NOT_FOUND'])
  assert.deepEqual([results[2].status, results[2].code], [410, 'INVITATION_EXPIRED'])
  assert.ok(refused(results[3]), JSON.stringify(results[3]))

  assert.deepEqual(await users(owner), ['first@example.test', 'invited@example.test'])
  const { rows } = await owner.query(`
    SELECT t."ownerId" = f.id AS "firstsTeam", m.role, i.status FROM team_members m
    JOIN users u ON u.id = m."userId" JOIN teams t ON t.id = m."teamId"
    JOIN users f ON f.email = 'first@example.test' JOIN team_invitations i ON i.token = 'token-valid'
    WHERE u.email = 'invited@example.test'`)
  assert.deepEqual(rows, [{ firstsTeam: true, role: 'member', status: 'accepted' }])
})

const PASSWORD = 'correct-horse-battery-staple' // the one the driver signs up with

for (const [mode, invited] of [
  ['open', 'invited@example.test'],
  ['invitation-only', 'invited@example.test'],
  ['domain-restricted', 'invited@example.test'],
] as const) {
  test(`${mode}: an invitation sign-up sends no verification email, its account is verified, in the invited team only, and signs in at once`, { skip, timeout: 300000 }, async t => {
    const { owner, ownerUrl } = await cutoverDatabase(t)
    const auth = { registration: { mode, allowedDomains: ['example.test'] }, methods: ['email-password', 'email-otp'], emailAndPassword: { enabled: true } }
    const open = { ...auth, registration: { mode: 'open' } }
    // an ordinary sign-up and a resend do send it: the emails of a step are seen, and nobody else loses theirs
    const [first, resend] = runSteps(ownerUrl, 'multi-tenant', [
      { op: 'password', email: 'first@example.test' },
      { op: 'resend', email: 'first@example.test' },
    ], undefined, open)
    for (const r of [first, resend]) {
      assert.equal(r.status, 200, JSON.stringify(r))
      assert.deepEqual(r.emails?.map(e => e.to), ['first@example.test'], JSON.stringify(r))
    }
    await invite(owner, invited, 'token-valid')

    const [signUp, signIn] = runSteps(ownerUrl, 'multi-tenant', [
      { op: 'invite', email: invited, token: 'token-valid' },
      { op: 'signin', email: invited, password: PASSWORD },
    ], undefined, auth)
    assert.equal(signUp.status, 201, JSON.stringify(signUp))
    assert.deepEqual(signUp.emails, [])
    assert.equal(signIn.status, 200, JSON.stringify(signIn))
    const { rows } = await owner.query(`
      SELECT u.email, u."emailVerified", m.role, (SELECT count(*)::int FROM teams) AS teams,
        (SELECT count(*)::int FROM session s WHERE s."userId" = u.id) AS sessions FROM users u
      JOIN team_members m ON m."userId" = u.id JOIN teams t ON t.id = m."teamId" JOIN users o ON o.id = t."ownerId" AND o.email = 'first@example.test'
      ORDER BY u.email`)
    assert.deepEqual(rows, [
      { email: 'first@example.test', emailVerified: false, role: 'owner', teams: 1, sessions: 0 },
      // one session, the sign-in's: the sign-up itself created none
      { email: invited, emailVerified: true, role: 'member', teams: 1, sessions: 1 },
    ])
  })
}

test('the account of an invitation sign-up still gets the verification email of a change of email', { skip, timeout: 300000 }, async t => {
  const { owner, ownerUrl } = await cutoverDatabase(t)
  runSteps(ownerUrl, 'multi-tenant', [{ op: 'password', email: 'first@example.test' }])
  await invite(owner, 'invited@example.test', 'token-valid')

  const [signUp, change] = runSteps(ownerUrl, 'multi-tenant', [
    { op: 'invite', email: 'invited@example.test', token: 'token-valid' },
    { op: 'change-email', email: 'invited@example.test', password: PASSWORD, newEmail: 'moved@example.test' },
  ])
  assert.deepEqual(signUp.emails, [])
  assert.equal(change.status, 200, JSON.stringify(change))
  assert.deepEqual(change.emails?.map(e => e.to), ['moved@example.test'], JSON.stringify(change))
})

test('an invitation sign-up without a password sends no email, creates no session, and leaves a verified member', { skip, timeout: 300000 }, async t => {
  const { owner, ownerUrl } = await cutoverDatabase(t)
  runSteps(ownerUrl, 'multi-tenant', [{ op: 'password', email: 'first@example.test' }])
  await invite(owner, 'invited@example.test', 'token-valid')

  const [signUp] = runSteps(ownerUrl, 'multi-tenant', [{ op: 'invite', email: 'invited@example.test', token: 'token-valid', passwordless: true }], undefined, { registration: { mode: 'open' }, methods: ['email-otp'], emailAndPassword: { enabled: false } })
  assert.equal(signUp.status, 201, JSON.stringify(signUp))
  assert.deepEqual(signUp.emails, [])
  const { rows } = await owner.query(`
    SELECT u."emailVerified", m.role, (SELECT count(*)::int FROM session s WHERE s."userId" = u.id) AS sessions,
      (SELECT count(*)::int FROM account a WHERE a."userId" = u.id AND a."providerId" = 'credential') AS passwords FROM users u
    JOIN team_members m ON m."userId" = u.id WHERE u.email = 'invited@example.test'`)
  assert.deepEqual(rows, [{ emailVerified: true, role: 'member', sessions: 0, passwords: 0 }])
})

test('an invitation sign-up that fails after creating the account leaves one that can sign in, with the invitation pending', { skip, timeout: 300000 }, async t => {
  const { owner, ownerUrl } = await cutoverDatabase(t)
  runSteps(ownerUrl, 'multi-tenant', [{ op: 'password', email: 'first@example.test' }])
  await invite(owner, 'invited@example.test', 'token-valid')
  await owner.query(`
    CREATE FUNCTION fail_join() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'join refused by the test'; END $$;
    CREATE TRIGGER fail_join BEFORE INSERT ON team_members FOR EACH ROW EXECUTE FUNCTION fail_join()`)

  const [signUp, again, signIn] = runSteps(ownerUrl, 'multi-tenant', [
    { op: 'invite', email: 'invited@example.test', token: 'token-valid' },
    { op: 'invite', email: 'invited@example.test', token: 'token-valid' },
    { op: 'signin', email: 'invited@example.test', password: PASSWORD },
  ])
  assert.equal(signUp.status, 500, JSON.stringify(signUp))
  assert.deepEqual(signUp.emails, [])
  assert.deepEqual([again.status, again.code], [409, 'USER_ALREADY_EXISTS'])
  assert.equal(signIn.status, 200, JSON.stringify(signIn))
  const { rows } = await owner.query(`
    SELECT u."emailVerified", i.status, (SELECT count(*)::int FROM teams) AS teams FROM users u, team_invitations i
    WHERE u.email = 'invited@example.test' AND i.token = 'token-valid'`)
  assert.deepEqual(rows, [{ emailVerified: true, status: 'pending', teams: 1 }])
})

for (const teams of ['single-tenant', 'multi-tenant']) {
  test(`${teams} invitation-only: the Google callback signs in an existing user and redirects a new address to the error page`, { skip, timeout: 300000 }, async t => {
    const { owner, ownerUrl } = await cutoverDatabase(t)
    // the first user bootstraps with Google
    const [first] = runSteps(ownerUrl, teams, [{ op: 'google', email: 'first@example.test' }])
    assert.equal(first.status, 302, JSON.stringify(first))
    assert.ok(!first.location?.includes('auth-error'), JSON.stringify(first))

    await invite(owner, 'invited@example.test', 'token-google')
    await invite(owner, 'unverified@example.test', 'token-unverified')
    const [again, stranger, unverified, invited] = runSteps(ownerUrl, teams, [
      { op: 'google', email: 'first@example.test' },
      { op: 'google', email: 'stranger@example.test' },
      // an invited address the provider has not verified proves nothing
      { op: 'google', email: 'unverified@example.test', emailVerified: false },
      { op: 'google', email: 'invited@example.test' },
    ])
    // the existing user signs in as usual
    assert.equal(again.status, 302, JSON.stringify(again))
    assert.ok(!again.location?.includes('auth-error'), JSON.stringify(again))
    // a new address without an invitation goes to the error page every other registration refusal uses
    assert.equal(stranger.status, 302, JSON.stringify(stranger))
    assert.match(stranger.location ?? '', /\/auth-error\?error=SIGNUP_RESTRICTED(&|$)/)
    assert.equal(unverified.status, 302, JSON.stringify(unverified))
    assert.match(unverified.location ?? '', /\/auth-error\?error=SIGNUP_RESTRICTED(&|$)/)
    // an invited, verified address signs up
    assert.equal(invited.status, 302, JSON.stringify(invited))
    assert.ok(!invited.location?.includes('auth-error'), JSON.stringify(invited))
    assert.deepEqual(await users(owner), ['first@example.test', 'invited@example.test'])
    assert.equal((await owner.query(`SELECT count(*)::int AS n FROM session s JOIN users u ON u.id = s."userId" WHERE u.email = 'first@example.test'`)).rows[0].n, 2)
  })
}

test('demo mode: no way of creating an account works, the sample accounts sign in by password', { skip, timeout: 300000 }, async t => {
  const { owner, ownerUrl } = await cutoverDatabase(t)
  await owner.query("SELECT set_config('nextspark.seed_sample_data', 'on', false)")
  await owner.query(fs.readFileSync(path.join(CORE, 'migrations/090_sample_data.sql'), 'utf8'))
  await invite(owner, 'invited@example.test', 'token-demo')
  const before = await users(owner)

  // an open project on the passwordless preset, the case a demo has to close and to open
  const open = { registration: { mode: 'open' }, methods: ['email-otp', 'google'] }
  const demo = { auth: open }
  const results = runSteps(ownerUrl, 'multi-tenant', [
    { op: 'password', email: 'stranger-password@example.test' },
    { op: 'otp', email: 'stranger-otp@example.test' },
    { op: 'google', email: 'stranger-google@example.test' },
    { op: 'invite', email: 'invited@example.test', token: 'token-demo' },
    { op: 'signin', email: 'superadmin@nextspark.dev', password: 'Pandora1234' },
    { op: 'change-password', email: 'superadmin@nextspark.dev', password: 'Pandora1234', newPassword: 'another-long-enough-password' },
    { op: 'signin', email: 'superadmin@nextspark.dev', password: 'Pandora1234' },
  ], demo)
  for (const r of results.slice(0, 4)) assert.ok(refused(r) || r.status >= 400, `refused: ${JSON.stringify(r)}`)
  assert.deepEqual(await users(owner), before)
  assert.equal(results[4].status, 200, JSON.stringify(results[4]))
  assert.equal(results[5].code, 'DEMO_ACCOUNT_LOCKED', JSON.stringify(results[5]))
  assert.equal(results[6].status, 200, 'the shared password still works')

  // a domain-restricted project: the sample accounts are outside its domains, and a demo signs them in all the same
  const restricted = { registration: { mode: 'domain-restricted', allowedDomains: ['example.test'] }, methods: ['email-otp', 'google'], emailAndPassword: { enabled: true } }
  const signin = { op: 'signin', email: 'superadmin@nextspark.dev', password: 'Pandora1234' } as Step
  assert.equal(runSteps(ownerUrl, 'multi-tenant', [signin], { auth: restricted })[0].status, 200)
  assert.equal(runSteps(ownerUrl, 'multi-tenant', [signin], undefined, restricted)[0].code, 'DOMAIN_NOT_ALLOWED')

  // without the variable the same project creates the account
  const normal = runSteps(ownerUrl, 'multi-tenant', [{ op: 'otp', email: 'stranger-otp@example.test' }], undefined, open)
  assert.equal(normal[0].status, 200, JSON.stringify(normal[0]))
  assert.ok((await users(owner)).includes('stranger-otp@example.test'))
})
