/**
 * #641: the sample users take the project's default language instead of 'en', without editing a migration that
 * projects have already applied.
 * - the runner reads the language from config/app.config.ts and hands it to the migrations as `nextspark.default_locale`;
 * - new sample-data migrations (core 091, 999c_* of the blog, crm and productivity templates) set it on the sample users;
 * - 090_sample_data.sql is byte for byte what it was (an applied migration is never edited);
 * - no sample-data file writes a literal 'en' for a user that the new migration cannot fix.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { compareMigrations } from '../../scripts/db/migration-order.mjs'
import { sampleDataLocale, isSampleDataMigration } from '../../scripts/db/sample-data.mjs'
import { CORE, HAS_POSTGRES, cutoverDatabase } from './_pg-cutover'

const skip = !HAS_POSTGRES && 'initdb/pg_ctl not on PATH'
const NEW_MIGRATIONS = [
  'migrations/091_sample_users_language_sample_data.sql',
  ...['blog', 'crm', 'productivity'].map(name => `templates/projects/${name}/migrations/999c_sample_users_language_sample_data.sql`),
]
const SETTING = `COALESCE(NULLIF(current_setting('nextspark.default_locale', true), ''), 'en')`

test('sampleDataLocale reads the default locale of the project config', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-locale-'))
  assert.equal(sampleDataLocale(root), 'en')
  fs.mkdirSync(path.join(root, 'config'))
  const write = (body: string) => fs.writeFileSync(path.join(root, 'config', 'app.config.ts'), body)
  write(`export const APP_CONFIG = { i18n: { defaultLocale: 'es' as const, supportedLocales: ['en', 'es'] } }`)
  assert.equal(sampleDataLocale(root), 'es')
  write(`i18n: { defaultLocale: "pt-BR" }`)
  assert.equal(sampleDataLocale(root), 'pt-BR')
  write(`nothing here`)
  assert.equal(sampleDataLocale(root), 'en')
})

test('090_sample_data.sql, applied in existing databases, is not edited', () => {
  // sha256 of the file as 0.1.0-beta.206 shipped it (d20ed8ec3): the migration ledger flags a shipped file whose content changed
  const hash = createHash('sha256').update(fs.readFileSync(path.join(CORE, 'migrations/090_sample_data.sql'))).digest('hex')
  assert.equal(hash, '4211950a9f9c456c5e1892c3703822f42ca9b7a6fc0377ccfcb576aff9ad5545')
})

test('the new migrations are sample data, take the setting and touch only named users that are still en', () => {
  for (const file of NEW_MIGRATIONS) {
    const sql = fs.readFileSync(path.join(CORE, file), 'utf8')
    assert.ok(isSampleDataMigration(path.basename(file), sql), `${file} runs only where sample data runs`)
    assert.ok(sql.includes(`SET language = ${SETTING}`), file)
    assert.match(sql, /WHERE language = 'en'\s+AND [\s\S]*<> 'en'\s+AND email IN \(/, file)
    assert.doesNotMatch(sql, /LIKE/, file)
  }
})

test('the new template migrations run after the sample data they fix, and cover every user of it', () => {
  for (const name of ['blog', 'crm', 'productivity']) {
    const dir = path.join(CORE, 'templates/projects', name, 'migrations')
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql'))
    const fixName = '999c_sample_users_language_sample_data.sql'
    // template migrations have three-digit prefixes (migration-order.test.ts): it sorts last among the 999* files
    for (const f of files.filter(f => f !== fixName)) assert.ok(compareMigrations(f, fixName) < 0, `${name}: ${f}`)
    const users = new Set<string>()
    for (const f of files.filter(f => f.includes('sample_data') && f !== fixName)) {
      const sql = fs.readFileSync(path.join(dir, f), 'utf8')
      for (const [body] of sql.matchAll(/INSERT INTO "users"[\s\S]*?(?=\nON CONFLICT|;\s*\n)/g)) {
        for (const [email] of body.matchAll(/[a-z0-9._-]+@nextspark\.dev/g)) users.add(email)
      }
    }
    const fix = fs.readFileSync(path.join(dir, '999c_sample_users_language_sample_data.sql'), 'utf8')
    assert.ok(users.size > 0, name)
    for (const email of users) assert.ok(fix.includes(`'${email}'`), `${name}: ${email}`)
  }
})

test('both runners of db:migrate hand the default language to the migrations they run', () => {
  const runner = fs.readFileSync(path.join(CORE, 'scripts/db/run-migrations.mjs'), 'utf8')
  // core migrations and the project's content and entity migrations use separate connections
  assert.equal(runner.split(`set_config('nextspark.default_locale', $1, false)", [sampleDataLocale(projectRoot)]`).length - 1, 2)
})

test('091 gives the core sample users the default language, en when none is set, and runs again with no change', { skip, timeout: 240000 }, async t => {
  const seed = fs.readFileSync(path.join(CORE, 'migrations/090_sample_data.sql'), 'utf8')
  const fix = fs.readFileSync(path.join(CORE, NEW_MIGRATIONS[0]), 'utf8')
  const languages = async (locale: string | null) => {
    const { owner } = await cutoverDatabase(t)
    await owner.query(`SET nextspark.seed_sample_data = 'on'`)
    if (locale) await owner.query(`SET nextspark.default_locale = '${locale}'`)
    await owner.query(seed)
    await owner.query(`UPDATE users SET language = 'fr' WHERE email = 'developer@nextspark.dev'`)
    await owner.query(fix)
    const once = (await owner.query(`SELECT email, language FROM users ORDER BY email`)).rows
    await owner.query(fix)
    assert.deepEqual((await owner.query(`SELECT email, language FROM users ORDER BY email`)).rows, once)
    return once.map(r => r.language)
  }
  // the developer chose fr in the profile: it stays; superadmin takes the project language
  assert.deepEqual(await languages('es'), ['fr', 'es'])
  assert.deepEqual(await languages(null), ['fr', 'en'])
})
