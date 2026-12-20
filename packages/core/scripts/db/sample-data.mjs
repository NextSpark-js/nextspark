// Which migrations are sample data, and whether a db:migrate run applies them.
//
// Sample data is applied only when the run asks for it -- `--sample-data`
// (what `nextspark db:seed` passes to the runner; `nextspark db:migrate` has no
// such option) or NEXTSPARK_SEED_SAMPLE_DATA=1, in the
// environment or the project .env -- and never when NODE_ENV is production in
// either (a demo reset is the one exception, see sampleDataPolicy): its accounts
// have a documented development password. A sample-data
// file that is not applied is not recorded either, so a later run that asks
// for it still applies it.

import fs from 'fs';
import path from 'path';

export const SAMPLE_DATA_FLAG = '--sample-data';
export const SAMPLE_DATA_VARIABLE = 'NEXTSPARK_SEED_SAMPLE_DATA';
/** Passed only by demo-reset.mjs, once it has checked the environment and the database; counts only in demo mode. */
export const DEMO_RESET_FLAG = '--demo-reset';
/** A line that marks a migration as sample data when its name does not say so. */
export const SAMPLE_DATA_MARKER = '-- nextspark:sample-data';

// A value as a .env or a shell may write it: any case, quotes, a trailing comment.
export const isProduction = value => /^\s*["']?production\b/i.test(String(value ?? ''));
const isOn = value => /^\s*["']?(1|true)\b/i.test(String(value ?? ''));

// Copies made before the name rule and the marker existed (the default theme's
// 090_demo_users_teams.sql and 091_greek_teams_billing.sql, up to 0.1.0-beta.191)
// are recognised by what they insert: a credential with a sample password. The
// salts are those of migrations/029_*.sql, which has them but inserts nothing.
const SAMPLE_PASSWORD_SALTS = ['22de14d5472248ed0bece911df908b2a:', '3db9e98e2b4d3caca97fdf2783791cbc:'];
const insertsSamplePassword = sql => /insert\s+into\s+(?:"?public"?\s*\.\s*)?"?account\b/i.test(sql) && SAMPLE_PASSWORD_SALTS.some(salt => sql.includes(salt));

export function isSampleDataMigration(filename, sql = '') {
  const name = filename.toLowerCase();
  return name.includes('sample_data') || name.includes('sample-data') || sql.split('\n').some(line => line.trim() === SAMPLE_DATA_MARKER) || insertsSamplePassword(sql);
}

/**
 * `env` is the process environment, `fileEnv` what the project .env sets.
 * Returns whether sample data is applied and the line the runner prints about it.
 */
export function sampleDataPolicy({ argv = [], env = {}, fileEnv = {} }) {
  // The one exception to production: a demo runs as a production build and its whole data is the sample data
  if (argv.includes(DEMO_RESET_FLAG) && env.NEXTSPARK_DEMO_MODE === 'true') {
    return { apply: true, notice: 'Sample data is applied (demo reset).' };
  }
  const requested = argv.includes(SAMPLE_DATA_FLAG) || [env[SAMPLE_DATA_VARIABLE], fileEnv[SAMPLE_DATA_VARIABLE]].some(isOn);
  if ([env.NODE_ENV, fileEnv.NODE_ENV].some(isProduction)) {
    return { apply: false, notice: `Sample data is not applied: NODE_ENV is production${requested ? ', which the sample-data switch does not override' : ''}.` };
  }
  if (requested) {
    return { apply: true, notice: 'Sample data is applied (development). Its accounts share a documented password: use this only on a local database, and never use a database seeded this way in production (its sample accounts are kept, and later migrations do not disable them).' };
  }
  return { apply: false, notice: `Sample data is not applied. For a local development database, run \`pnpm db:seed\` (or set ${SAMPLE_DATA_VARIABLE}=1).` };
}

/**
 * The language the sample users take: the project's `i18n.defaultLocale` (config/app.config.ts), 'en' when the
 * file or the value is missing. The runner hands it to the sample-data migrations as `nextspark.default_locale`.
 */
export function sampleDataLocale(projectRoot) {
  try {
    const content = fs.readFileSync(path.join(projectRoot, 'config', 'app.config.ts'), 'utf8');
    return content.match(/defaultLocale\s*:\s*['"]([a-zA-Z]{2,3}(?:-[a-zA-Z0-9]+)*)['"]/)?.[1] ?? 'en';
  } catch {
    return 'en';
  }
}
