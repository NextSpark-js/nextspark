/**
 * Every sample team of apps/dev, which declares plans, ends with one current subscription, except the two that show a
 * lost plan (#739): with none, every
 * create that a plan limits answers 429 QUOTA_EXCEEDED for that team.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'

const DEV = path.resolve(CORE, '../../apps/dev/migrations')
const FIX = '100_personal_teams_subscriptions_sample_data.sql'
const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'

test('every sample team of apps/dev has one current subscription, and one it already had is kept', { skip, timeout: 240000 }, async t => {
  const { owner } = await cutoverDatabase(t)
  const apply = (file: string) => owner.query(fs.readFileSync(file, 'utf8'))
  await owner.query(`SET nextspark.seed_sample_data = 'on'`)
  await apply(path.join(CORE, 'migrations/090_sample_data.sql'))
  const seeds = fs.readdirSync(DEV).filter(f => f.endsWith('.sql') && f !== FIX).sort()
  for (const file of seeds) {
    const sql = fs.readFileSync(path.join(DEV, file), 'utf8')
    // the files that fill teams or subscriptions, and the role they need; the rest fill entity tables this database lacks
    if (file.startsWith('089_') || /INSERT INTO (public\.)?"(teams|subscriptions)"/.test(sql)) await owner.query(sql)
  }
  await owner.query(`INSERT INTO "subscriptions" (id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd")
    VALUES ('own', 'team-personal-sarah-008', 'plan_pro', 'active', NOW(), NOW() + INTERVAL '1 month')`)
  await apply(path.join(DEV, FIX))
  await apply(path.join(DEV, FIX))

  const { rows } = await owner.query(`SELECT t.id, count(s.id)::int AS current FROM "teams" t
    LEFT JOIN "subscriptions" s ON s."teamId" = t.id AND s.status IN ('active', 'trialing', 'past_due')
    GROUP BY t.id ORDER BY t.id`)
  assert.ok(rows.length > 20, `${rows.length} sample teams`)
  // 092 leaves these two without a current one on purpose: one canceled, one lost to failed payments
  assert.deepEqual(rows.filter(r => r.current !== 1).map(r => r.id), ['team-iota-009', 'team-kappa-010'])
  const { rows: [sarah] } = await owner.query(`SELECT id FROM "subscriptions" WHERE "teamId" = 'team-personal-sarah-008'`)
  assert.equal(sarah.id, 'own')
})
