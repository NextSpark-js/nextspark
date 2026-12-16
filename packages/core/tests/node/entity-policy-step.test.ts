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
import { migrationProjects } from '../support/migration-project'
import { policyStatement, functionStatement, EARLIER_POLICIES } from '../../scripts/db/entity-policies.mjs'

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
    assert.match(dry.out, /"pages_metas_auth_all" on pages_metas: replaced the earlier template's policy/)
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
    assert.match(refused.out, /pages_metas_auth_all needs to change, and it belongs to the role owner/)
    assert.deepEqual(await policies(fresh.client), before)
    // the dry run still lists it
    assert.match(fresh.migrateWith({ DATABASE_URL: url }, '--dry-run').out, /"pages_metas_auth_all" on pages_metas: replaced/)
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
