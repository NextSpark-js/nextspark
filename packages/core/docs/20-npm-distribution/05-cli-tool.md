# CLI Tool

> **Experimental:** The add:theme, add:plugin, add:mobile, setup:ai and sync:ai commands — not part of the stable 1.0 surface and may change without a deprecation period.

> **Registry commands in this guide** run in a generated project, from its root. In the NextSpark monorepo, run `cd apps/dev && node ../../packages/cli/dist/cli.js prepare` (add `--watch` to watch).

NextSpark provides a CLI tool for common development tasks.

## Current Status

The executable is provided by `@nextsparkjs/cli` at `bin/nextspark.js`.
Generated projects install that package alongside `@nextsparkjs/core` and expose
the command through `node_modules/.bin/nextspark`.

## What Works Now

### Postinstall Hook (Notice Only)

Installing `@nextsparkjs/core` never writes into a project. Its postinstall hook
only prints a notice when the project still carries a committed `src/app` (or
`app/`): run `pnpm exec nextspark migrate` to move to the generated host.
`nextspark sync:app` and the hook that ran it were removed in
`0.1.0-beta.192` ([timeline](../17-updates/05-sync-app-removal.md)).
`nextspark dev`, `build` and `prepare` generate `src/app` and the registries.

### Manual Commands

```bash
# Registry generation (generated-project package script)
pnpm build:registries

# Equivalent direct CLI command (registry:build is a name for prepare)
pnpm exec nextspark prepare

# TSConfig update
node node_modules/@nextsparkjs/core/scripts/build/update-tsconfig.mjs

# Database migrations
node node_modules/@nextsparkjs/core/scripts/db/run-migrations.mjs
```

### 0.x root-first migration

`nextspark migrate` moves a 0.x project to the root-first layout and converts a
committed `app/` or `src/app` tree (see [Upgrading a 0.x project](../17-updates/06-upgrade-0x-projects.md)).
Start with the read-only inventory, from the repository root (or any directory inside it):

```bash
pnpm exec nextspark migrate --dry-run
pnpm exec nextspark migrate --dry-run --json
```

The report resolves the Next.js host before scanning, so a web host under
`web/` is not mistaken for the monorepo root. It inventories version drift,
the project and plugins, template customizations, legacy imports, tooling
paths, root-name and file collisions, untracked files, and sibling workspace
references. The theme it moves is the only directory under `contents/themes`; with several, `--theme <name>` names it (only then, and only without the flag, it falls back to `NEXT_PUBLIC_ACTIVE_THEME` in the environment or `.env.example`, as 0.x did; it does not read private `.env` files). Once the report is clean,
`pnpm exec nextspark migrate --yes` performs the move (`--no-prepare` skips the
`nextspark prepare` it runs at the end).

## CLI Commands

The installed CLI currently exposes:

```bash
nextspark <command>

Commands:
  init              Initialize NextSpark in an existing project
  dev               Start the Next.js development server
  dev:registry      Start development with Webpack (same as dev --webpack)
  build             Generate src/app and the registries, then build for production
  generate          Same as prepare
  registry:build    Same as prepare
  registry:watch    Same as prepare --watch
  doctor            Run project health checks
  db:migrate        Run database migrations
  db:seed           Seed sample data
  prepare           Generate src/app and the registries (--check compares, --watch watches)
  migrate           Move a 0.x project to the root-first layout and the generated src/app
  worker            Run the optional pg-boss worker as a second process (needs pg-boss and jobs.enabled)

Options:
  -h, --help    Show help message
  --version     Show version
```

## Doctor codes

`nextspark doctor` reports these findings with a stable code, at the start of the message:

| Code | Level | Meaning |
|---|---|---|
| `NS_DUPLICATE_DEPENDENCY` | warn | `pnpm-lock.yaml` resolves more than one version of `next`, `better-auth` or `zod` that the project can align: the versions its importers declare, plus transitive copies of the same major as one of them (a `zod` 3 next to `zod` 4 is not reported). A transitive copy is not reported when every package that pulls it declares a range that excludes the highest version (a pinned `zod`): no install or `pnpm add` removes it. The ranges are read from the `package.json` of those packages in pnpm's store; if one cannot be read, or accepts the highest version, the copy is reported. It names the importer that pulls each version and prints, for each importer below the highest version, `pnpm add --filter <importer> <pkg>@<range>` (with `--save-peer` when the importer declares the package as a peer dependency). The project is the importers that declare core, the workspace packages they reach through `link:` (the whole chain) and the importers that declare the package as a peer; other apps of the workspace are left out. The range printed is the one the installed core declares for the package, or `^` the highest version when core declares none. Only pnpm lockfile v9 is read; any other version is reported as not checked. |
| `NS_APP_ROLE_NOT_AUTHENTICATED` | warn | The `nextspark_app` role is not a member of `authenticated` that inherits it, so no policy written `TO authenticated` applies to it: `/api/v1/users/me` answers 404 `USER_NOT_FOUND`, lists come back empty and `api_audit_log` writes fail with 42501. Migration 022 skips the `GRANT` when the migration role has no `CREATEROLE`. The finding prints the statement for a superuser to run (`GRANT authenticated TO nextspark_app WITH INHERIT TRUE;` on PostgreSQL 16 and later). On PostgreSQL 15 and before the statement also includes `ALTER ROLE nextspark_app INHERIT`, because 022 creates the role `NOINHERIT`. |
| `NS_APP_ROLE_MISSING` | warn | The database lacks the roles or policies its policies need. On a database that is not migrated yet (no `users` table of core, or no `_migrations` ledger and no policy written `TO authenticated`): any of `authenticated`, `anon`, `service_role` (migration 001) or `nextspark_app` (022); run `pnpm db:migrate`. On a migrated one: `authenticated` or `anon` missing, or tables with row-level security and no policy written `TO authenticated`, counted in the schema where `users` is. Roles cannot be dropped while policies name them, so this is a dump restored into a cluster without the roles, which also loses the policies that name them: create the roles as a superuser and restore the dump again. Creating the roles alone does not bring the policies back, and `db:migrate` does not run 001 and 022 again. It never fails: it reads what the database has, not whether the connection of `DATABASE_URL` works. `service_role` and a missing `nextspark_app` are not reported on a migrated database. |
| `NS_CORE_POLICY_MISSING` | warn | A table of core lacks a policy that core's migrations create (the message names each policy and its table; the fix names the migration file that has its `CREATE POLICY`). The expected policies are read from the migration files of the installed `@nextsparkjs/core`, in order, as each leaves them, so a migration of a new release changes the expectation by itself. It says nothing for a database that is not fully migrated (a core migration missing from `_migrations`), for a table that is not there, or for a policy you replaced: another policy of yours on the same table for the same command (or `FOR ALL`) stands in for the one that is missing (a missing `FOR ALL` policy of core needs yours to cover the four commands, `SELECT`, `INSERT`, `UPDATE` and `DELETE`, or to be a `FOR ALL`), and a policy that kept its name with another expression is there. The tables it looks at are those whose policies core's migrations create, among them the metadata tables of pages and posts (`pages_metas`, `posts_metas`) and `entity_taxonomy_relations`; the tables of the entities you add are not. It reads with `MIGRATE_DATABASE_URL` when set, else `DATABASE_URL`. |
| `NS_MIGRATION_EDITED` | warn | A migration file (core, project, plugin or entity) differs from the content recorded when it was applied, so the change never reached this database. It lists the files and prints the `UPDATE` that accepts the file as it is now; otherwise put the change in a new migration, or restore the file. Nothing is written, not even the hash of a row that has none. A ledger written before the hash existed has nothing to compare until `db:migrate` fills it in. |
| `NS_MIGRATION_RENAMED` | fail | A recorded migration name is no longer on disk, and a file with the same content has no record: `db:migrate` would apply it again, so it stops. It prints the `UPDATE` that records the new name. See [Editing or renaming an applied migration](../10-backend/02-migrations.md#editing-or-renaming-an-applied-migration). |
| `NS_ZOD_BELOW_CORE` | fail | A `zod` that an importer resolves is below the range the installed `@nextsparkjs/core` declares; two zod versions break the schema types. A transitive `zod` that no importer declares is ignored. It prints the `pnpm add --filter <importer> zod@<range>` that raises it (`--save-peer` for a peer dependency). |
| `NS_QUERY_CLIENT_NOT_REGISTERED` | warn | A file creates `new QueryClient(` and never calls `registerQueryCache`, so that client is not cleared on sign-in. It lists `file:line`; register it with `registerQueryCache(() => client.clear())` from `@nextsparkjs/core/lib/auth/query-caches`. Test, spec and stories files, generated `src/app`, and directories such as `node_modules`, `tests`, `cypress`, `public` or any starting with a dot are skipped. A server-side client created per request (`cache(() => new QueryClient())`) does not need registering; the check looks at one file at a time and does not follow imports, so register it or ignore the finding. |
| `NS_NEXT_THEMES_IMPORT` | warn | A project file imports `next-themes` (an import, a re-export, `import()` or `require()`). Core renders its own theme provider since 0.1.0-beta.200, and the hook of `next-themes` does not see it: it returns no theme and a `setTheme` that does nothing. It lists `file:line`; import `useTheme` and `ThemeProvider` from `@nextsparkjs/core/providers/theme-provider`, or run `pnpm update-core`, which rewrites the named imports when the update reaches 0.1.0-beta.200. It looks at the files the rewrite looks at, with the rules of the installed core: the `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files of the project, but not tests (`*.test.*`, `*.spec.*`, `*.stories.*`, `tests/`, `__tests__/`, `cypress/`), type declarations, `public/`, build output, `node_modules/`, generated `src/app/` or directories starting with a dot; a comment or a string that mentions the import is not reported. `nextspark prepare` (and so `dev` and `build`) prints the same finding with the command, without writing anything or changing its exit code. |
| `NS_QUERY_HOOK_WITHOUT_PROVIDER` | warn | With `providers.scope: 'groups'`, a page, layout or block of the project (or of a plugin) outside `dashboard/`, `superadmin/` and `devtools/` reaches `@tanstack/react-query` (not `import type`) or a core module built on it, and no layout above it, nor the file or what it imports, imports `GroupProviders`, `DashboardProviders`, `QueryProvider` or `QueryClientProvider`: the page throws "No QueryClient set". It lists `route -> file:line` of the import; wrap the layout of the route group in `GroupProviders` (`@nextsparkjs/core/providers/group-providers`), or set `providers.scope` to `'root'`. It follows the imports inside the project and stops at `node_modules`; it does not see names imported from a barrel of core (`@nextsparkjs/core/hooks`), toasts, or `TeamContext` and `SubscriptionContext` (they fail outside the dashboard with any scope). Reports "Not checked" with a core that has no check for it, and nothing with `'root'`. `nextspark prepare` (and so `dev` and `build`) prints the same finding, from the route plan, as a warning that does not change its exit code (#362). |
| `NS_API_KEY_ROUTE_WITHOUT_SCOPE` | warn | A Route Handler of the project (or of a plugin, or a template that replaces a core route) calls `authenticateRequest` or `validateAndAuthenticateRequest` with neither `requiredScope` nor `allowAnyScope` (nothing, `{}` or an empty list), so every API key is refused on it at runtime with 403 `SCOPE_NOT_DECLARED` (sessions are not affected). It lists `file:line METHOD call`; pass `{ requiredScope: '<scope>' }`, or `{ allowAnyScope: true }` if any valid key is acceptable. It reads the calls written in the route file, with the options as an object literal (or a name bound once to one in the file); a call in a helper the route imports, and options built at runtime, are not seen. Reports "Not checked" with a core that has no check for it, and with a `src/app` that is a committed app tree (run `nextspark migrate`). `nextspark prepare` (and so `dev`, `build` and `prepare --check`) prints the same finding as a warning that does not change its exit code (#426). |
| `NS_API_KEY_SCOPE_NOT_DECLARED` | warn | A route like the one above requires a scope (`requiredScope: 'reports:read'` or a list of them) that neither core nor `api.scopes` declares, so no key can be created with it (`POST /api/v1/api-keys` answers `INVALID_SCOPES`) and only a wildcard key passes. It lists `file:line METHOD requires '<scope>': call`; declare the scope in `api.scopes` of `APP_CONFIG_OVERRIDES` in `config/app.config.ts`. Silent when `config/app.config.ts` does not write `api.scopes` as literals (a spread, a computed key or an imported object), because the list cannot then be read (#426). |
| `NS_COMPAT_API_REWRITE` | warn | A migrated 0.x project still rewrites the old `/api/v1/theme/*` and `/api/v1/plugin/*` URLs in `next.config` (the `nextspark-compat-rewrites` block, or entries with those sources). It lists `file:line`; delete the block once no client calls the old paths. See [Compatibility shims](../17-updates/06-upgrade-0x-projects.md#compatibility-shims) |
| `NS_COMPAT_ALLOW_ANY_SCOPE` | warn | A route calls `authenticateRequest` or `validateAndAuthenticateRequest` with `allowAnyScope: true`, as 0.x did. Fine when deliberate; otherwise pass `requiredScope`. Lists `file:line` and the call |
| `NS_COMPAT_THEME_LEFTOVER` | warn | `NEXT_PUBLIC_ACTIVE_THEME` or `ROOT_FIRST_PROJECT` in a `.env*` file or a `package.json` script; nothing reads them in a root-first project. Lists `file:line`; delete them |

## Database commands

`db:migrate` and `db:seed` (also `db migrate` / `db seed`) take these options:

| Option | Effect |
|---|---|
| `--no-env-file` | Ignore the project `.env`; the connection comes only from the exported environment |
| `--dry-run` | Connect, print the target and the pending migrations in run order, and exit without writing anything, not even the ledger tables. See [Dry run and expected target](../10-backend/02-migrations.md#dry-run-and-expected-target) |
| `--expect-database <name>` | Stop before connecting, and before the first statement, unless the database the connection string resolved to is `<name>` |
| `--expect-host <host>` | The same for the host (compared ignoring case) |
| `--strict` | Stop before applying anything when a migration file that was already applied has been edited. Without it the edit is listed as a warning and the run goes on. A renamed file always stops the run. See [Editing or renaming an applied migration](../10-backend/02-migrations.md#editing-or-renaming-an-applied-migration) |
| `--legacy-theme <theme>` | Only for the first run on a database a 0.x project used, when it recorded the project's migrations under several themes: the theme the project was migrated from. See [The database of a 0.x project](../17-updates/06-upgrade-0x-projects.md#the-database-of-a-0x-project) |

Precedence: an exported `DATABASE_URL`, `MIGRATE_DATABASE_URL` or `MIGRATION_TIMEOUT_SECONDS` beats the same variable in `.env`; the `.env` fills what the environment leaves unset. Before the first migration the runner prints the destination (host and database name only, never the user, password or URL). See [Database Migrations](../10-backend/02-migrations.md#running-migrations).

## Using in package.json

Consumer projects can invoke the locally installed CLI explicitly through pnpm:

```json
{
  "scripts": {
    "dev": "pnpm exec nextspark dev",
    "build": "pnpm exec nextspark build",
    "build:registries": "pnpm exec nextspark prepare",
    "db:migrate": "pnpm exec nextspark db:migrate"
  }
}
```

There is no separate supported theme-build command. Next.js compiles the
stylesheet that the generated root layout imports (`@/styles/globals.css`) during
`pnpm dev` and `pnpm build`.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `NEXTSPARK_DEBUG` | - | Enable debug output (`true` or `1`) |

## Command Reference

### Available CLI Commands
- `pnpm exec nextspark init` - Initialize in an existing project
- `pnpm exec nextspark dev` - Start Next.js; add `--registry` for a registry watcher
- `pnpm exec nextspark build` - Generate registries and run a production build

### v0.4.0 - create-nextspark
- [ ] `npx create-nextspark` - Full project scaffolding
- [ ] Interactive prompts for theme selection
- [ ] Database provider selection (Supabase, Neon, etc.)

## Troubleshooting

### Command Not Found

The CLI requires the package to be installed:

```bash
pnpm add @nextsparkjs/core @nextsparkjs/cli
```

### Permission Denied

On Unix systems:

```bash
chmod +x node_modules/@nextsparkjs/cli/bin/nextspark.js
```

### Config Not Found

Ensure `.env` selects an existing theme and that its generated configuration is
present under `config/`. A root `nextspark.config.ts` is
optional and is not generated by the wizard.

## Related

- [03-build-scripts.md](./03-build-scripts.md) - Build scripts
- [04-config-system.md](./04-config-system.md) - Configuration
- [00-getting-started.md](./00-getting-started.md) - Setup guide
