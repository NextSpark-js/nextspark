#!/usr/bin/env node

import { config } from 'dotenv';
import { Command, Option } from 'commander';
import chalk from './utils/colors.js';
import { readFileSync } from 'fs';
import { devCommand } from './commands/dev.js';
import { breaksALine, guardOutput, shownLine, shownPath } from './utils/shown-path.js';
import { projectEnvFiles } from './utils/env-files.js';

// Guard CLI output before dotenv or a command can print anything
guardOutput();

// Keep dotenv's banner off stdout: `skills list --json` is a machine-readable
// contract and must not be prefixed by unrelated startup output.
// Migration reporting deliberately reads only .env.example (or an already-set
// environment variable), never a project's private .env files.
// `--no-env-file` (db:migrate, db:seed) means only the exported environment: the files must not reach process.env.
// .env.local before .env, as Next.js reads them (the first file that sets a variable wins; an exported one beats both).
if (process.argv[2] !== 'migrate' && !process.argv.includes('--no-env-file')) config({ path: projectEnvFiles(), quiet: true });
import { buildCommand } from './commands/build.js';
import { generateCommand } from './commands/generate.js';
import { prepareCommand } from './commands/prepare.js';
import { checkMobileCommand } from './commands/check-mobile.js';
import { registryBuildCommand, registryWatchCommand } from './commands/registry.js';
import { initCommand } from './commands/init.js';
import { PROJECT_TEMPLATE_OPTIONS } from './wizard/generators/theme-plugins-installer.js';
import { AVAILABLE_LOCALES } from './wizard/types.js';
import { TEAM_MODES, BILLING_MODELS, PROJECT_TYPES } from './wizard/defaults.js';
import { addPluginCommand } from './commands/add-plugin.js';
import { addThemeCommand } from './commands/add-theme.js';
import { addMobileCommand } from './commands/add-mobile.js';
import { doctorCommand } from './commands/doctor.js';
import { dbMigrateCommand, dbSeedCommand, dbDemoResetCommand, mcpRevokeScopeCommand, authOtpCommand, type DbRunOptions } from './commands/db.js';
import { setupAICommand } from './commands/setup-ai.js';
import { syncAICommand } from './commands/sync-ai.js';
import { skillsGetCommand, skillsListCommand } from './commands/skills.js';
import { migrateCommand } from './commands/migrate.js';
import { workerStartCommand } from './commands/worker.js';

// Read version from package.json dynamically
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'));

// Core records the CLI version that prepared a generated host (.nextspark/generation.json)
process.env.NEXTSPARK_CLI_VERSION ??= pkg.version;

const program = new Command();

program
  .name('nextspark')
  .description('NextSpark CLI - Professional SaaS Boilerplate')
  .version(pkg.version)
  // Root options only before the subcommand: otherwise `add:plugin <package> --version <x>` prints the CLI version and exits 0 (#474)
  .enablePositionalOptions();

// Dev command (Turbopack; regenerates src/app and the registries as sources change)
program
  .command('dev')
  .description('Start development server with Turbopack (fast)')
  .argument('[nextArgs...]', 'Extra arguments forwarded to `next dev`')
  .option('-p, --port <port>', 'Port to run the dev server on', process.env.PORT || '3000')
  .option('--no-turbopack', 'Disable Turbopack (use Webpack)')
  .option('--webpack', 'Use Webpack instead of Turbopack (same as --no-turbopack)')
  .option('--registry', 'No effect: dev always regenerates src/app and the registries on changes (kept for old scripts)')
  .allowUnknownOption()
  .action((nextArgs, opts) =>
    devCommand({ ...opts, turbopack: opts.webpack ? false : opts.turbopack, nextArgs })
  );

// Dev with Webpack (same as `dev --webpack`; kept as a name for old scripts)
program
  .command('dev:registry')
  .description('Start the dev server with Webpack (same as dev --webpack)')
  .argument('[nextArgs...]', 'Extra arguments forwarded to `next dev`')
  .option('-p, --port <port>', 'Port to run the dev server on', process.env.PORT || '3000')
  .option('--turbopack', 'Enable Turbopack')
  .allowUnknownOption()
  .action((nextArgs, opts) =>
    devCommand({ ...opts, registry: true, turbopack: opts.turbopack ?? false, nextArgs })
  );

// Build command
program
  .command('build')
  .description('Build for production')
  .argument('[nextArgs...]', 'Extra arguments forwarded to `next build`')
  .option('--no-registry', 'Skip registry generation before build')
  .option('--webpack', 'Build with Webpack (Next 16 requires it when next.config defines webpack())')
  .option('--turbopack', 'Build with Turbopack')
  .allowUnknownOption()
  .action((nextArgs, opts) => buildCommand({ ...opts, nextArgs }));

// Prepare command
program
  .command('prepare')
  .description('Generate src/app and the current registry output before development or a build')
  .option('-w, --watch', 'Watch for changes and prepare again')
  .option('--production', 'Run the registry compiler with NODE_ENV=production, then check a login method can authenticate')
  .option('--check', 'Write nothing; exit 1 when src/app or the registries differ from what prepare would generate')
  .option('--dev', 'With --check: compare with the development host nextspark dev writes')
  .option('--contracts-only', 'Generate (or with --check, compare) only the portable API contracts the mobile app imports')
  .action(prepareCommand);

// Mobile boundary check
program
  .command('check:mobile')
  .description('Check the mobile app of a web+mobile workspace imports portable code only, never the web project\'s server code')
  .option('--mobile <dir>', 'The mobile app directory from the workspace root (found from the workspace by default)')
  .action(checkMobileCommand);

// Generate command
program
  .command('generate')
  .description('Same as prepare: generate src/app and the registries')
  .option('-w, --watch', 'Watch for changes')
  .action(generateCommand);

// Registry commands
const registry = program
  .command('registry')
  .description('Registry commands (kept as names for prepare)');

registry
  .command('build')
  .description('Same as prepare')
  .action(registryBuildCommand);

registry
  .command('watch')
  .description('Same as prepare --watch')
  .action(registryWatchCommand);

// Shorthand aliases for registry commands
program
  .command('registry:build')
  .description('Same as prepare (alias)')
  .action(registryBuildCommand);

program
  .command('registry:watch')
  .description('Same as prepare --watch (alias)')
  .action(registryWatchCommand);

// Init command
const LOCALES_HELP = `Languages of the project, comma-separated (${Object.keys(AVAILABLE_LOCALES).join(', ')}); asked in the prompts when absent (default with --yes: en)`;
program
  .command('init')
  .description('Initialize NextSpark project')
  .option('-f, --force', 'Overwrite existing configuration')
  .option('--wizard', 'Run the project wizard in an existing project')
  .option('--teams <mode>', `Team mode (${TEAM_MODES.join(', ')}); asked in the prompts when absent; the default is the template's own: blog single-user, crm single-tenant, else multi-tenant`)
  .option('--billing <model>', `Billing model (${BILLING_MODELS.join(', ')}); anything but free turns the billing routes on and is experimental; asked in the prompts when absent (default with --yes: free)`)
  .addOption(new Option('--preset <name>').hideHelp())
  .option('--theme <name>', `Project template (${PROJECT_TEMPLATE_OPTIONS.join(', ')}; default: starter); blog, crm and productivity are experimental and not offered in the prompts`)
  .option('--plugins <list>', 'Experimental: install first-party plugins (ai, langchain, social-media-publisher; comma-separated); not offered in the prompts')
  .option('-y, --yes', 'Take the default of every question without a flag, and skip the confirmation: nothing is asked')
  .option('--registries-only', 'Only create registries (no wizard)')
  .option('--name <name>', 'Project name (non-interactive mode)')
  .option('--slug <slug>', 'Project slug (non-interactive mode)')
  .option('--description <desc>', 'Project description (non-interactive mode)')
  .option('--type <type>', `Project type (${PROJECT_TYPES.join(', ')}; default: web)`)
  .option('--locales <list>', LOCALES_HELP)
  .option('--default-locale <locale>', 'Default language, one of --locales (default: en when selected, else the first)')
  .action(initCommand);

// Add plugin command
program
  .command('add:plugin <package>')
  .description('Add a plugin to your project (experimental)')
  .option('-v, --version <version>', 'Specific version to install')
  .option('-f, --force', 'Overwrite if already exists')
  .option('--skip-postinstall', 'Skip postinstall hooks')
  .option('--no-deps', 'Skip installing dependencies')
  .option('--dry-run', 'Show what would be done without making changes')
  .action(addPluginCommand);

// Add theme command
program
  .command('add:theme <package>')
  .description('Explain the install-once project-template workflow (experimental; not supported, use create-nextspark-app --theme)')
  .option('-v, --version <version>', 'Specific version to install')
  .option('-f, --force', 'Overwrite if already exists')
  .option('--skip-postinstall', 'Skip postinstall hooks')
  .option('--no-deps', 'Skip installing dependencies')
  .option('--dry-run', 'Show what would be done without making changes')
  .action(addThemeCommand);

// Add mobile command
program
  .command('add:mobile')
  .description('Add mobile app to your project (experimental)')
  .option('-f, --force', 'Overwrite if already exists')
  .option('--skip-install', 'Skip pnpm install')
  .action(addMobileCommand);

// Doctor command (health check)
program
  .command('doctor')
  .description('Run health check on NextSpark project')
  .action(doctorCommand);

// 0.x to 1.0 root-first migration.
program
  .command('migrate')
  .description('Move a 0.x project to the root-first source layout and the generated src/app')
  .option('--dry-run', 'Produce the read-only migration report')
  .option('--json', 'Output the report as JSON (requires --dry-run or --check)')
  .option('--check', 'Read-only: list the obsolete local copies a migrated project still holds (exit 1 when there are any)')
  .option('-y, --yes', 'Perform the move after printing the report')
  .option('--no-prepare', 'Convert the files but do not run nextspark prepare afterwards')
  .option('--no-simulate', 'With --dry-run: do not convert a temporary copy to run the generated-host plan')
  .option('--rename-entity-slugs', 'Rename entity slugs that have an underscore to hyphens (optional: an underscore is valid) and report what else to update')
  .option('--theme <name>', 'The theme to migrate when contents/themes holds more than one (a single theme is used without asking)')
  .addOption(new Option('--simulation-nonce <nonce>').hideHelp())
  .action(migrateCommand);

// Options db:migrate and db:seed share, with their aliases
const withMigrateOptions = (command: Command) => command
  .option('--no-env-file', 'Ignore the project .env; use only the exported environment')
  .option('--legacy-theme <theme>', 'The theme a 0.x project was migrated from, when its database recorded migrations under several')
  .option('--strict', 'Stop before running anything when a migration file that was already applied has been edited (otherwise it only warns)')
  .option('--dry-run', 'Connect, print the target and the pending migrations in run order, and exit without writing anything')
  .option('--expect-database <name>', 'Stop before the first statement unless the database the connection resolved to is <name>')
  .option('--expect-host <host>', 'Stop before the first statement unless the host the connection resolved to is <host>');

// Database commands
const db = program
  .command('db')
  .description('Database management commands');

withMigrateOptions(db
  .command('migrate')
  .description('Run database migrations'))
  .action((opts: DbRunOptions) => dbMigrateCommand(opts));

withMigrateOptions(db
  .command('seed')
  .description('Run migrations with the sample data (development only)'))
  .action((opts: DbRunOptions) => dbSeedCommand(opts));

// Shorthand aliases for database commands
withMigrateOptions(program
  .command('db:migrate')
  .description('Run database migrations (alias)'))
  .action((opts: DbRunOptions) => dbMigrateCommand(opts));

withMigrateOptions(program
  .command('db:seed')
  .description('Run migrations with the sample data, development only (alias)'))
  .action((opts: DbRunOptions) => dbSeedCommand(opts));

program
  .command('db:demo-reset')
  .description('Return a public demo to its sample data and empty its uploads (only with NEXTSPARK_DEMO_MODE=true)')
  .option('--status', 'Print the last reset and change nothing')
  .option('--no-env-file', 'Ignore the project .env; use only the exported environment')
  .action((opts: { status?: boolean; envFile: boolean }) => dbDemoResetCommand({ status: opts.status, envFile: opts.envFile }));

// MCP browser sign-in: the operator's way to retire a permission for good
program
  .command('mcp:revoke-scope <scope>')
  .description('Take a permission of MCP browser sign-in (<entity>:read|write|delete) away from every connection that holds it; reports only, unless --yes')
  .option('--yes', 'Apply it (without it, only what would change is printed)')
  .option('--no-env-file', 'Ignore the project .env; use only the exported environment')
  .action((scope: string, opts: { yes?: boolean; envFile: boolean }) => mcpRevokeScopeCommand(scope, { yes: opts.yes, envFile: opts.envFile }));

program
  .command('auth:otp <email>')
  .description('Print the current email code of an address, for testing (reads the database, decrypts with the project secret)')
  .option('--no-env-file', 'Ignore the project .env; use only the exported environment')
  .action((email: string, opts: { envFile: boolean }) => authOtpCommand(email, { envFile: opts.envFile }));

// Optional pg-boss worker (a second process; off unless jobs.enabled)
program
  .command('worker')
  .description('Run the optional pg-boss worker on the project database (needs pg-boss and jobs.enabled; run it next to the app)')
  .action(workerStartCommand);

// Setup AI workflow
program
  .command('setup:ai')
  .description('Setup AI workflow for Claude Code (experimental; Cursor and Antigravity are not supported yet)')
  .option('-e, --editor <editor>', 'Editor to setup (claude; all is an alias of claude)', 'claude')
  .action(setupAICommand);

// Sync AI workflow
program
  .command('sync:ai')
  .description('Sync AI workflow files from @nextsparkjs/ai-workflow (experimental)')
  .option('-e, --editor <editor>', 'Editor to sync (claude; all is an alias of claude)', 'claude')
  .option('-f, --force', 'Skip confirmation prompt')
  .action(syncAICommand);

// Versioned, bundled skill guides. Keep this registration small: command implementation lives separately.
const skills = program
  .command('skills')
  .description('Read versioned NextSpark guidance bundled with this CLI');

skills
  .command('list')
  .description('List available bundled guides')
  .option('--json', 'Output the catalog as JSON')
  .action((options) => skillsListCommand(pkg.version, options));

skills
  .command('get <name>')
  .description('Print one bundled guide')
  .option('--json', 'Output the guide as JSON')
  .action((name, options) => skillsGetCommand(pkg.version, name, options));

// Error handling
program.showHelpAfterError();

function shownCommanderLines(text: string): string {
  return text.split(/(?<=\n)/).map((line) => shownLine(line)).join('');
}

function shownCommanderError(text: string): string {
  let shown = text;
  for (const token of process.argv.slice(2)) {
    if (!breaksALine(token)) continue;
    const equals = token.indexOf('=');
    const candidates = [token];
    if (equals !== -1) candidates.push(token.slice(0, equals), token.slice(equals + 1));
    for (const candidate of [...new Set(candidates)].sort((left, right) => right.length - left.length)) {
      if (candidate && breaksALine(candidate)) shown = shown.split(candidate).join(shownPath(candidate));
    }
  }
  return shown.split('\n').some((line) => breaksALine(line)) ? shownLine(shown) : shown;
}

program.configureOutput({
  writeOut: (str) => process.stdout.write(shownCommanderLines(str)),
  writeErr: (str) => process.stderr.write(shownCommanderLines(str)),
  outputError: (str, write) => write(chalk.red(shownCommanderError(str))),
});

// Parse arguments
program.parse();
