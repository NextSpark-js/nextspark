// The step of db:migrate that makes a new database end with the same policies as an upgraded one (#733).
//
// Core's migrations run before the project's entity migrations, so 033 and 035 find no entity_taxonomy_relations,
// pages_metas or posts_metas to change on a new database, and 043 sees only core's policies. A project created from an
// earlier template then keeps the policies that template declared. This step runs after the project's and its plugins'
// schema migrations, on every db:migrate, and is not recorded: it changes only what still needs it, so a database created
// in the past is corrected by its next run.
//
//  - a policy that is still the earlier template's (same name, command and role, and a bare `true` expression) is replaced by
//    the statement of 033 or 035, read from the migration file, so the SQL has one source;
//  - the cleanup function of the taxonomy relations is made SECURITY DEFINER with a fixed search_path when it is still
//    the earlier template's;
//  - 043 runs again: it wraps the helper calls of every policy that still has them bare.
// A policy the project wrote on purpose (another expression, role or command) is never replaced. All of it runs in
// one transaction, and changes nothing, and takes no lock, when there is nothing to change.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMigrationSql } from './migration-time-limit.mjs';

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
const M033 = '033_team_member_roles_and_taxonomy_relations.sql';
const M035 = '035_team_admin_metas_and_billing_policies.sql';
const M043 = '043_rls_helpers_select_wrapper.sql';

const ETR = 'entity_taxonomy_relations';
const ETR_FUNCTION = 'cleanup_entity_taxonomy_relations';
// The earlier template's function body, as pg_proc.prosrc, without whitespace
const ETR_FUNCTION_BODY = `BEGIN DELETE FROM public."entity_taxonomy_relations" WHERE "entityType" = TG_ARGV[0] AND "entityId" = OLD.id::text; RETURN OLD; END;`;

// The policies of the earlier templates: `true` for every row (the only form they were published in)
const earlier = (migration, table, policy, cmd, qual, withCheck, requires) => ({ migration, table, policy, cmd, qual, withCheck, requires });
const ETR_REQUIRES = [[ETR, 'entityType'], [ETR, 'entityId'], [ETR, 'taxonomyId']];
export const EARLIER_POLICIES = [
  earlier(M033, ETR, 'Entity taxonomy relations authenticated read', 'SELECT', 'true', null, ETR_REQUIRES),
  earlier(M033, ETR, 'Entity taxonomy relations authenticated insert', 'INSERT', null, 'true', ETR_REQUIRES),
  earlier(M033, ETR, 'Entity taxonomy relations authenticated delete', 'DELETE', 'true', null, ETR_REQUIRES),
  earlier(M035, 'pages_metas', 'pages_metas_auth_all', 'ALL', 'true', 'true', [['pages_metas', 'pageId'], ['pages', 'id'], ['pages', 'teamId']]),
  earlier(M035, 'posts_metas', 'posts_metas_auth_all', 'ALL', 'true', 'true', [['posts_metas', 'postId'], ['posts', 'id'], ['posts', 'teamId']]),
];

const quote = name => `"${name.replace(/"/g, '""')}"`;
const flat = text => text.replace(/\s+/g, ' ').trim();
const read = file => fs.readFileSync(path.join(MIGRATIONS, file), 'utf8');

/** The CREATE POLICY statement `file` has for `policy`, as written there: the migration is the source of what a policy becomes. */
export function policyStatement(file, policy) {
  const found = read(file).match(new RegExp(`CREATE POLICY\\s+${quote(policy).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^;]*;`));
  if (!found) throw new Error(`${file} has no CREATE POLICY ${quote(policy)}`);
  return found[0];
}

/** The ALTER FUNCTION statement 033 has for the cleanup function. */
export function functionStatement() {
  const found = read(M033).match(/ALTER FUNCTION public\.cleanup_entity_taxonomy_relations\(\)[^;]*;/);
  if (!found) throw new Error(`${M033} has no ALTER FUNCTION for ${ETR_FUNCTION}()`);
  return found[0];
}

const POLICIES = `SELECT p.tablename, p.policyname, p.permissive, p.roles::text AS roles, p.cmd, p.qual, p.with_check
  FROM pg_policies p WHERE p.schemaname = 'public' ORDER BY 1, 2`;

async function policySnapshot(client) {
  return new Map((await client.query(POLICIES)).rows.map(row => [`${row.tablename}\0${row.policyname}`, JSON.stringify(row)]));
}

/** The earlier policies and the function the database still has, and whether the migration role may change each. */
async function findEarlier(client) {
  const { rows } = await client.query(
    `SELECT p.tablename, p.policyname, p.permissive, p.roles::text AS roles, p.cmd, p.qual, p.with_check,
       pg_has_role(current_user, c.relowner, 'MEMBER') AS owned, pg_get_userbyid(c.relowner) AS owner
     FROM pg_policies p JOIN pg_class c ON c.relname = p.tablename AND c.relnamespace = 'public'::regnamespace
     WHERE p.schemaname = 'public' AND p.tablename = ANY($1)`,
    [[...new Set(EARLIER_POLICIES.map(item => item.table))]]
  );
  const hasColumn = async ([table, column]) =>
    (await client.query(
      `SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass($1) AND attname = $2 AND NOT attisdropped`,
      [`public.${quote(table)}`, column]
    )).rowCount > 0;
  const policies = [];
  for (const item of EARLIER_POLICIES) {
    const row = rows.find(r => r.tablename === item.table && r.policyname === item.policy);
    if (!row || row.permissive !== 'PERMISSIVE' || row.roles !== '{authenticated}' || row.cmd !== item.cmd) continue;
    if (flat(row.qual ?? 'null') !== (item.qual ?? 'null') || flat(row.with_check ?? 'null') !== (item.withCheck ?? 'null')) continue;
    let applies = true;
    for (const need of item.requires) applies &&= await hasColumn(need);
    if (applies) policies.push({ ...item, owned: row.owned, owner: row.owner });
  }
  const fn = (await client.query(
    `SELECT p.prosecdef, p.proconfig, p.prosrc, l.lanname, p.prorettype = 'trigger'::regtype AS trigger,
       pg_has_role(current_user, p.proowner, 'MEMBER') AS owned, pg_get_userbyid(p.proowner) AS owner
     FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
     WHERE p.oid = to_regprocedure('public.${ETR_FUNCTION}()')`
  )).rows[0];
  const functionIsEarlier = fn && !fn.prosecdef && fn.proconfig === null && fn.lanname === 'plpgsql' && fn.trigger && flat(fn.prosrc) === ETR_FUNCTION_BODY;
  return { policies, fn: functionIsEarlier ? fn : null };
}

const wrapperMessage = error => `${error.message}\nThe policy step of db:migrate changed nothing and can be run again.`;

/**
 * Runs the step. `client` is the migration connection (read-only in a dry run). Returns `{ lines }`: one line per policy
 * (or function) it changed, or in a dry run would change, and none when there was nothing to do.
 */
export async function reconcileEntityPolicies(client, { dryRun = false, limit = null, connectionString } = {}) {
  const { policies, fn } = await findEarlier(client);
  const lines = [];
  const notOwned = [...policies, ...(fn ? [{ ...fn, policy: `${ETR_FUNCTION}()` }] : [])].find(item => !item.owned);
  if (notOwned && !dryRun) {
    throw new Error(
      `${notOwned.policy} needs to change, and it belongs to the role ${notOwned.owner}, which the migration role (MIGRATE_DATABASE_URL or DATABASE_URL) is not a member of. ` +
        'Run db:migrate as the role that owns the tables. Nothing was changed.'
    );
  }

  const warnings = [];
  const onNotice = notice => {
    if (notice.severity === 'WARNING' && notice.message?.includes('left unchanged')) warnings.push(notice.message);
  };
  const statements = [
    ...policies.map(item => `DROP POLICY IF EXISTS ${quote(item.policy)} ON public.${quote(item.table)};\n${policyStatement(item.migration, item.policy)}`),
    ...(fn ? [functionStatement()] : []),
  ];
  for (const item of policies) lines.push(`${quote(item.policy)} on ${item.table}: replaced the earlier template's policy (USING (true)) with the one of ${item.migration.split('_')[0]}`);
  if (fn) lines.push(`${ETR_FUNCTION}(): made SECURITY DEFINER with a fixed search_path (033)`);

  client.on('notice', onNotice);
  try {
    const before = await policySnapshot(client);
    await client.query('BEGIN');
    try {
      if (statements.length > 0 && !dryRun) await runMigrationSql(client, { sql: statements.join('\n'), limit, connectionString, inTransaction: true });
      // 043 again: in a dry run the session is read-only, so each ALTER POLICY it would run is refused with a warning naming the policy
      await runMigrationSql(client, { sql: read(M043), limit, connectionString, inTransaction: true });
      if (dryRun) {
        await client.query('ROLLBACK');
      } else {
        await client.query('COMMIT');
      }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(wrapperMessage(error), { cause: error });
    }
    if (dryRun) {
      for (const message of warnings) {
        const named = message.match(/^([\s\S]*) on (\S+) left unchanged: ([\s\S]*)$/);
        if (named && !named[3].includes('a string literal contains a helper call')) lines.push(`${quote(named[1])} on ${named[2]}: would wrap its helper calls (043)`);
      }
      return { lines };
    }
    const after = await policySnapshot(client);
    const replaced = new Set(policies.map(item => `${item.table}\0${item.policy}`));
    for (const [key, value] of after) {
      if (before.get(key) === value || replaced.has(key)) continue;
      const [table, policy] = key.split('\0');
      lines.push(`${quote(policy)} on ${table}: wrapped its helper calls in (SELECT ...) (043)`);
    }
    // the policies 043 could not rewrite are said only when this run changed something: they are standing conditions it already warned about
    if (lines.length > 0) for (const message of warnings) lines.push(`⚠️  ${message}`);
    return { lines };
  } finally {
    client.off('notice', onNotice);
  }
}
