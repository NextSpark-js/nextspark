/**
 * A new database ends with the same policies as an upgraded one (#733). Core's migrations run before the project's entity
 * migrations, so 033, 035 and 043 found no entity_taxonomy_relations, pages_metas or posts_metas to change on a new
 * database. db:migrate now ends its schema phase with a step that is not recorded: it replaces the policies and the
 * cleanup function that are still the earlier templates', and wraps the helper calls once more, whatever order the
 * migrations ran in.
 *
 * The earlier templates are the current starter's entity migrations with the policies they had before 033 and 035
 * (every published form was `USING (true)`); an upgraded database is core's migrations before 033, those entities, then
 * the rest of core's. Every test runs db:migrate as the runner does, on a throwaway cluster, and is skipped without
 * initdb and pg_ctl on the PATH.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { spawn } from 'node:child_process'
import { migrationProjects, RUNNER } from '../support/migration-project'
import { policyStatement, functionStatement, rewriteRule, reconcileEntityPolicies, EARLIER_POLICIES, ADVISORY_KEY } from '../../scripts/db/entity-policies.mjs'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const STARTER = path.join(CORE, 'templates/projects/starter/entities')
const { project, skip } = migrationProjects('entity-policy-step-pg')

const coreFiles = () => fs.readdirSync(path.join(CORE, 'migrations')).filter(f => f.endsWith('.sql') && !/^09\d_/.test(f)).sort()
const coreSql = (file: string) => fs.readFileSync(path.join(CORE, 'migrations', file), 'utf8')
const CORE_FILES = Object.fromEntries(coreFiles().map(f => [`packages/core/migrations/${f}`, coreSql(f)]))

/** The entity migration with its policies as the earlier templates had them. */
function earlier(file: string, sql: string) {
  let out = sql
  const swap = (re: RegExp, replacement: string) => {
    assert.equal(out.match(new RegExp(re.source, 'g'))?.length, 1, `${file}: ${re}`)
    out = out.replace(re, () => replacement)
  }
  if (file.endsWith('004_entity_taxonomy_relations.sql')) {
    const rel = 'ON public."entity_taxonomy_relations"'
    swap(/CREATE POLICY "Entity taxonomy relations authenticated read"[^;]*;/, `CREATE POLICY "Entity taxonomy relations authenticated read" ${rel} FOR SELECT TO authenticated USING (true);`)
    swap(/CREATE POLICY "Entity taxonomy relations authenticated insert"[^;]*;/, `CREATE POLICY "Entity taxonomy relations authenticated insert" ${rel} FOR INSERT TO authenticated WITH CHECK (true);`)
    swap(/CREATE POLICY "Entity taxonomy relations authenticated delete"[^;]*;/, `CREATE POLICY "Entity taxonomy relations authenticated delete" ${rel} FOR DELETE TO authenticated USING (true);`)
    swap(/\$\$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;/, '$$ LANGUAGE plpgsql;')
  }
  if (file.endsWith('002_pages_metas.sql')) swap(/CREATE POLICY "pages_metas_auth_all"[^;]*;/, 'CREATE POLICY "pages_metas_auth_all" ON "pages_metas" FOR ALL TO authenticated USING (true) WITH CHECK (true);')
  if (file.endsWith('006_posts_metas.sql')) swap(/CREATE POLICY "posts_metas_auth_all"[^;]*;/, 'CREATE POLICY "posts_metas_auth_all" ON "posts_metas" FOR ALL TO authenticated USING (true) WITH CHECK (true);')
  return out
}

/** The starter's pages and posts entity migrations, as `[path inside a project, sql]`, in the earlier or the current form. */
function entityFiles(form: 'earlier' | 'current') {
  const files: Array<[string, string]> = []
  for (const entity of ['pages', 'posts']) {
    const dir = path.join(STARTER, entity, 'migrations')
    for (const f of fs.readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) {
      const sql = fs.readFileSync(path.join(dir, f), 'utf8')
      files.push([`entities/${entity}/migrations/${f}`, form === 'earlier' ? earlier(f, sql) : sql])
    }
  }
  return files
}

const entityOrder = (files: Array<[string, string]>) => [...files].sort((a, b) => path.basename(a[0]).localeCompare(path.basename(b[0])))

/** A fixture project with the real core migrations and the starter's pages and posts, which db:migrate has not run yet. */
const migratable = (form: 'earlier' | 'current' = 'earlier', more: Record<string, string> = {}) =>
  project({ ...CORE_FILES, ...Object.fromEntries(entityFiles(form)), ...more })

const POLICIES = `SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check
  FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`
const FUNCTIONS = `SELECT proname, prosecdef, proconfig, prosrc FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY proname, oid`
const policies = async (client: pg.Client) => (await client.query(POLICIES)).rows
const functions = async (client: pg.Client) => (await client.query(FUNCTIONS)).rows
const state = async (client: pg.Client) => ({ policies: await policies(client), functions: await functions(client) })
const policyOf = async (client: pg.Client, table: string, name: string) =>
  (await client.query(`SELECT qual, with_check FROM pg_policies WHERE tablename = $1 AND policyname = $2`, [table, name])).rows[0]

const bare = /(?<!SELECT )(?<![.\w])\b(?:get_user_team_ids|is_superadmin|can_bypass_rls|get_auth_user_id)\(\)/

/** An upgraded database: core up to 032, the earlier entities, then the rest of core, as a project that updated core has it. */
async function upgraded(p: { client: pg.Client }) {
  const files = coreFiles()
  for (const f of files.filter(name => name < '033')) await p.client.query(coreSql(f))
  for (const [, sql] of entityOrder(entityFiles('earlier'))) await p.client.query(sql)
  for (const f of files.filter(name => name >= '033')) await p.client.query(coreSql(f))
}

const TABLES = ['entity_taxonomy_relations', 'pages_metas', 'posts_metas']
const migrated = async (form: 'earlier' | 'current' = 'earlier') => {
  const p = await migratable(form)
  const run = p.migrate()
  assert.equal(run.status, 0, run.out)
  return { p, run }
}

test('the policies a statement of core gives come from its migration files, and each earlier policy is one of them', { skip }, () => {
  for (const item of EARLIER_POLICIES) assert.match(policyStatement(item.migration, item.policy), /^CREATE POLICY/)
  assert.match(functionStatement(), /SECURITY DEFINER SET search_path = public;$/)
})

test('a new database with the earlier pages and posts migrations ends with the policies and function settings of an upgraded one', { skip, timeout: 240000 }, async () => {
  const fresh = await migratable('earlier')
  const old = await migratable('earlier')
  const current = await migratable('current')
  try {
    const run = fresh.migrate()
    assert.equal(run.status, 0, run.out)
    await upgraded(old)
    // a project created from today's templates: core's migrations, then the entities, as its first db:migrate does
    for (const f of coreFiles()) await current.client.query(coreSql(f))
    for (const [, sql] of entityOrder(entityFiles('current'))) await current.client.query(sql)

    const result = await state(fresh.client)
    assert.ok(result.policies.length > 40, 'the whole set of policies is compared, not a sample')
    assert.deepEqual(result.policies, (await state(old.client)).policies)
    assert.deepEqual(result.functions, (await state(old.client)).functions)
    assert.deepEqual(result.policies, (await state(current.client)).policies)
    assert.deepEqual(result.functions, (await state(current.client)).functions)

    // and says what it did, one line per policy
    for (const policy of ['Entity taxonomy relations authenticated read', 'Entity taxonomy relations authenticated insert', 'Entity taxonomy relations authenticated delete', 'pages_metas_auth_all', 'posts_metas_auth_all']) {
      assert.match(run.out, new RegExp(`- "${policy}" on \\w+: replaced the earlier template's policy`))
    }
    assert.match(run.out, /cleanup_entity_taxonomy_relations\(\): made SECURITY DEFINER/)
    assert.doesNotMatch(run.out, /USING \(true\)\n/)
    for (const table of TABLES) for (const row of result.policies.filter(r => r.tablename === table)) assert.doesNotMatch(`${row.qual} ${row.with_check}`, /^true| true$/)
  } finally {
    await Promise.all([fresh.end(), old.end(), current.end()])
  }
})

test('a database that already recorded every migration is corrected by the next db:migrate', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  const reference = await state(p.client)
  try {
    // what a database migrated before the step existed has: the earlier policies and function, and a project policy with bare calls
    await p.client.query(`
      DROP POLICY "Entity taxonomy relations authenticated read" ON entity_taxonomy_relations;
      DROP POLICY "Entity taxonomy relations authenticated insert" ON entity_taxonomy_relations;
      DROP POLICY "Entity taxonomy relations authenticated delete" ON entity_taxonomy_relations;
      CREATE POLICY "Entity taxonomy relations authenticated read" ON entity_taxonomy_relations FOR SELECT TO authenticated USING (true);
      CREATE POLICY "Entity taxonomy relations authenticated insert" ON entity_taxonomy_relations FOR INSERT TO authenticated WITH CHECK (true);
      CREATE POLICY "Entity taxonomy relations authenticated delete" ON entity_taxonomy_relations FOR DELETE TO authenticated USING (true);
      DROP POLICY pages_metas_auth_all ON pages_metas;
      CREATE POLICY pages_metas_auth_all ON pages_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);
      DROP POLICY posts_metas_auth_all ON posts_metas;
      CREATE POLICY posts_metas_auth_all ON posts_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);
      ALTER FUNCTION cleanup_entity_taxonomy_relations() SECURITY INVOKER RESET search_path;
      CREATE TABLE notes (id serial PRIMARY KEY, "teamId" text NOT NULL);
      ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "Notes team" ON notes FOR SELECT TO authenticated USING (public.is_superadmin() OR "teamId" = ANY (public.get_user_team_ids()));
    `)
    assert.match((await policyOf(p.client, 'notes', 'Notes team')).qual, bare)
    const run = p.migrate()
    assert.equal(run.status, 0, run.out)
    assert.match(run.out, /"Notes team" on notes: wrapped its helper calls/)
    const after = await state(p.client)
    assert.deepEqual(after.functions, reference.functions)
    assert.deepEqual(after.policies.filter(r => r.tablename !== 'notes'), reference.policies.filter(r => r.tablename !== 'notes'))
    assert.doesNotMatch((await policyOf(p.client, 'notes', 'Notes team')).qual, bare)
  } finally {
    await p.end()
  }
})

test('a policy the project wrote with the same name is kept, one table at a time', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  try {
    const custom = {
      entity_taxonomy_relations: ['Entity taxonomy relations authenticated read', `FOR SELECT TO authenticated USING ("entityType" = 'posts')`],
      pages_metas: ['pages_metas_auth_all', `FOR ALL TO authenticated USING ("isPublic") WITH CHECK ("isPublic")`],
      posts_metas: ['posts_metas_auth_all', `FOR ALL TO authenticated USING ("metaKey" <> 'secret') WITH CHECK (false)`],
    } as const
    for (const [table, [name, rest]] of Object.entries(custom)) {
      await p.client.query(`DROP POLICY "${name}" ON ${table}; CREATE POLICY "${name}" ON ${table} ${rest}`)
    }
    // the function with a body of the project's own
    await p.client.query(`CREATE OR REPLACE FUNCTION public.cleanup_entity_taxonomy_relations() RETURNS TRIGGER AS $$ BEGIN RETURN OLD; END; $$ LANGUAGE plpgsql`)
    await p.client.query(`ALTER FUNCTION public.cleanup_entity_taxonomy_relations() SECURITY INVOKER RESET search_path`)
    const before = await state(p.client)
    const run = p.migrate()
    assert.equal(run.status, 0, run.out)
    assert.doesNotMatch(run.out, /replaced the earlier template/)
    assert.deepEqual(await state(p.client), before)

    // the same name with the earlier `true` for a role, a command or a table that is not the template's is also the project's
    await p.client.query(`DROP POLICY pages_metas_auth_all ON pages_metas; CREATE POLICY pages_metas_auth_all ON pages_metas FOR SELECT TO authenticated USING (true)`)
    await p.client.query(`DROP POLICY posts_metas_auth_all ON posts_metas; CREATE POLICY posts_metas_auth_all ON posts_metas FOR ALL TO anon USING (true) WITH CHECK (true)`)
    const other = await state(p.client)
    assert.equal(p.migrate().status, 0)
    assert.deepEqual(await state(p.client), other)
  } finally {
    await p.end()
  }
})

test('a second db:migrate changes no policy, prints nothing about them and takes no lock that blocks a reader', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  const holder = new pg.Client({ connectionString: p.url })
  holder.on('error', () => {})
  await holder.connect()
  try {
    const before = await state(p.client)
    // a session that reads the three tables and the function's table: an ACCESS EXCLUSIVE lock of the step would wait for it
    await holder.query(`BEGIN; LOCK TABLE ${TABLES.join(', ')}, pages, posts, taxonomies, teams IN ACCESS SHARE MODE`)
    const run = p.migrateWith({ MIGRATION_TIMEOUT_SECONDS: '12' })
    assert.equal(run.status, 0, run.out)
    assert.doesNotMatch(run.out, /Policies of the entity tables|replaced the earlier|wrapped its helper/)
    assert.deepEqual(await state(p.client), before)
    await holder.query('ROLLBACK')
    const again = p.migrate()
    assert.equal(again.status, 0, again.out)
    assert.deepEqual(await state(p.client), before)
  } finally {
    await holder.end()
    await p.end()
  }
})

test('--dry-run writes nothing and lists the policies a real run corrects', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  try {
    await p.client.query(`
      DROP POLICY pages_metas_auth_all ON pages_metas;
      CREATE POLICY pages_metas_auth_all ON pages_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);
      CREATE TABLE notes (id serial PRIMARY KEY, "teamId" text NOT NULL);
      ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "Notes team" ON notes FOR SELECT TO authenticated USING (public.is_superadmin() OR "teamId" = ANY (public.get_user_team_ids()));
      CREATE POLICY "Notes literal" ON notes FOR SELECT TO authenticated USING ("teamId" <> 'is_superadmin()' AND public.is_superadmin());
    `)
    const before = await p.snapshot()
    const policiesBefore = await policies(p.client)
    const dry = p.migrate('--dry-run')
    assert.equal(dry.status, 0, dry.out)
    assert.match(dry.out, /would correct/)
    assert.match(dry.out, /"pages_metas_auth_all" on pages_metas: would try to replace the earlier template's policy/)
    assert.match(dry.out, /"Notes team" on notes: would wrap its helper calls/)
    assert.doesNotMatch(dry.out, /Notes literal/, 'a policy the rewrite would not touch is not listed')
    assert.deepEqual(await p.snapshot(), before)
    assert.deepEqual(await policies(p.client), policiesBefore)

    const real = p.migrate()
    assert.equal(real.status, 0, real.out)
    assert.match(real.out, /"pages_metas_auth_all" on pages_metas: replaced the earlier template's policy/)
    assert.match(real.out, /"Notes team" on notes: wrapped its helper calls/)
    assert.doesNotMatch((await policyOf(p.client, 'pages_metas', 'pages_metas_auth_all')).qual, /^true$/)
    assert.doesNotMatch(p.migrate('--dry-run').out, /would correct/)
  } finally {
    await p.end()
  }
})

test('--dry-run says before the list of policies that a pending migration may already make those changes', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  try {
    await p.client.query(`
      DROP POLICY pages_metas_auth_all ON pages_metas;
      CREATE POLICY pages_metas_auth_all ON pages_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);
    `)
    // nothing pending: the list is what the run does, and carries no caveat
    const settled = p.migrate('--dry-run').out
    assert.match(settled, /would correct/)
    assert.doesNotMatch(settled, /may already make some of these changes/)

    await p.client.query(`DELETE FROM _migrations WHERE filename = '050_team_invitations_select_policy.sql'`)
    const dry = p.migrate('--dry-run').out
    const header = dry.indexOf('would correct')
    const caveat = dry.indexOf('may already make some of these changes')
    assert.ok(header > 0 && caveat > header, 'the caveat follows the header of the list')
    assert.ok(caveat < dry.indexOf('"pages_metas_auth_all" on pages_metas: would try to replace'), 'and comes before the first line of the list')
    assert.doesNotMatch(dry, /the list above is what the database has today/)
  } finally {
    await p.end()
  }
})

test('as nextspark_app, a member of one team reads and writes only the rows of their team in the three tables after a fresh migration', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  const login = 'app_login_733'
  try {
    await p.client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${login}') THEN CREATE ROLE ${login} LOGIN NOSUPERUSER NOBYPASSRLS INHERIT IN ROLE nextspark_app; END IF; END $$`)
    await p.client.query(`
      INSERT INTO users (id, email, name, role, "emailVerified") VALUES ('ua', 'ua@example.test', 'A', 'member', true), ('ub', 'ub@example.test', 'B', 'member', true);
      INSERT INTO teams (id, name, slug, "ownerId") VALUES ('ta', 'Team A', 'ta', 'ua'), ('tb', 'Team B', 'tb', 'ub');
      INSERT INTO team_members ("teamId", "userId", role) VALUES ('ta', 'ua', 'owner'), ('tb', 'ub', 'owner');
      INSERT INTO pages (id, "userId", "teamId", slug, title) VALUES ('11111111-1111-1111-1111-111111111111', 'ua', 'ta', 'page-a', 'A'), ('22222222-2222-2222-2222-222222222222', 'ub', 'tb', 'page-b', 'B');
      INSERT INTO posts (id, "userId", "teamId", slug, title) VALUES ('11111111-1111-1111-1111-111111111111', 'ua', 'ta', 'page-a', 'A'), ('22222222-2222-2222-2222-222222222222', 'ub', 'tb', 'page-b', 'B');
      INSERT INTO pages_metas ("pageId", "metaKey") VALUES ('11111111-1111-1111-1111-111111111111', 'a'), ('22222222-2222-2222-2222-222222222222', 'b');
      INSERT INTO posts_metas ("postId", "metaKey") VALUES ('11111111-1111-1111-1111-111111111111', 'a'), ('22222222-2222-2222-2222-222222222222', 'b');
      INSERT INTO taxonomies (id, type, slug, name) VALUES ('tax1', 'tag', 'tax1', 'Tax 1');
      INSERT INTO entity_taxonomy_relations ("entityType", "entityId", "taxonomyId") VALUES ('posts', '11111111-1111-1111-1111-111111111111', 'tax1'), ('posts', '22222222-2222-2222-2222-222222222222', 'tax1');
    `)
    const app = new pg.Client({ connectionString: `postgresql://${login}@127.0.0.1:${p.port}/${p.database}?sslmode=disable` })
    app.on('error', () => {})
    await app.connect()
    const as = async (sql: string) => {
      await app.query('BEGIN')
      try {
        await app.query(`SET LOCAL app.user_id = 'ua'`)
        const result = await app.query(sql)
        await app.query('COMMIT')
        return result
      } catch (error) {
        await app.query('ROLLBACK')
        throw error
      }
    }
    const A = '11111111-1111-1111-1111-111111111111'
    const B = '22222222-2222-2222-2222-222222222222'
    try {
      assert.deepEqual((await as('SELECT "metaKey" FROM pages_metas')).rows, [{ metaKey: 'a' }])
      assert.deepEqual((await as('SELECT "metaKey" FROM posts_metas')).rows, [{ metaKey: 'a' }])
      assert.deepEqual((await as('SELECT "entityId" FROM entity_taxonomy_relations')).rows, [{ entityId: A }])
      // writes to their own team's rows go through; the other team's do not (no row matches, or the new row is refused)
      assert.equal((await as(`UPDATE pages_metas SET "metaValue" = '1' WHERE "pageId" = '${A}'`)).rowCount, 1)
      assert.equal((await as(`UPDATE pages_metas SET "metaValue" = '1' WHERE "pageId" = '${B}'`)).rowCount, 0)
      assert.equal((await as(`DELETE FROM posts_metas WHERE "postId" = '${B}'`)).rowCount, 0)
      await assert.rejects(as(`INSERT INTO posts_metas ("postId", "metaKey") VALUES ('${B}', 'x')`), /row-level security/)
      await assert.rejects(as(`INSERT INTO pages_metas ("pageId", "metaKey") VALUES ('${B}', 'x')`), /row-level security/)
      await assert.rejects(as(`INSERT INTO entity_taxonomy_relations ("entityType", "entityId", "taxonomyId") VALUES ('pages', '${B}', 'tax1')`), /row-level security/)
      assert.equal((await as(`DELETE FROM entity_taxonomy_relations WHERE "entityId" = '${B}'`)).rowCount, 0)
      assert.equal((await as(`DELETE FROM entity_taxonomy_relations WHERE "entityId" = '${A}'`)).rowCount, 1)
    } finally {
      await app.end()
    }
  } finally {
    await p.end()
  }
})

test('a migration role that is not a superuser corrects the policies it owns, and a table of another role stops the run with a message', { skip, timeout: 240000 }, async () => {
  const fresh = await migratable('earlier')
  try {
    await fresh.client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migrator_733') THEN CREATE ROLE migrator_733 LOGIN NOSUPERUSER CREATEROLE; END IF; END $$`)
    await fresh.client.query(`ALTER DATABASE ${fresh.database} OWNER TO migrator_733; ALTER SCHEMA public OWNER TO migrator_733`)
    const url = fresh.url.replace('//owner@', '//migrator_733@')
    const run = fresh.migrateWith({ DATABASE_URL: url })
    assert.equal(run.status, 0, run.out)
    assert.match(run.out, /"pages_metas_auth_all" on pages_metas: replaced the earlier template's policy/)

    // another role owns a table that still has the earlier policy: the run says which, and changes nothing
    await fresh.client.query(`
      DROP POLICY pages_metas_auth_all ON pages_metas;
      CREATE POLICY pages_metas_auth_all ON pages_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);
      ALTER TABLE pages_metas OWNER TO owner;`)
    const before = await policies(fresh.client)
    const refused = fresh.migrateWith({ DATABASE_URL: url })
    assert.notEqual(refused.status, 0)
    assert.match(refused.out, /"pages_metas_auth_all" on pages_metas belongs to the role owner/)
    assert.deepEqual(await policies(fresh.client), before)
    // the dry run still lists it
    assert.match(fresh.migrateWith({ DATABASE_URL: url }, '--dry-run').out, /a real run would stop: "pages_metas_auth_all" on pages_metas belongs to the role owner/)
    // and the run that owns the table corrects it
    assert.equal(fresh.migrate().status, 0)
    assert.doesNotMatch((await policyOf(fresh.client, 'pages_metas', 'pages_metas_auth_all')).qual, /^true$/)
  } finally {
    await fresh.end()
  }
})

test('a project without pages or posts migrates, and the step finds nothing to do', { skip, timeout: 240000 }, async () => {
  const p = await project(CORE_FILES)
  try {
    const run = p.migrate()
    assert.equal(run.status, 0, run.out)
    assert.doesNotMatch(run.out, /Policies of the entity tables/)
    assert.equal(p.migrate().status, 0)
  } finally {
    await p.end()
  }
})


// ---------------------------------------------------------------------------------------------------------------
// Round 2: a table of another role, the dry run, the error messages, concurrency and the roles that own the tables
// ---------------------------------------------------------------------------------------------------------------

type Migrating = Awaited<ReturnType<typeof migratable>>
const EARLIER_METAS = `DROP POLICY pages_metas_auth_all ON pages_metas;
  CREATE POLICY pages_metas_auth_all ON pages_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);`

/** db:migrate as a process of its own, so that two can run at once. */
const migrateAsync = (p: Migrating) =>
  new Promise<{ status: number | null; out: string }>(resolve => {
    const env = { ...process.env, DATABASE_URL: p.url }
    delete env.MIGRATE_DATABASE_URL
    delete env.MIGRATION_TIMEOUT_SECONDS
    const child = spawn(process.execPath, [RUNNER, '--no-env-file'], { cwd: p.root, env })
    let out = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (out += d))
    child.on('close', status => resolve({ status, out }))
  })

const role = (client: pg.Client, name: string, options: string) =>
  client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${name}') THEN CREATE ROLE ${name} ${options}; END IF; END $$`)

/** A fixture project whose migration role is not a superuser and owns the database; the first run is made by it. */
async function asMigrator(files: Record<string, string> = {}, form: 'earlier' | 'current' = 'earlier') {
  const p = await migratable(form, files)
  await role(p.client, 'migrator_733', 'LOGIN NOSUPERUSER CREATEROLE')
  await role(p.client, 'other_733', 'NOLOGIN')
  await p.client.query(`ALTER DATABASE ${p.database} OWNER TO migrator_733; ALTER SCHEMA public OWNER TO migrator_733`)
  const env = { DATABASE_URL: p.url.replace('//owner@', '//migrator_733@') }
  return { p, env }
}

const FOREIGN_TABLE = `
  CREATE TABLE ext_t (id text, "teamId" text);
  ALTER TABLE ext_t ENABLE ROW LEVEL SECURITY;
  CREATE POLICY ext_p ON ext_t TO authenticated USING (public.is_superadmin() OR "teamId" = ANY (public.get_user_team_ids()));
  ALTER TABLE ext_t OWNER TO other_733;`

test('a table of another role with a bare helper call is a warning, and the policies the role owns are still corrected in that run (B1)', { skip, timeout: 240000 }, async () => {
  const { p, env } = await asMigrator()
  try {
    assert.equal(p.migrateWith(env).status, 0)
    await p.client.query(`${EARLIER_METAS}
      CREATE TABLE mine_t (id text, "teamId" text);
      ALTER TABLE mine_t ENABLE ROW LEVEL SECURITY;
      CREATE POLICY mine_p ON mine_t TO authenticated USING (public.is_superadmin() OR "teamId" = ANY (public.get_user_team_ids()));
      ALTER TABLE mine_t OWNER TO migrator_733;
      CREATE TABLE secret_t (id text);
      ALTER TABLE secret_t OWNER TO other_733;
      CREATE POLICY mine_q ON mine_t TO authenticated USING (public.is_superadmin() OR EXISTS (SELECT 1 FROM secret_t s WHERE s.id = mine_t.id));
      ${FOREIGN_TABLE}`)
    const run = p.migrateWith(env)
    assert.equal(run.status, 0, run.out)
    assert.match(run.out, /All migrations completed/)
    assert.match(run.out, /"pages_metas_auth_all" on pages_metas: replaced the earlier template's policy/)
    assert.match(run.out, /"mine_p" on mine_t: wrapped its helper calls/)
    assert.match(run.out, /"mine_q" on mine_t: wrapped its helper calls/, 'a sub-select on a table the role cannot read is wrapped as 043 wraps it')
    assert.match(run.out, /"ext_p" on ext_t belongs to the role other_733: its helper calls are not wrapped/)
    assert.doesNotMatch((await policyOf(p.client, 'pages_metas', 'pages_metas_auth_all')).qual, /^true$/)
    assert.doesNotMatch((await policyOf(p.client, 'mine_t', 'mine_p')).qual, bare)
    assert.match((await policyOf(p.client, 'ext_t', 'ext_p')).qual, bare, 'the table of another role is left as it was')
    // the warning is one line per policy, on every run, and the run still passes
    const again = p.migrateWith(env)
    assert.equal(again.status, 0, again.out)
    // once where it is found and once in the summary at the end
    assert.equal(again.out.split('\n').filter(l => l.includes('"ext_p" on ext_t')).length, 2)
    assert.doesNotMatch(again.out, /Policies of the entity tables brought/)
    // the dry run says the same, and writes nothing
    const before = await p.snapshot()
    const dry = p.migrateWith(env, '--dry-run')
    assert.equal(dry.status, 0, dry.out)
    assert.match(dry.out, /a real run would warn: "ext_p" on ext_t belongs to the role other_733/)
    assert.deepEqual(await p.snapshot(), before)
  } finally {
    await p.end()
  }
})

test('a dry run needs no lc_messages or client_min_messages, handles a table name with a space, and lists no policy 043 leaves alone', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  try {
    await p.client.query(`ALTER DATABASE ${p.database} SET client_min_messages = error`)
    await p.client.query(`
      ${EARLIER_METAS}
      CREATE TABLE "my tab" (id text, "teamId" text);
      ALTER TABLE "my tab" ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "my pol" ON "my tab" TO authenticated USING (public.is_superadmin() OR "teamId" = ANY (public.get_user_team_ids()));
      CREATE TABLE lit_t (id text, title text);
      ALTER TABLE lit_t ENABLE ROW LEVEL SECURITY;
      CREATE POLICY lit_p ON lit_t TO authenticated USING (title <> 'is_superadmin()' AND public.is_superadmin());
      CREATE TABLE ord_t (id text);
      ALTER TABLE ord_t ENABLE ROW LEVEL SECURITY;
      CREATE POLICY ord_p ON ord_t TO authenticated USING (EXISTS (SELECT 1 FROM public.get_user_team_ids() WITH ORDINALITY AS t(team, n) WHERE n = 1));`)
    const before = await p.snapshot()
    const policiesBefore = await policies(p.client)
    const dry = p.migrate('--dry-run')
    assert.equal(dry.status, 0, dry.out)
    assert.match(dry.out, /"my pol" on my tab: would wrap its helper calls/)
    assert.match(dry.out, /"pages_metas_auth_all" on pages_metas: would try to replace/)
    assert.doesNotMatch(dry.out, /lit_p|ord_p/, 'a policy 043 leaves alone is not a change')
    assert.deepEqual(await p.snapshot(), before)
    assert.deepEqual(await policies(p.client), policiesBefore)

    const real = p.migrate()
    assert.equal(real.status, 0, real.out)
    assert.match(real.out, /"my pol" on my tab: wrapped its helper calls/)
    assert.doesNotMatch(real.out, /lit_p|ord_p/)
    assert.doesNotMatch((await policyOf(p.client, 'my tab', 'my pol')).qual, bare)
    // nothing is left to list, and the policies 043 leaves alone are not a change on every run
    assert.doesNotMatch(p.migrate('--dry-run').out, /would (wrap|try to replace)/)
    const again = p.migrate()
    assert.equal(again.status, 0, again.out)
    assert.doesNotMatch(again.out, /Policies of the entity tables|wrapped|replaced/)
  } finally {
    await p.end()
  }
})

test('the rewrite is the one of 043: the same policies end the same, whichever of the two ran', { skip, timeout: 240000 }, async () => {
  const corpus = `
    CREATE TABLE ent_team (id serial PRIMARY KEY, "teamId" text NOT NULL, "userId" text, title text);
    ALTER TABLE ent_team ENABLE ROW LEVEL SECURITY;
    CREATE POLICY ent_team_all ON ent_team FOR ALL TO authenticated
      USING (public.is_superadmin() OR "teamId" = ANY(public.get_user_team_ids()))
      WITH CHECK (public.is_superadmin() OR "teamId" = ANY(public.get_user_team_ids()));
    CREATE POLICY ent_user_select ON ent_team FOR SELECT TO authenticated USING ("userId" = public.get_auth_user_id());
    CREATE POLICY ent_user_insert ON ent_team FOR INSERT TO authenticated WITH CHECK ("userId" = public.get_auth_user_id());
    CREATE POLICY ent_other ON ent_team FOR SELECT TO authenticated USING ("teamId" <> ALL (public.get_user_team_ids()));
    CREATE POLICY ent_lit ON ent_team FOR SELECT TO authenticated USING (title <> 'is_superadmin()' AND "userId" = public.get_auth_user_id());
    CREATE POLICY ent_esc ON ent_team FOR SELECT TO authenticated USING (title <> 'it''s is_superadmin()');
    CREATE POLICY ent_ident ON ent_team FOR SELECT TO authenticated USING (title <> 'x' AND public.can_bypass_rls());
    CREATE TABLE ent_child (id serial PRIMARY KEY, "parentId" int NOT NULL REFERENCES ent_team(id));
    ALTER TABLE ent_child ENABLE ROW LEVEL SECURITY;
    CREATE POLICY ent_child_all ON ent_child FOR ALL TO authenticated USING (
      EXISTS (SELECT 1 FROM ent_team p WHERE p.id = "parentId" AND (p."teamId" = ANY(public.get_user_team_ids()) OR public.is_superadmin())));
    CREATE POLICY ent_ord ON ent_child FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.get_user_team_ids() WITH ORDINALITY AS t(team, n) WHERE n = 1));
    -- functions of the project: one that raises without a signed-in user, a setting with no default, and a slow one
    CREATE FUNCTION public.ent_member() RETURNS text LANGUAGE plpgsql STABLE AS $$BEGIN
      IF coalesce(current_setting('app.user_id', true), '') = '' THEN RAISE EXCEPTION 'not signed in'; END IF; RETURN 'x'; END$$;
    CREATE FUNCTION public.ent_slow() RETURNS text LANGUAGE plpgsql STABLE AS $$BEGIN PERFORM pg_sleep(0.3); RETURN 'x'; END$$;
    CREATE POLICY ent_raises ON ent_team FOR SELECT TO authenticated USING (public.is_superadmin() OR title = public.ent_member());
    CREATE POLICY ent_setting ON ent_team FOR SELECT TO authenticated USING (public.is_superadmin() OR "teamId" = current_setting('app.team_id'));
    CREATE POLICY ent_slow_p ON ent_team FOR SELECT TO authenticated USING (public.is_superadmin() OR title = public.ent_slow());`
  const [a, b] = [await migrated('current'), await migrated('current')]
  try {
    await b.p.client.query(`ALTER DATABASE ${b.p.database} SET track_functions = 'all'`)
    await a.p.client.query(corpus)
    await b.p.client.query(corpus)
    await a.p.client.query(fs.readFileSync(path.join(CORE, 'migrations/043_rls_helpers_select_wrapper.sql'), 'utf8'))
    const ran = b.p.migrate()
    assert.equal(ran.status, 0, ran.out)
    const ent = async (c: pg.Client) => (await policies(c)).filter(r => r.tablename.startsWith('ent_'))
    const wrapped = await ent(a.p.client)
    assert.deepEqual(await ent(b.p.client), wrapped)
    assert.ok(wrapped.some(r => !bare.test(`${r.qual}`)) && wrapped.length === 12)
    for (const name of ['ent_raises', 'ent_setting', 'ent_slow_p']) assert.doesNotMatch(String(wrapped.find(r => r.policyname === name)?.qual), bare, `${name} is wrapped as 043 wraps it`)
    // the step checks the rewritten expressions without running anything of the project
    const calls = await b.p.client.query(`SELECT funcname, calls FROM pg_stat_user_functions WHERE funcname IN ('ent_member', 'ent_slow')`)
    assert.deepEqual(calls.rows, [], 'no function of the project ran')
    assert.ok(Object.keys(rewriteRule()).length === 6)
  } finally {
    await Promise.all([a.p.end(), b.p.end()])
  }
})

test('a schema whose column types do not fit the statement of 035 gets a warning that names the policy, and the rest of the step goes on', { skip, timeout: 240000 }, async () => {
  const uuidPosts = `
    CREATE TABLE posts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "teamId" uuid NOT NULL);
    CREATE TABLE posts_metas (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, "postId" uuid NOT NULL REFERENCES posts(id), "metaKey" text NOT NULL);
    ALTER TABLE posts_metas ENABLE ROW LEVEL SECURITY;
    CREATE POLICY posts_metas_auth_all ON posts_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);
    CREATE TABLE notes (id text, "teamId" text);
    ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Notes team" ON notes FOR SELECT TO authenticated USING (public.is_superadmin());`
  const p = await project({ ...CORE_FILES, 'entities/posts/migrations/001_posts.sql': uuidPosts })
  try {
    const run = p.migrate()
    assert.equal(run.status, 0, run.out)
    assert.match(run.out, /"posts_metas_auth_all" on posts_metas is still the earlier template's policy: .*cannot be applied to this schema.*Write a policy of your own for it that limits the rows to the caller's teams/)
    // it points to the guide on GitHub, which a project has no path to
    assert.match(run.out, /see https:\/\/github\.com\/NextSpark-js\/nextspark\/blob\/main\/packages\/core\/docs\/10-backend\/03-rls-policies\.md#a-new-database-and-an-upgraded-one\)/)
    // and it is said again as the last thing printed, after the migration history
    const tail = run.out.slice(run.out.lastIndexOf('All migrations completed'))
    assert.match(tail, /Policies of the entity tables left as they are:\n\s+- "posts_metas_auth_all" on posts_metas is still the earlier template's policy/)
    assert.doesNotMatch(run.out, /not recorded as run|starts the file over/)
    assert.match((await policyOf(p.client, 'posts_metas', 'posts_metas_auth_all')).qual, /^true$/)
    assert.doesNotMatch((await policyOf(p.client, 'notes', 'Notes team')).qual, bare)
    assert.equal(p.migrate().status, 0)
  } finally {
    await p.end()
  }
})

test('a posts table without "teamId" is not the template\'s: its policy stays and nothing fails', { skip, timeout: 240000 }, async () => {
  const plain = `
    CREATE TABLE posts (id text PRIMARY KEY);
    CREATE TABLE posts_metas (id text PRIMARY KEY, "postId" text NOT NULL, "metaKey" text);
    ALTER TABLE posts_metas ENABLE ROW LEVEL SECURITY;
    CREATE POLICY posts_metas_auth_all ON posts_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);`
  const p = await project({ ...CORE_FILES, 'entities/posts/migrations/001_posts.sql': plain })
  try {
    const run = p.migrate()
    assert.equal(run.status, 0, run.out)
    assert.match((await policyOf(p.client, 'posts_metas', 'posts_metas_auth_all')).qual, /^true$/)
    assert.doesNotMatch(run.out, /posts_metas_auth_all/)
  } finally {
    await p.end()
  }
})

test('a RESTRICTIVE policy with the earlier name and expression is the project\'s and is kept', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  try {
    await p.client.query(`DROP POLICY pages_metas_auth_all ON pages_metas;
      CREATE POLICY pages_metas_auth_all ON pages_metas AS RESTRICTIVE FOR ALL TO authenticated USING (true) WITH CHECK (true)`)
    const before = await state(p.client)
    const run = p.migrate()
    assert.equal(run.status, 0, run.out)
    assert.deepEqual(await state(p.client), before)
  } finally {
    await p.end()
  }
})

test('a failure in the middle of the 033 and 035 part undoes the whole part, names the policy, and a later run passes', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  const holder = new pg.Client({ connectionString: p.url })
  holder.on('error', () => {})
  await holder.connect()
  try {
    await p.client.query(`
      DROP POLICY "Entity taxonomy relations authenticated read" ON entity_taxonomy_relations;
      CREATE POLICY "Entity taxonomy relations authenticated read" ON entity_taxonomy_relations FOR SELECT TO authenticated USING (true);
      ${EARLIER_METAS}
      DROP POLICY posts_metas_auth_all ON posts_metas;
      CREATE POLICY posts_metas_auth_all ON posts_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);`)
    const before = await state(p.client)
    // a session that keeps the last table of the part locked against changes (reads go on): the part gets to it after it replaced the others
    await holder.query('BEGIN; LOCK TABLE posts_metas IN SHARE MODE')
    const run = p.migrateWith({ MIGRATION_TIMEOUT_SECONDS: '4' })
    assert.notEqual(run.status, 0)
    assert.match(run.out, /The policy step of db:migrate could not replace "posts_metas_auth_all" on posts_metas: did not finish within 4 s/)
    assert.match(run.out, /run pnpm db:migrate again/)
    assert.doesNotMatch(run.out, /not recorded as run|starts the file over/)
    await holder.query('ROLLBACK')
    assert.deepEqual(await state(p.client), before, 'the policies replaced before the failure were put back')
    const again = p.migrate()
    assert.equal(again.status, 0, again.out)
    assert.doesNotMatch((await policyOf(p.client, 'posts_metas', 'posts_metas_auth_all')).qual, /^true$/)
  } finally {
    await holder.end()
    await p.end()
  }
})

test('a member of the owner role that does not inherit its privileges stops the step with a message, not with an error from Postgres', { skip, timeout: 240000 }, async () => {
  const { p, env } = await asMigrator()
  try {
    assert.equal(p.migrateWith(env).status, 0)
    await role(p.client, 'member_733', 'LOGIN NOSUPERUSER NOINHERIT')
    await p.client.query(`GRANT migrator_733 TO member_733; GRANT CONNECT ON DATABASE ${p.database} TO member_733; ${EARLIER_METAS}`)
    const before = await policies(p.client)
    const member = new pg.Client({ connectionString: p.url.replace('//owner@', '//member_733@') })
    member.on('error', () => {})
    await member.connect()
    try {
      await assert.rejects(reconcileEntityPolicies(member), /"pages_metas_auth_all" on pages_metas belongs to the role migrator_733/)
      const dry = await reconcileEntityPolicies(member, { dryRun: true })
      assert.match(dry.lines.join('\n'), /a real run would stop: "pages_metas_auth_all" on pages_metas belongs to the role migrator_733/)
    } finally {
      await member.end()
    }
    assert.deepEqual(await policies(p.client), before)
  } finally {
    await p.end()
  }
})

test('the step waits for the advisory lock, and two db:migrate at once both pass', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  const holder = new pg.Client({ connectionString: p.url })
  holder.on('error', () => {})
  await holder.connect()
  try {
    const reference = await state(p.client)
    await p.client.query(EARLIER_METAS)
    await holder.query('BEGIN')
    await holder.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_KEY])
    const waiting = async () => (await p.client.query(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`)).rowCount > 0
    const run = migrateAsync(p)
    let exited = false
    void run.then(() => { exited = true })
    const deadline = Date.now() + 60000
    while (!(await waiting()) && !exited && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
    assert.ok(await waiting(), 'the run waits for the lock the step takes first')
    await holder.query('COMMIT')
    const done = await run
    assert.equal(done.status, 0, done.out)
    assert.match(done.out, /"pages_metas_auth_all" on pages_metas: replaced/)

    // two runs at once with work to do: both pass, and the work is done once
    await p.client.query(EARLIER_METAS)
    const [first, second] = await Promise.all([migrateAsync(p), migrateAsync(p)])
    assert.equal(first.status, 0, first.out)
    assert.equal(second.status, 0, second.out)
    assert.equal([first, second].filter(r => /pages_metas_auth_all" on pages_metas: replaced/.test(r.out)).length, 1)
    assert.deepEqual((await state(p.client)).policies, reference.policies)
  } finally {
    await holder.end().catch(() => {})
    await p.end()
  }
})

test('a step that times out leaves no session holding the advisory lock, even when a migration of the run switched the session limit off', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('earlier')
  const holder = new pg.Client({ connectionString: p.url })
  holder.on('error', () => {})
  await holder.connect()
  try {
    await p.client.query(`${EARLIER_METAS}
      DROP POLICY posts_metas_auth_all ON posts_metas;
      CREATE POLICY posts_metas_auth_all ON posts_metas FOR ALL TO authenticated USING (true) WITH CHECK (true);`)
    // a migration of the same run that turns the session's statement_timeout off
    p.write('entities/widgets/migrations/002_no_limit.sql', 'SET statement_timeout = 0;')
    await holder.query('BEGIN; LOCK TABLE posts_metas IN SHARE MODE')
    const run = p.migrateWith({ MIGRATION_TIMEOUT_SECONDS: '3' })
    assert.notEqual(run.status, 0)
    assert.match(run.out, /The policy step of db:migrate could not replace "posts_metas_auth_all" on posts_metas: did not finish within 3 s/)
    // the server ends the statement by its own limit: the lock is free while the other session still holds the table
    const held = async () => (await p.client.query(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted`)).rowCount > 0
    const deadline = Date.now() + 15000
    while ((await held()) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(await held(), false, 'no session of the step still holds the advisory lock')
    await holder.query('ROLLBACK')
  } finally {
    await holder.end()
    await p.end()
  }
})

test('the statement the step prepares to check a rewrite never outlives the check, whether the rewrite is accepted or rejected', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('current')
  const client = new pg.Client({ connectionString: p.url })
  client.on('error', () => {})
  await client.connect()
  try {
    await p.client.query(`
      CREATE TABLE ok_t (id text, "teamId" text);
      ALTER TABLE ok_t ENABLE ROW LEVEL SECURITY;
      CREATE POLICY ok_p ON ok_t TO authenticated USING (public.is_superadmin() OR "teamId" = ANY (public.get_user_team_ids()));
      CREATE TABLE ord_t (id text);
      ALTER TABLE ord_t ENABLE ROW LEVEL SECURITY;
      CREATE POLICY ord_p ON ord_t TO authenticated USING (EXISTS (SELECT 1 FROM public.get_user_team_ids() WITH ORDINALITY AS t(team, n) WHERE n = 1));`)
    const { lines } = await reconcileEntityPolicies(client, { dryRun: true })
    assert.deepEqual(lines, ['"ok_p" on ok_t: would wrap its helper calls in (SELECT ...) (043)'])
    assert.equal((await client.query('SELECT count(*)::int AS n FROM pg_prepared_statements')).rows[0].n, 0)
  } finally {
    await client.end()
    await p.end()
  }
})

test('a session that already has a prepared statement of the check\'s name stops the step; it is not read as the database rejecting the policy', { skip, timeout: 240000 }, async () => {
  const { p } = await migrated('current')
  const client = new pg.Client({ connectionString: p.url })
  client.on('error', () => {})
  await client.connect()
  try {
    await p.client.query(`
      CREATE TABLE ok_t (id text, "teamId" text);
      ALTER TABLE ok_t ENABLE ROW LEVEL SECURITY;
      CREATE POLICY ok_p ON ok_t TO authenticated USING (public.is_superadmin() OR "teamId" = ANY (public.get_user_team_ids()));`)
    await client.query('PREPARE nextspark_policy_check AS SELECT 1')
    await assert.rejects(reconcileEntityPolicies(client, { dryRun: true }), /could not check the rewrite of "ok_p" on ok_t/)
    await client.query('DEALLOCATE nextspark_policy_check')
    const { lines } = await reconcileEntityPolicies(client, { dryRun: true })
    assert.deepEqual(lines, ['"ok_p" on ok_t: would wrap its helper calls in (SELECT ...) (043)'])
  } finally {
    await client.end()
    await p.end()
  }
})
