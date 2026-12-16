// The step of db:migrate that makes a new database end with the same policies as an upgraded one (#733).
//
// Core's migrations run before the project's entity migrations, so 033 and 035 find no entity_taxonomy_relations,
// pages_metas or posts_metas to change on a new database, and 043 sees only core's policies. A project created from an
// earlier template then keeps the policies that template declared. This step runs after the project's and its plugins'
// schema migrations, on every db:migrate, and is not recorded: it changes only what still needs it, so a database created
// in the past is corrected by its next run. It has two parts, each in its own transaction that starts with the same
// advisory lock (two runs at once wait for each other), and each decides what to change after it holds the lock:
//
//  1. The policies of 033 and 035. A policy that is still the earlier template's (same name, permissive, role
//     authenticated, same command, and a bare `true` expression) is replaced by the statement of 033 or 035, read from the
//     migration file; the cleanup function of the taxonomy relations is made SECURITY DEFINER with a fixed search_path when
//     it is still the earlier template's. A policy the project wrote on purpose (another expression, role or command) is
//     never replaced. These tables belong to the project's migrations: when their owner is a role the migration role cannot
//     act as, the run stops and says so. A statement that does not fit the column types of a schema (for example a uuid
//     "teamId") leaves that policy as it is, with a warning, and the step goes on.
//  2. The rewrite of 043: every policy whose expression still calls a helper without the sub-select is rewritten, with the
//     rule 043 has (its patterns and replacements are read from the file, so the rule has one source). A policy of a table
//     owned by another role is left as it is with a warning that names the policy, the table and the owner; the others are
//     rewritten in the same run. A policy 043 leaves alone (a quoted string that contains a helper call, or an expression
//     Postgres rejects after the rewrite) is not a change and is not listed.
//
// What each part would change is read with plain queries on pg_policies and the owner of the table, so a dry run
// and a real run decide the same way, whatever lc_messages or client_min_messages say. With nothing to change the step
// reads, prints nothing, and takes no lock that blocks a read or a write of any table.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
const M033 = '033_team_member_roles_and_taxonomy_relations.sql';
const M035 = '035_team_admin_metas_and_billing_policies.sql';
const M043 = '043_rls_helpers_select_wrapper.sql';

/** The advisory lock every run of the step takes first, in each of its transactions. */
export const ADVISORY_KEY = 7330733;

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
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The CREATE POLICY statement `file` has for `policy`, as written there: the migration is the source of what a policy becomes. */
export function policyStatement(file, policy) {
  const found = read(file).match(new RegExp(`CREATE POLICY\\s+${escapeRegExp(quote(policy))}[^;]*;`));
  if (!found) throw new Error(`${file} has no CREATE POLICY ${quote(policy)}`);
  return found[0];
}

/** The ALTER FUNCTION statement 033 has for the cleanup function. */
export function functionStatement() {
  const found = read(M033).match(/ALTER FUNCTION public\.cleanup_entity_taxonomy_relations\(\)[^;]*;/);
  if (!found) throw new Error(`${M033} has no ALTER FUNCTION for ${ETR_FUNCTION}()`);
  return found[0];
}

/** The patterns and replacements of 043, read from the file: which policies it rewrites and how. */
export function rewriteRule() {
  const sql = read(M043);
  const literal = name => {
    const found = sql.match(new RegExp(`${name} constant text := '((?:[^']|'')*)';`));
    if (!found) throw new Error(`${M043} has no ${name}`);
    return found[1].replace(/''/g, "'");
  };
  const replacements = sql.match(/regexp_replace\(regexp_replace\(p\.qual, any_call, '((?:[^']|'')*)', 'g'\),\s*helper_call, '((?:[^']|'')*)', 'g'\)/);
  if (!replacements) throw new Error(`${M043} no longer has the rewrite of the policy expressions`);
  return {
    helperCall: literal('helper_call'), anyCall: literal('any_call'), quoted: literal('quoted'), helperName: literal('helper_name'),
    anyReplacement: replacements[1].replace(/''/g, "'"), helperReplacement: replacements[2].replace(/''/g, "'"),
  };
}

const STEP = 'The policy step of db:migrate';
const timedOut = error => error.code === '57014' || error.message === 'Query read timeout';

/** An error of the step, naming where it happened and what to do; `limit` is the migration time limit, if any. */
function stepError(what, error, limit) {
  const reason = timedOut(error)
    ? `did not finish${limit ? ` within ${limit.seconds} s (MIGRATION_TIMEOUT_SECONDS)` : ''}, possibly waiting for another session that holds a lock on the table`
    : error.code === '40P01' ? 'was stopped by a deadlock with another session'
      : error.code === '55P03' ? 'could not get a lock on the table'
        : error.message;
  const again = timedOut(error) || error.code === '40P01' || error.code === '55P03' ? ' when the table is free' : ' once this is fixed';
  return Object.assign(new Error(`${STEP} ${what}: ${reason}. Its transaction was rolled back; run pnpm db:migrate again${again}.`, { cause: error }), { stepFailure: true });
}

const CHANGES_NOTHING = 'It changed nothing.';
// an operator, type or coercion error: the statement does not fit the column types of this schema
const typeError = error => ['42883', '42804', '42846'].includes(error.code);
// the rewritten expression is not valid SQL for Postgres (syntax error, undefined object, ...): 043 leaves such a policy alone
// (a missing privilege, 42501, is not that: 043 wraps such a policy; neither is a prepared statement of the session that
// already has the name of the check, 42P05, which says nothing about the expression)
const rejected = error => /^(42|22)/.test(error.code ?? '') && !['42501', '42P05'].includes(error.code);
const CHECK_NAME = 'nextspark_policy_check';

const rollback = async client => { await client.query('ROLLBACK').catch(() => {}); };

/** The earlier policies and the function the database still has, with the owner of each. Run inside a transaction with search_path set. */
async function findEarlier(client) {
  const { rows } = await client.query(
    `SELECT p.tablename, p.policyname, p.permissive, p.roles::text AS roles, p.cmd, p.qual, p.with_check,
       pg_has_role(current_user, c.relowner, 'USAGE') AS owned, pg_get_userbyid(c.relowner) AS owner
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
       pg_has_role(current_user, p.proowner, 'USAGE') AS owned, pg_get_userbyid(p.proowner) AS owner
     FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
     WHERE p.oid = to_regprocedure('public.${ETR_FUNCTION}()')`
  )).rows[0];
  const isEarlier = fn && !fn.prosecdef && fn.proconfig === null && fn.lanname === 'plpgsql' && fn.trigger && flat(fn.prosrc) === ETR_FUNCTION_BODY;
  return { policies, fn: isEarlier ? { ...fn, policy: `${ETR_FUNCTION}()`, table: 'the cleanup function' } : null };
}

/**
 * The policies 043 still has to rewrite: those that call a helper without the sub-select, are not left alone for a quoted
 * string, and whose rewritten expression Postgres accepts. Each has the owner of its table and the new expressions.
 */
async function findBare(client, rule, limit) {
  const { rows } = await client.query(
    `SELECT p.tablename, p.policyname, p.qual, p.with_check,
       pg_has_role(current_user, c.relowner, 'USAGE') AS owned, pg_get_userbyid(c.relowner) AS owner,
       CASE WHEN p.qual IS NULL THEN NULL ELSE regexp_replace(regexp_replace(p.qual, $2, $5, 'g'), $1, $6, 'g') END AS new_using,
       CASE WHEN p.with_check IS NULL THEN NULL ELSE regexp_replace(regexp_replace(p.with_check, $2, $5, 'g'), $1, $6, 'g') END AS new_check
     FROM pg_policies p JOIN pg_class c ON c.relname = p.tablename AND c.relnamespace = 'public'::regnamespace
     WHERE p.schemaname = 'public'
       AND (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) ~ $1
       AND NOT EXISTS (
         SELECT 1 FROM regexp_matches(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''), $3, 'g') AS m
         WHERE left(m[1], 1) = '''' AND m[1] ~ $4)
     ORDER BY p.tablename, p.policyname`,
    [rule.helperCall, rule.anyCall, rule.quoted, rule.helperName, rule.anyReplacement, rule.helperReplacement]
  );
  const found = [];
  for (const row of rows) {
    // does Postgres accept the rewritten expressions? (what ALTER POLICY would check, without altering anything)
    let accepted = true;
    // a table of another role is only warned about: the role may not even read it
    for (const expression of row.owned ? [row.new_using, row.new_check] : []) {
      if (expression === null) continue;
      await client.query('SAVEPOINT bare_check');
      let prepared = false;
      try {
        // parsed and analysed, not planned and not run: nothing of the project is executed (a function of its own, a setting)
        await client.query(`PREPARE ${CHECK_NAME} AS SELECT 1 FROM public.${quote(row.tablename)} WHERE (${expression})`);
        prepared = true;
        await client.query(`DEALLOCATE ${CHECK_NAME}`);
        prepared = false;
        await client.query('RELEASE SAVEPOINT bare_check');
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT bare_check');
        // a prepared statement outlives a rollback: whatever the failure, it is gone before the step goes on
        if (prepared) await client.query(`DEALLOCATE ${CHECK_NAME}`).catch(() => {});
        await client.query('RELEASE SAVEPOINT bare_check');
        if (!rejected(error)) throw stepError(`could not check the rewrite of ${quote(row.policyname)} on ${row.tablename}`, error, limit);
        accepted = false;
      }
    }
    if (accepted) found.push(row);
  }
  return found;
}

/**
 * The settings of a transaction of the step: the search_path the policy text is read under, and the migration time limit as
 * the server's own, so that a step that gives up waiting for a lock never leaves its session holding it (a migration of the
 * same run may have switched the session's statement_timeout off).
 */
async function localSettings(client, limit) {
  await client.query('SET LOCAL search_path = public, pg_catalog');
  if (limit) await client.query(`SET LOCAL statement_timeout = ${Math.floor(limit.statementMs)}`);
}

/** Runs `work(client)` in a read-only transaction with the search_path the policy text is read under. */
async function reading(client, what, limit, work) {
  try {
    await client.query('BEGIN READ ONLY');
    await localSettings(client, limit);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await rollback(client);
    throw error?.stepFailure ? error : stepError(`could not read ${what}`, error, limit);
  }
}

/** A write transaction: the advisory lock first, then `work` finds what to change and changes it. */
async function writing(client, limit, work) {
  await client.query('BEGIN');
  try {
    await localSettings(client, limit);
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_KEY]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await rollback(client);
    throw error?.stepFailure ? error : stepError('failed', error, limit);
  }
}

const ownerRefusal = (items, dryRun = false) => {
  const item = items.find(i => !i.owned);
  return item
    ? `${STEP} stops: ${quote(item.policy)} on ${item.table} belongs to the role ${item.owner}, and the role that runs db:migrate (MIGRATE_DATABASE_URL, else DATABASE_URL) cannot act as it. Run db:migrate as the role that owns the table.${dryRun ? '' : ` ${CHANGES_NOTHING}`}`
    : null;
};

const foreignWarning = item =>
  `${quote(item.policyname)} on ${item.tablename} belongs to the role ${item.owner}: its helper calls are not wrapped in (SELECT ...). Run db:migrate as that role to wrap them.`;

/**
 * Runs the step on the migration connection (read-only in a dry run). Returns `{ lines, warnings }`: one line per
 * policy (or function) changed, or that a dry run says it would change, and one warning per policy it could not fix.
 * Throws an error that names the step and the policy when the run has to stop.
 */
export async function reconcileEntityPolicies(client, { dryRun = false, limit = null } = {}) {
  const rule = rewriteRule();
  const lines = [];
  const warnings = [];
  const said = dryRun ? { replace: 'would try to replace', fn: 'would make', wrap: 'would wrap', stop: 'a real run would stop: ' } : { replace: 'replaced', fn: 'made', wrap: 'wrapped', stop: '' };
  const earlierLine = item => `${quote(item.policy)} on ${item.table}: ${said.replace} the earlier template's policy (USING (true)) with the one of ${item.migration.split('_')[0]}`;
  const fnLine = `${ETR_FUNCTION}(): ${said.fn} SECURITY DEFINER with a fixed search_path (033)`;
  const wrapLine = item => `${quote(item.policyname)} on ${item.tablename}: ${said.wrap} its helper calls in (SELECT ...) (043)`;

  // part 1: the policies of 033 and 035
  const first = await reading(client, 'the policies of the entity tables', limit, findEarlier);
  const work1 = [...first.policies, ...(first.fn ? [first.fn] : [])];
  if (dryRun) {
    const refusal = ownerRefusal(work1, true);
    if (refusal) lines.push(`${said.stop}${refusal.replace(`${STEP} stops: `, '')}`);
    else { for (const item of first.policies) lines.push(earlierLine(item)); if (first.fn) lines.push(fnLine); }
  } else if (work1.length > 0) {
    await writing(client, limit, async tx => {
      // what to change is decided here, after the lock
      const now = await findEarlier(tx);
      const items = [...now.policies, ...(now.fn ? [now.fn] : [])];
      const refusal = ownerRefusal(items);
      if (refusal) throw Object.assign(new Error(refusal), { stepFailure: true });
      for (const item of now.policies) {
        await tx.query('SAVEPOINT earlier_policy');
        try {
          await tx.query(`DROP POLICY IF EXISTS ${quote(item.policy)} ON public.${quote(item.table)};\n${policyStatement(item.migration, item.policy)}`);
          await tx.query('RELEASE SAVEPOINT earlier_policy');
          lines.push(earlierLine(item));
        } catch (error) {
          await tx.query('ROLLBACK TO SAVEPOINT earlier_policy');
          await tx.query('RELEASE SAVEPOINT earlier_policy');
          if (!typeError(error)) throw stepError(`could not replace ${quote(item.policy)} on ${item.table}`, error, limit);
          warnings.push(`${quote(item.policy)} on ${item.table} is still the earlier template's policy: the statement of ${item.migration.split('_')[0]} cannot be applied to this schema (${error.message}). Write a policy of your own for it that limits the rows to the caller's teams, as that statement does (see https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/10-backend/03-rls-policies.md#a-new-database-and-an-upgraded-one).`);
        }
      }
      if (now.fn) {
        try { await tx.query(functionStatement()); lines.push(fnLine); } catch (error) { throw stepError(`could not change ${ETR_FUNCTION}()`, error, limit); }
      }
    });
  }

  // part 2: the rewrite of 043, on what part 1 left
  const second = await reading(client, 'the helper calls of the policies', limit, tx => findBare(tx, rule, limit));
  const owned = second.filter(row => row.owned);
  for (const row of second.filter(r => !r.owned)) warnings.push(dryRun ? `a real run would warn: ${foreignWarning(row)}` : foreignWarning(row));
  if (dryRun) {
    for (const row of owned) lines.push(wrapLine({ policyname: row.policyname, tablename: row.tablename }));
  } else if (owned.length > 0) {
    await writing(client, limit, async tx => {
      for (const row of await findBare(tx, rule, limit)) {
        if (!row.owned) continue;
        try {
          await tx.query(
            `ALTER POLICY ${quote(row.policyname)} ON public.${quote(row.tablename)}` +
              `${row.new_using === null ? '' : ` USING (${row.new_using})`}${row.new_check === null ? '' : ` WITH CHECK (${row.new_check})`}`
          );
        } catch (error) {
          throw stepError(`could not wrap the helper calls of ${quote(row.policyname)} on ${row.tablename}`, error, limit);
        }
        lines.push(wrapLine(row));
      }
    });
  }
  return { lines, warnings };
}
