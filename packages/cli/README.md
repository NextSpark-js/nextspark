# @nextsparkjs/cli

The `nextspark` command: generates the host and the registries, runs the development server and the build, and runs migrations and checks for a NextSpark project.

> **Stability.** Stable: `dev`, `build`, `prepare`, `db:*`, `doctor` and `migrate`. Experimental: `add:plugin`, `add:mobile`, `skills`. `setup:ai` and `sync:ai` are retired. `add:theme` is not supported. Commands not named here (`init`, `worker`, `db:demo-reset`, `mcp:revoke-scope`, `auth:otp`, `check:mobile`, the `registry` aliases) are not on the stable list. See [Stability](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/22-stability-and-support/01-stability.md).

## Installation

A project created with `pnpm create nextspark-app` already depends on it. Run it through the project's package manager:

```bash
pnpm exec nextspark <command>
```

To use it in another project: `pnpm add -D @nextsparkjs/cli`.

## Commands

### Initialize Project

```bash
pnpm exec nextspark init              # The wizard: asks languages, team mode and billing
pnpm exec nextspark init --teams single-user --billing free --locales en,es   # A flag answers its question
pnpm exec nextspark init --yes        # Nothing asked: English, the template's team mode (multi-tenant; blog single-user, crm single-tenant), free (--yes with flags answers only the rest)
pnpm exec nextspark init --yes --teams single-tenant --locales en,es --default-locale es
pnpm exec nextspark init --theme blog # Template (flag only): starter (stable); blog, crm, productivity (experimental)
```

`--teams` is `multi-tenant`, `single-tenant` or `single-user` (when absent, the template's own: `--theme blog` is single-user, `--theme crm` single-tenant, the others multi-tenant); `--billing` is `free`, `freemium` or `paid` (the last two are experimental and turn the billing routes on). The project name is the directory's (`--name`, `--slug` and `--description` override it), `--type web-mobile` makes a web and mobile monorepo, and an unknown value of any flag is an error that lists the valid ones. `--preset`, `--quick` and `--expert` no longer exist. See the [project wizard](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/02-getting-started/03-project-wizard.md).

> **Experimental:** the blog, crm and productivity templates, the first-party plugins (`--plugins`), and billing are not part of the stable 1.0 surface and may change without a deprecation period.

### Skills for AI agents

A new project has an `AGENTS.md`, a `CLAUDE.md` that imports it, and the NextSpark skills in `.agents/skills/` with a copy in `.claude/skills/`. The skills ship with this CLI, so they match its version:

```bash
pnpm exec nextspark skills sync                   # Write or update both folders, and remove the skills NextSpark retired
pnpm exec nextspark skills list                   # --json for the catalog as JSON
pnpm exec nextspark skills get nextspark-blocks   # Print one
```

`sync` never touches a skill of the project, and replaces edits made to one of NextSpark's. `nextspark doctor` warns when the copies are not the ones of the installed CLI.

### Development

```bash
nextspark dev       # Generate src/app and the registries, start the dev server and regenerate on changes
nextspark build     # prepare --production, then next build
nextspark prepare   # Generate src/app and the registries once (--check compares, --watch watches)
```

A project's `pnpm dev` and `pnpm build` run these.

`src/app` is generated and git-ignored: never edit it. Change a route by putting a file at
the same path in `templates/` (pages, layouts) or a Route Handler in the directory `apiDir` names in
`nextspark.config.ts`: `routes/` in a new project, `api/` when it is not set.
`registry build` and `registry watch` (also `registry:build`, `registry:watch`) are older names for `prepare` and `prepare --watch`.

#### Choosing the bundler

`dev` and `build` both accept `--webpack` and `--turbopack`. The choice is
spelled for the project's Next.js version. NextSpark supports Next.js ~16.4.5,
where Turbopack is the default and Webpack is opt-in (Webpack is deferred, not
a supported bundler for 1.0). `nextspark build --webpack` is what a project with
a custom `webpack()` in `next.config` needs in order to build.

```bash
nextspark build --webpack     # Force Webpack
nextspark dev --turbopack     # Force Turbopack
```

Any other flag is forwarded verbatim to `next dev` / `next build`:

```bash
nextspark build --debug --profile
```

### Experimental helpers

> **Experimental:** `add:plugin` and `add:mobile` are not part of the stable 1.0 surface and may change without a deprecation period. Each prints this notice when it runs. `add:theme` is not supported: templates are extracted once from `@nextsparkjs/core` when the project is created (`create-nextspark-app --theme <name>`).

### Database

```bash
nextspark db:migrate   # Run database migrations (--dry-run lists what is pending and writes nothing)
nextspark db:seed      # Run migrations with the sample data, development only
nextspark auth:otp <email>  # Print the current email code of an address, for testing (needs the project secret)
```

### Health check

```bash
nextspark doctor       # Run a health check on the project
```

### Upgrade a 0.x project

```bash
nextspark migrate --dry-run   # Read-only report
nextspark migrate --yes       # Move to the root-first layout and convert a committed app tree
nextspark migrate --check     # Read-only: list the obsolete local copies a migrated project still holds (exit 1 if any, 2 if the check cannot run; add --json)
nextspark migrate --rename-entity-slugs   # Also rename entity slugs with an underscore to hyphens (optional) and print what else to update
```

See [Upgrading a 0.x project](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/17-updates/06-upgrade-0x-projects.md), and its [Cleanup after upgrading](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/17-updates/06-upgrade-0x-projects.md#cleanup-after-upgrading) checklist for workarounds core now replaces.

## Requirements

- Node.js 22.x (22.14.0 or later) or 24.x
- pnpm 10 (10.34.6 or later), 11 or 12; npm, yarn and bun are not supported. See the [support matrix](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/22-stability-and-support/02-support-matrix.md).

## Documentation

- [NextSpark documentation](https://www.nextspark.dev/docs)
- [CLI tool](https://www.nextspark.dev/docs/npm-distribution/cli-tool)

## License

MIT
