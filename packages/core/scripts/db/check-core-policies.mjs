/**
 * Whether a table of core lacks a policy that core's migrations create. `nextspark doctor` runs this file.
 *
 * The expected policies are not a list written by hand: `corePolicies` reads them from the migration files of the installed
 * core, in order, as each leaves them (a later CREATE POLICY after a DROP POLICY replaces an earlier one, and a dropped table
 * takes its policies with it), so a migration that arrives with a new release changes the expectation by itself.
 *
 * It says nothing where it could be wrong:
 *  - unless every core migration is recorded in `_migrations` (a database half migrated lacks policies of migrations still to run);
 *  - for a table that is not there (a project may drop the tables of a feature it does not use) or is not in the schema of `users`;
 *  - for a policy the project replaced with one of its own: another policy on the table, not one of core's, for the same command
 *    (or FOR ALL) takes the place of the one that is missing. A policy that kept its name and changed its expression is there.
 * Tables and policies of the project (its entities) are not in core's migrations, so they are never looked at.
 *
 *   node check-core-policies.mjs   (MIGRATE_DATABASE_URL, else DATABASE_URL, in the environment)
 *   first line: the report; when policies are missing, the second line is the JSON list `[{ table, policy, command, file }]`.
 *   exit 0: nothing to say; 1: policies are missing; 2: no URL, or the database or its ledger could not be read.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scriptClient } from './ssl-config.mjs'

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations')

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`
const TABLE = String.raw`(?:${IDENT}\.)?(${IDENT})`
const STATEMENT = new RegExp(
  [
    String.raw`DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${TABLE}`,
    String.raw`DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?(${IDENT})\s+ON\s+${TABLE}`,
    String.raw`CREATE\s+POLICY\s+(${IDENT})\s+ON\s+${TABLE}(?:\s+AS\s+(?:PERMISSIVE|RESTRICTIVE))?(?:\s+FOR\s+(ALL|SELECT|INSERT|UPDATE|DELETE))?`,
  ].map(source => `(?:${source})`).join('|'),
  'gi'
)

const unquote = name => (name.startsWith('"') ? name.slice(1, -1).replace(/""/g, '"') : name.toLowerCase())
const withoutComments = sql => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')

// The one loop that is read: a DO block that is only a FOREACH over an array of string literals, whose body is only
// EXECUTE format('...', args), each argument the loop variable or the variable || 'literal'. The whole block has to match.
const LITERAL = String.raw`'(?:[^']|'')*'`
const ARGUMENT = String.raw`\s*,\s*(${IDENT})(?:\s*\|\|\s*(${LITERAL}))?`
const EXECUTE = String.raw`\s*EXECUTE\s+format\s*\(\s*(${LITERAL})((?:${ARGUMENT})*)\s*\)\s*;`
const STATIC_LOOP = new RegExp(
  [
    String.raw`\bDO\s+(\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$)\s*DECLARE\s+(${IDENT})\s+TEXT\s*;\s*BEGIN\s+`,
    String.raw`FOREACH\s+\2\s+IN\s+ARRAY\s+ARRAY\s*\[\s*(${LITERAL}(?:\s*,\s*${LITERAL})*)\s*\]\s*LOOP\b`,
    String.raw`((?:${EXECUTE})+)\s*END\s+LOOP\s*;\s*END\s*;?\s*\1`,
  ].join(''),
  'gi'
)

const unquoteLiteral = literal => literal.slice(1, -1).replace(/''/g, "'")
const quoteIdent = name => `"${name.replace(/"/g, '""')}"`

/** `sql` with each static loop replaced, in its place, by the statements it runs. A loop of any other form stays as it is. */
function withLoopsExpanded(sql) {
  return sql.replace(STATIC_LOOP, (block, _tag, variable, list, body) => {
    const statements = [...body.matchAll(new RegExp(EXECUTE, 'gi'))].map(([, template, args]) => ({
      template: unquoteLiteral(template),
      args: [...args.matchAll(new RegExp(ARGUMENT, 'gi'))].map(([, name, suffix]) => ({ name, suffix: suffix ? unquoteLiteral(suffix) : '' })),
    }))
    // of format() only %I and %% are read, with one argument for each %I
    const readable = statements.every(({ template, args }) => {
      const specifiers = template.match(/%[\s\S]?/g) ?? []
      return (
        specifiers.every(item => item === '%I' || item === '%%') &&
        specifiers.filter(item => item === '%I').length === args.length &&
        args.every(({ name }) => unquote(name) === unquote(variable))
      )
    })
    if (!readable) return block
    const values = [...list.matchAll(new RegExp(LITERAL, 'g'))].map(([literal]) => unquoteLiteral(literal))
    return values
      .flatMap(value =>
        statements.map(({ template, args }) => {
          let next = 0
          return `${template.replace(/%[I%]/g, item => (item === '%%' ? '%' : quoteIdent(value + args[next++].suffix)))};`
        })
      )
      .join('\n')
  })
}

/** Migration files of core in the order the runner applies them (sample data is not a policy). */
export function coreMigrationFiles(dir = MIGRATIONS) {
  return fs.readdirSync(dir).filter(file => /^\d+_.*\.sql$/.test(file) && !/^09\d_/.test(file)).sort()
}

/**
 * The policies core's migrations leave: `[{ table, policy, command, file }]` (`file`: the migration that last creates it; `command` as pg_policies spells it: ALL, SELECT, ...).
 * @param {{ file: string, sql: string }[]} files in the order they run
 */
export function corePolicies(files) {
  const policies = new Map()
  for (const { file, sql } of files) {
    for (const match of withLoopsExpanded(withoutComments(sql)).matchAll(STATEMENT)) {
      const [, dropTable, dropPolicy, dropOn, createPolicy, createOn, command] = match
      if (dropTable) {
        for (const [key, value] of policies) if (value.table === unquote(dropTable)) policies.delete(key)
      } else if (dropPolicy) {
        policies.delete(`${unquote(dropOn)}\0${unquote(dropPolicy)}`)
      } else {
        const table = unquote(createOn)
        const policy = unquote(createPolicy)
        policies.set(`${table}\0${policy}`, { table, policy, command: (command ?? 'ALL').toUpperCase(), file })
      }
    }
  }
  return [...policies.values()]
}

/**
 * The expected policies a database lacks.
 * @param {{ table: string, policy: string, command: string, file?: string }[]} expected `corePolicies`
 * @param {{ table: string, policy: string, command: string }[]} present rows of pg_policies in the schema of `users`, for the tables that exist
 * @param {Set<string>} tables the tables of that schema
 */
export function missingPolicies(expected, present, tables) {
  const named = new Set(expected.map(item => `${item.table}\0${item.policy}`))
  const there = new Set(present.map(item => `${item.table}\0${item.policy}`))
  return expected.filter(item => {
    if (!tables.has(item.table) || there.has(`${item.table}\0${item.policy}`)) return false
    // the project's own policies on the table for the same command stand in for it; for an ALL of core, they have to cover the four commands
    const own = present.filter(other => other.table === item.table && !named.has(`${other.table}\0${other.policy}`))
    const covers = command => own.some(other => other.command === command || other.command === 'ALL')
    return !(item.command === 'ALL' ? ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].every(covers) : covers(item.command))
  })
}

export const POLICIES_SQL = `
  SELECT c.relname AS "table", p.polname AS policy,
         CASE p.polcmd WHEN '*' THEN 'ALL' WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' END AS command
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
  WHERE c.relnamespace = (SELECT relnamespace FROM pg_class WHERE oid = to_regclass('users'))`

export const TABLES_SQL = `
  SELECT relname AS "table" FROM pg_class
  WHERE relkind IN ('r', 'p') AND relnamespace = (SELECT relnamespace FROM pg_class WHERE oid = to_regclass('users'))`

async function main() {
  const url = process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL
  if (!url) {
    console.log('DATABASE_URL is not set')
    return 2
  }
  let client
  try {
    client = scriptClient(url, { connectionTimeoutMillis: 10000 })
    await client.connect()
    if ((await client.query(`SELECT to_regclass('users') IS NOT NULL AS users, to_regclass('_migrations') IS NOT NULL AS ledger`)).rows[0].ledger !== true) {
      console.log('Not checked: the database has no _migrations ledger')
      return 0
    }
    const files = coreMigrationFiles()
    const applied = new Set((await client.query('SELECT filename FROM _migrations')).rows.map(row => row.filename))
    const pending = files.filter(file => !applied.has(file))
    if (pending.length) {
      console.log(`Not checked: ${pending.length} core migration(s) are not applied yet (run \`pnpm db:migrate\`)`)
      return 0
    }
    const expected = corePolicies(files.map(file => ({ file, sql: fs.readFileSync(path.join(MIGRATIONS, file), 'utf8') })))
    const present = (await client.query(POLICIES_SQL)).rows
    const tables = new Set((await client.query(TABLES_SQL)).rows.map(row => row.table))
    const missing = missingPolicies(expected, present, tables)
    if (!missing.length) {
      console.log('Every policy of core is there')
      return 0
    }
    console.log(`Policies of core are missing: ${missing.map(item => `"${item.policy}" on ${item.table}`).join(', ')}`)
    console.log(JSON.stringify(missing.map(({ table, policy, command, file }) => ({ table, policy, command, file }))))
    return 1
  } catch (error) {
    // never the URL: it holds the password
    console.log(`Could not read the policies: ${error.message}`)
    return 2
  } finally {
    await client?.end().catch(() => {})
  }
}

// run directly, also through a symlink (a project's node_modules/@nextsparkjs/core under pnpm)
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main()
}
