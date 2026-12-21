import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import chalk from '../utils/colors.js';
import ora from 'ora';
import { getCoreDir, getProjectRoot } from '../utils/paths.js';
import { projectEnvFiles } from '../utils/env-files.js';

/**
 * Load environment variables from the project's .env.local and .env (projectEnvFiles): the first file that sets a
 * variable wins, as in Next.js
 */
function loadProjectEnv(projectRoot: string, nodeEnv: string | undefined): Record<string, string> {
  const envVars: Record<string, string> = {};
  for (const file of [...projectEnvFiles(nodeEnv)].reverse()) Object.assign(envVars, loadEnvFile(join(projectRoot, file)));
  return envVars;
}

function loadEnvFile(envPath: string): Record<string, string> {
  const envVars: Record<string, string> = {};

  if (existsSync(envPath)) {
    const content = readFileSync(envPath, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const [key, ...valueParts] = trimmed.split('=');
        if (key && valueParts.length > 0) {
          let value = valueParts.join('=');
          // Remove surrounding quotes
          if ((value.startsWith('"') && value.endsWith('"')) ||
              (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }
          envVars[key] = value;
        }
      }
    }
  }

  return envVars;
}

/**
 * The environment the runner starts with: the project .env.local and .env fill
 * what the process environment leaves unset, so an exported variable always wins.
 * `envFile: false` (--no-env-file) ignores the files altogether.
 */
export function resolveDbEnv(
  projectRoot: string,
  processEnv: NodeJS.ProcessEnv,
  options: { envFile?: boolean } = {},
): NodeJS.ProcessEnv {
  const projectEnv = options.envFile === false ? {} : loadProjectEnv(projectRoot, processEnv.NODE_ENV);
  const env = { ...projectEnv, ...processEnv };
  env.DATABASE_URL = processEnv.DATABASE_URL || projectEnv.DATABASE_URL;
  return env;
}

/** What db:migrate and db:seed take (the commander option names). */
export interface DbRunOptions {
  envFile?: boolean;
  legacyTheme?: string;
  strict?: boolean;
  dryRun?: boolean;
  expectDatabase?: string;
  expectHost?: string;
}

/** The arguments the migration runner (scripts/db/run-migrations.mjs) takes for these options. */
export function runnerArguments(options: DbRunOptions & { sampleData?: boolean }): string[] {
  return [
    ...(options.sampleData ? ['--sample-data'] : []),
    ...(options.envFile === false ? ['--no-env-file'] : []),
    ...(options.legacyTheme ? ['--legacy-theme', options.legacyTheme] : []),
    ...(options.strict ? ['--strict'] : []),
    ...(options.dryRun ? ['--dry-run'] : []),
    ...(options.expectDatabase !== undefined ? ['--expect-database', options.expectDatabase] : []),
    ...(options.expectHost !== undefined ? ['--expect-host', options.expectHost] : []),
  ];
}

/**
 * Run database migrations
 */
export async function dbMigrateCommand(options: DbRunOptions & { sampleData?: boolean } = {}): Promise<void> {
  const spinner = ora('Preparing to run migrations...').start();

  try {
    const coreDir = getCoreDir();
    const projectRoot = getProjectRoot();

    // Validate that core package exists
    const migrationsScript = join(coreDir, 'scripts', 'db', 'run-migrations.mjs');
    if (!existsSync(migrationsScript)) {
      spinner.fail('Migrations script not found');
      console.error(chalk.red(`Expected script at: ${migrationsScript}`));
      process.exit(1);
    }

    spinner.succeed('Core package found');

    // An exported variable beats the project .env; --no-env-file skips the file
    const env = resolveDbEnv(projectRoot, process.env, options);
    const DATABASE_URL = env.DATABASE_URL;

    // Validate required environment variables
    if (!DATABASE_URL) {
      spinner.fail('DATABASE_URL not found in environment');
      // Same lines as the runner prints (packages/core/scripts/db/run-migrations.mjs). Names variables only, never a value.
      // One call per line: the output guard escapes a newline inside a value
      for (const line of [
        'db:migrate reads, from the environment first and then from the project .env.local and .env (not with --no-env-file):',
        '- MIGRATE_DATABASE_URL: the connection of the role that owns the tables. Used for the migration when set.',
        '- DATABASE_URL: required. It is the migration connection when MIGRATE_DATABASE_URL is not set, so one variable is enough while the app connects as the owner.',
        'Set both once the app connects as the restricted role nextspark_app: DATABASE_URL for the app, MIGRATE_DATABASE_URL for the owner that migrates.',
        'Put them in the .env of the project, or export them (CI: its secrets).',
      ]) console.error(chalk.red(line));
      process.exit(1);
    }

    spinner.start(options.dryRun ? 'Reading the pending migrations...' : 'Running database migrations...');

    const migrateProcess = spawn('node', [migrationsScript, ...runnerArguments(options)], {
      cwd: projectRoot,
      stdio: 'inherit',
      env: {
        ...env,
        NEXTSPARK_CORE_DIR: coreDir,
      },
    });

    migrateProcess.on('error', (err) => {
      spinner.fail('Migration failed');
      console.error(chalk.red(err.message));
      process.exit(1);
    });

    migrateProcess.on('close', (code) => {
      if (code === 0) {
        if (!options.dryRun) console.log(chalk.green('\n✅ Migrations completed successfully!'));
        process.exit(0);
      } else {
        console.error(chalk.red(`\n❌ ${options.dryRun ? 'The dry run' : 'Migrations'} failed with exit code ${code}`));
        process.exit(code ?? 1);
      }
    });
  } catch (error) {
    spinner.fail('Migration preparation failed');
    if (error instanceof Error) {
      console.error(chalk.red(error.message));
    }
    process.exit(1);
  }
}

/**
 * Run the migrations and apply the sample data (development only).
 * The migration script refuses the sample data when NODE_ENV is production.
 */
export async function dbSeedCommand(options: DbRunOptions = {}): Promise<void> {
  if (options.dryRun) {
    console.log(chalk.cyan('ℹ️  Dry run of db:seed: listing the migrations, sample data included, that a real run would apply. Nothing is written.\n'));
  } else {
    console.log(chalk.cyan('ℹ️  Running the migrations with the sample data (development only; never applied when NODE_ENV is production)...'));
    console.log(chalk.yellow('   Never use a database seeded this way in production: its sample accounts share a documented password.\n'));
  }

  await dbMigrateCommand({ ...options, sampleData: true });
}

/**
 * Return a public demo to its sample state, or print its last reset (`status`).
 * scripts/db/demo-reset.mjs decides whether it may run: this only hands it the project's environment.
 */
export function dbDemoResetCommand(options: { status?: boolean; envFile?: boolean } = {}): void {
  const coreDir = getCoreDir();
  const projectRoot = getProjectRoot();
  const run = spawnSync('node', [join(coreDir, 'scripts', 'db', 'demo-reset.mjs'), ...(options.status ? ['--status'] : [])], {
    cwd: projectRoot,
    stdio: 'inherit',
    env: { ...resolveDbEnv(projectRoot, process.env, options), NEXTSPARK_CORE_DIR: coreDir },
  });
  process.exit(run.status ?? 1);
}

/**
 * Take a permission of MCP browser sign-in away from every connection that holds it (`mcp:revoke-scope`).
 * scripts/db/revoke-oauth-scope.mjs decides whether it may run and does the work: this only hands it the project's
 * environment. Without `yes` it reports and changes nothing.
 */
export function mcpRevokeScopeCommand(scope: string, options: { yes?: boolean; envFile?: boolean } = {}): void {
  const coreDir = getCoreDir();
  const projectRoot = getProjectRoot();
  const projectEnv = resolveDbEnv(projectRoot, process.env, options);
  // The consents are service-only: the script picks the role that sees them, from the same files
  const fileEnv = options.envFile === false ? {} : loadProjectEnv(projectRoot, process.env.NODE_ENV);
  for (const name of ['MIGRATE_DATABASE_URL', 'DATABASE_SERVICE_URL']) {
    projectEnv[name] = process.env[name] || fileEnv[name];
  }
  const run = spawnSync('node', [join(coreDir, 'scripts', 'db', 'revoke-oauth-scope.mjs'), scope, ...(options.yes ? ['--yes'] : [])], {
    cwd: projectRoot,
    stdio: 'inherit',
    env: { ...projectEnv, NEXTSPARK_CORE_DIR: coreDir },
  });
  process.exit(run.status ?? 1);
}

/**
 * Print the current email code of an address (`nextspark auth:otp <email>`), for testing the code flows without a
 * mailbox. scripts/db/read-otp.mjs reads it and decrypts it with the project's secret; this only hands it the
 * project's environment. It prints the code and nothing else.
 */
export function authOtpCommand(email: string, options: { envFile?: boolean } = {}): void {
  const coreDir = getCoreDir();
  const projectRoot = getProjectRoot();
  const run = spawnSync('node', [join(coreDir, 'scripts', 'db', 'read-otp.mjs'), email], {
    cwd: projectRoot,
    stdio: 'inherit',
    env: resolveDbEnv(projectRoot, process.env, options),
  });
  process.exit(run.status ?? 1);
}
