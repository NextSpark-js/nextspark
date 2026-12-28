# create-nextspark-app

Create a new NextSpark SaaS project with a single command.

> **Stability: stable.** `create-nextspark-app` is on the stable CLI list. The blog, crm and productivity templates, the first-party plugins, billing (Stripe, Polar) and the web-and-mobile project type are experimental. See [Stability](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/22-stability-and-support/01-stability.md).

## Usage

```bash
pnpm create nextspark-app my-app
```

`pnpm dlx create-nextspark-app my-app` does the same. The options below go after the project name.

This will:
1. Create a new directory `my-app`
2. Install `@nextsparkjs/core`
3. Run the interactive setup wizard
4. Generate your project with all configurations

## Options

```bash
# Interactive setup (default)
pnpm create nextspark-app my-app

# A flag answers its question, so it is not asked: --teams (multi-tenant, single-tenant, single-user),
# --billing (free, freemium, paid; the last two are experimental) and --locales
pnpm create nextspark-app my-app --teams single-user --billing free

# Pick a template (starter is stable; blog, crm and productivity are experimental and flag-only)
pnpm create nextspark-app my-app --theme starter

# Skip all prompts: every question without a flag takes its default (English, free, and the template's team mode: multi-tenant, but blog single-user and crm single-tenant)
pnpm create nextspark-app my-app -y

# Choose the languages (en, es, fr, de, it, pt; default language: en when selected,
# else the first; --default-locale picks another). Same result as choosing them in the prompts.
pnpm create nextspark-app my-app -y --locales en,es
pnpm create nextspark-app my-app -y --locales en,es --default-locale es

# Do not create a git repository
pnpm create nextspark-app my-app --no-git
```

`pnpm create nextspark-app --help` lists every option: `--teams`, `--billing`, `--locales`, `--default-locale`, `--type` (`web` or `web-mobile`), `--name`, `--slug`, `--description`, `--theme`, `--plugins` (experimental), `--no-git` and `-y, --yes`.

The wizard asks three questions: languages, team mode and billing. A flag answers its question, and `--yes` answers the rest with the defaults and skips the confirmation, so a run with flags and `--yes` never prompts (without a project name `--yes` uses `my-nextspark-app`). The name of the project is the directory's; the sign-in methods, dashboard and content are fixed to the starter's. A value outside the valid ones (a team mode, a billing model, a type, a template, a locale, or a `--default-locale` that is not in the list) stops the command before anything is installed. The locale list may come in any order and repeat a locale: it is read in the catalog's order, once each. `--preset` no longer exists: `--teams` and `--billing` replace it.

After the dependencies are installed the project gets a git repository with a first commit (lockfile included, `node_modules` and `.env` ignored), because `pnpm update-core` starts only from a clean git tree. Nothing is created when `git` is not installed or the project sits inside an existing repository; if the commit fails (for example, no `user.name`/`user.email`), the repository is left initialized and the CLI says how to commit.

> **Experimental:** the blog, crm and productivity templates, the first-party plugins (`--plugins`), and billing (Stripe, Polar) are not part of the stable 1.0 surface and may change without a deprecation period. The CLI says so when you select them.

## What's Included

- **Next.js 16** with App Router and Turbopack by default
- **TypeScript** strict configuration
- **Tailwind CSS v4** with CSS-based theming
- **Authentication** ready with Better Auth
- **Database** setup with PostgreSQL, SQL migrations and row-level security
- **UI Components** 50+ components based on shadcn/ui
- **Entity System** with automatic CRUD and APIs
- **Page Builder** with blocks
- **Testing** with Jest + Cypress
- **i18n** with next-intl

## After Creation

```bash
cd my-app
# set DATABASE_URL in .env (BETTER_AUTH_SECRET is already generated)
pnpm db:migrate
pnpm dev
```

`pnpm build` stops until a sign-in provider can work in production: set `RESEND_API_KEY` and `EMAIL_FROM` (and/or `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`) in `.env`, or declare that your host injects them with `NEXTSPARK_AUTH_RUNTIME_ONLY=email,google pnpm build`. `pnpm dev` needs none of this.

Installing with lifecycle scripts disabled (`pnpm install --ignore-scripts`) works: nothing a project needs is created at install time, and `pnpm dev` and `pnpm build` generate `src/app` and the registries first (`pnpm build:registries` does only that). Cypress downloads its binary during install; with scripts off, run `pnpm exec cypress install` before `pnpm cy:run`.

After `pnpm install --frozen-lockfile --ignore-scripts`, the whole sequence is `pnpm db:migrate`, then `pnpm dev`, or `pnpm build` and `pnpm start`. In production the server does not start while `DATABASE_URL` is the owner of the database: connect it as `nextspark_app` ([steps](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/10-backend/03-rls-policies.md#runtime-role--cutover)), or set `NEXTSPARK_ALLOW_RLS_BYPASS=true` to try the build on your computer. `@nextsparkjs/core`'s own postinstall only prints a notice about a committed `src/app`.

## Requirements

- Node.js 22.x (22.14.0 or later) or 24.x
- Linux x64 or macOS arm64. Windows is not supported.
- Standard PostgreSQL 15, 16, 17 or 18, for the project's database (see the [PostgreSQL requirements](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/22-stability-and-support/04-postgresql-requirements.md))
- pnpm 10 (10.34.6 or later), 11 or 12. npm, yarn and bun are not supported (pnpm 9 is only for contributing to the NextSpark repository)
  Corepack bundled with Node.js 22.x cannot install pnpm 12: update Corepack first (`npm install --global corepack@latest`) or install pnpm standalone (`curl -fsSL https://get.pnpm.io/install.sh | sh -`); Node.js 24 ships a Corepack that can. The floor is 10.34.6 because pnpm 10.16 fails on a warm store cache with `ERR_PNPM_MISSING_TIME`.

### Installing with another pnpm than the one that created the project

When changing pnpm major versions with Corepack, check which `packageManager` pin applies: Corepack reads it from the nearest `package.json` that declares one, which can be in a parent directory. If the nearest `package.json` declares `packageManager`, update it to that major first so Corepack permits the command. A new project's `package.json` does not declare one, so a pin in a parent directory, or none, decides the pnpm. That is also how `create-nextspark-app` checks the pnpm before it writes anything: it runs `pnpm --version` from the project's closest existing parent directory. Corepack needs Node.js 22.14.0 or later to download pnpm: Corepack in Node.js 22.13.x fails with `Cannot find matching keyid`. A lockfile written by pnpm 9 or 10 can then contain a dependency that pnpm 11 refuses during its first day after publication; regenerate that lockfile with `pnpm clean --lockfile` and `pnpm install`.

pnpm 11 checks every version in `pnpm-lock.yaml` against a minimum release age of one day each
time it installs, and refuses the lockfile with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` if any of
them was published less than a day before. The project's `pnpm-workspace.yaml` declares that same
policy, so what each pnpm locks when it creates the project is:

| Created with | Locks | Installs later with pnpm 11 |
|---|---|---|
| pnpm 11 | versions at least a day old | yes |
| pnpm 10.16 or later | versions at least a day old | yes |
| pnpm 9, or pnpm 10 before 10.16 | the newest version each range allows | only once every locked version is a day old |

For the last row, either wait until the day has passed, or let pnpm 11 resolve the project again
under the policy:

```bash
pnpm clean --lockfile
pnpm install
```

pnpm 10 has no lenient mode for a pinned version younger than a day, so the project excludes the
NextSpark packages (every `@nextsparkjs/*` package and `create-nextspark-app`) by name: a NextSpark
release installs on the day it is published, on pnpm 10.16 and later, 11 and 12. Every other
dependency keeps the one-day wait.

## Documentation

- [Quick start](https://www.nextspark.dev/docs/getting-started/quick-start)
- [Project wizard](https://www.nextspark.dev/docs/getting-started/project-wizard)
- [Support matrix](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/22-stability-and-support/02-support-matrix.md)
- [NextSpark documentation](https://www.nextspark.dev/docs)

## License

MIT
