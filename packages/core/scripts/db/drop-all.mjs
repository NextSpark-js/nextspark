#!/usr/bin/env node

/**
 * `pnpm db:drop` and `pnpm db:reset` of the monorepo: empties the `public` schema of the development database. It
 * drops every table, view, sequence, function and enum or domain type of the schema, in one transaction, and leaves
 * what belongs to an extension. With `--reseed` it then runs the migrations with the sample data.
 *
 *   node packages/core/scripts/db/drop-all.mjs [--yes] [--reseed] [--expect-host <host>] [--expect-database <name>]
 *        [--no-env-file]
 *
 * It reads the connection as db:migrate does: MIGRATE_DATABASE_URL, else DATABASE_URL, from the environment first and
 * then from the .env.local and .env of the directory it runs in (not with --no-env-file).
 *
 * Destructive, so it refuses, before it connects, unless all of this holds:
 * - NODE_ENV is not production, in the environment or in those files. No option overrides this.
 * - The database is on this machine (localhost, 127.0.0.1, ::1 or a socket). A database on another host is one other
 *   people may use: it is dropped only when `--expect-host <host>` names that host, as db:migrate's option does.
 * - `--expect-database <name>`, when given, is the database of the URL.
 *
 * Without `--yes` it connects, says what it would drop and changes nothing (exit 1, so nothing chained after it runs).
 * Exit 0 the schema was emptied (and reseeded, with --reseed); 1 refused, not confirmed or failed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scriptClient, setProjectEnv } from './ssl-config.mjs';
import { describeDestination, destinationParts, rememberSecrets, scrub, unexpectedTarget } from './destination.mjs';
import { isProduction, SAMPLE_DATA_FLAG } from './sample-data.mjs';
import { projectEnvFiles } from '../utils/env-files.mjs';

const FLAGS = ['--yes', '--reseed', '--no-env-file'];
const OPTIONS = ['--expect-host', '--expect-database'];

/** Whether a host of a connection URL is this machine: a loopback name or address, a socket directory, or none (pg's default). */
export function isLocalHost(host) {
  const name = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return name === '' || name.startsWith('/') || ['localhost', '127.0.0.1', '::1'].includes(name);
}

/**
 * The arguments of a run: `{ yes, reseed, envFile, expectHost, expectDatabase }`, or `{ error }` for an argument
 * that is not one of them or an option with no value.
 */
export function parseArguments(argv) {
  const parsed = { yes: false, reseed: false, envFile: true, expectHost: null, expectDatabase: null };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split(/=(.*)/s);
    if (FLAGS.includes(argv[i])) {
      if (argv[i] === '--yes') parsed.yes = true;
      if (argv[i] === '--reseed') parsed.reseed = true;
      if (argv[i] === '--no-env-file') parsed.envFile = false;
    } else if (OPTIONS.includes(name)) {
      const value = inline ?? argv[++i] ?? '';
      if (value === '' || value.startsWith('-')) return { error: `${name} needs a value: ${name} <value>.` };
      parsed[name === '--expect-host' ? 'expectHost' : 'expectDatabase'] = value;
    } else {
      return { error: `Unknown argument: ${JSON.stringify(argv[i])}. The arguments are ${[...FLAGS, ...OPTIONS.map(o => `${o} <value>`)].join(', ')}.` };
    }
  }
  return parsed;
}

/**
 * What the environment and the env files (their text, highest precedence first) say: the connection URL, and whether
 * any of them says NODE_ENV is production. An exported variable beats a file, and the first file that sets a value wins.
 */
export function readEnvironment(env, files = []) {
  let databaseUrl = env.DATABASE_URL || null;
  let migrateUrl = env.MIGRATE_DATABASE_URL || null;
  let production = isProduction(env.NODE_ENV);
  let fileNodeEnv;
  for (const text of files) {
    for (const line of String(text).split('\n')) {
      if (!line || line.trimStart().startsWith('#')) continue;
      const [key, ...valueParts] = line.split('=');
      if (valueParts.length === 0) continue;
      const name = key.trim().replace(/^export\s+/, '');
      const value = valueParts.join('=').trim().replace(/^["']|["']$/g, '');
      if (name === 'DATABASE_URL') databaseUrl ||= value;
      if (name === 'MIGRATE_DATABASE_URL') migrateUrl ||= value;
      if (name === 'NODE_ENV') {
        fileNodeEnv ??= value;
        if (isProduction(value)) production = true;
      }
    }
  }
  return { url: migrateUrl || databaseUrl, urls: [databaseUrl, migrateUrl], production, fileNodeEnv };
}

/**
 * Why the run may not drop this database, or null when it may. `expectHost` is what lets a database on another host
 * through, and only when it names that host.
 */
export function refusal({ url, production, expectHost, expectDatabase }, env = process.env) {
  if (production) return 'NODE_ENV is production (in the environment or in the .env of this directory): this command only empties a development database.';
  if (!url) return 'DATABASE_URL is not set, in the environment or in the .env of this directory.';
  const parts = destinationParts(url, env);
  if (!parts) return 'The connection URL cannot be read, so the database it points at cannot be checked.';
  const unexpected = unexpectedTarget(url, { host: expectHost, database: expectDatabase }, env);
  if (unexpected) return unexpected;
  if (!isLocalHost(parts.host) && expectHost === null) {
    return `The connection points at host ${parts.host}, which is not this machine: it may be a database other people use. ` +
      `To empty it all the same, name the host: --expect-host ${parts.host}`;
  }
  return null;
}

// What is in `public` and belongs to no extension, by kind. `identity` is what DROP takes.
const OBJECTS = `
  SELECT 'table' AS kind, format('%I.%I', n.nspname, c.relname) AS identity, c.oid, 'pg_class'::regclass AS catalog
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  UNION ALL
  SELECT CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized view' WHEN 'f' THEN 'foreign table' ELSE 'sequence' END,
         format('%I.%I', n.nspname, c.relname), c.oid, 'pg_class'::regclass
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm', 'f', 'S')
  UNION ALL
  SELECT 'routine', format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)), p.oid, 'pg_proc'::regclass
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
  UNION ALL
  SELECT CASE t.typtype WHEN 'e' THEN 'type' ELSE 'domain' END, format('%I.%I', n.nspname, t.typname), t.oid, 'pg_type'::regclass
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
   WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd')`;

const NOT_OF_AN_EXTENSION = `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = o.catalog AND d.objid = o.oid AND d.deptype = 'e')`;

/** The objects a run drops: `[{ kind, identity }]`, tables first. */
async function listObjects(client) {
  const { rows } = await client.query(`SELECT o.kind, o.identity FROM (${OBJECTS}) o WHERE ${NOT_OF_AN_EXTENSION} ORDER BY o.kind = 'table' DESC, o.kind, o.identity`);
  return rows;
}

/** `3 tables, 1 view`, in the order the kinds first appear; `nothing` for an empty list. */
export function describeObjects(objects) {
  const counts = new Map();
  for (const { kind } of objects) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => `${n} ${kind}${n === 1 ? '' : 's'}`).join(', ') || 'nothing';
}

/** The DROP statement of one object. CASCADE: what depends on it is in the schema too; IF EXISTS: a cascade may have taken it already. */
export function dropStatement({ kind, identity }) {
  return `DROP ${kind.toUpperCase()} IF EXISTS ${identity} CASCADE`;
}

/** `message` is text of this script: it names a host and a database, never a credential. An error of the driver goes through `scrub` first. */
function refuse(message) {
  console.error(`❌ ${message} Nothing was changed.`);
  process.exit(1);
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  if (args.error) refuse(args.error);

  const root = process.cwd();
  const files = args.envFile ? projectEnvFiles().map(file => path.join(root, file)).filter(file => fs.existsSync(file)).map(file => fs.readFileSync(file, 'utf8')) : [];
  const environment = readEnvironment(process.env, files);
  rememberSecrets(...environment.urls);
  const why = refusal({ ...environment, ...args });
  if (why) refuse(why);
  // A URL without sslmode connects as db:migrate does for this project
  setProjectEnv({ NODE_ENV: environment.fileNodeEnv });

  const { url } = environment;
  console.log(`🎯 Database: ${describeDestination(url)}${args.expectHost ? ' (the expected host)' : ''}`);

  const client = scriptClient(url);
  let objects;
  try {
    await client.connect();
    objects = await listObjects(client);
    if (!args.yes) {
      console.log(`   The public schema has ${describeObjects(objects)}.`);
      await client.end();
      refuse('This would drop all of it, with its data. Run it again with --yes to do it.');
    }
    if (objects.length > 0) {
      await client.query('BEGIN');
      for (const object of objects) await client.query(dropStatement(object));
      const left = await listObjects(client);
      if (left.length > 0) throw new Error(`${describeObjects(left)} could not be dropped (${left.slice(0, 5).map(o => o.identity).join(', ')})`);
      await client.query('COMMIT');
    }
    console.log(`✅ Dropped ${describeObjects(objects)} from the public schema.`);
  } catch (error) {
    // Ends the connection, and with it a transaction left open: nothing of it is kept
    await client.end().catch(() => {});
    refuse(`${scrub(error.message)}.`);
  }
  await client.end();

  if (args.reseed) {
    const runner = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run-migrations.mjs');
    const run = spawnSync(process.execPath, [runner, SAMPLE_DATA_FLAG, ...(args.envFile ? [] : ['--no-env-file'])], { stdio: 'inherit', cwd: root, env: process.env });
    if (run.status !== 0) {
      console.error('❌ The schema was emptied and the migrations failed: see the output above, fix it and run db:seed.');
      process.exit(1);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
