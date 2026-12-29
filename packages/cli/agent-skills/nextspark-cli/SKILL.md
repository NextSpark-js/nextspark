---
name: nextspark-cli
description: "The map of a NextSpark project and its commands, what is generated and never edited, prepare, dev, build, doctor, registries, agent skills, deployment variables and updating NextSpark. Use when the user asks where something goes, how to run, build, deploy or update the project, about a prepare, build or registry error, a change that does not appear, or before diagnosing a broken setup."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark CLI and project

NextSpark is installed from npm. The project holds only its own source; core provides the app, and `nextspark prepare` composes both into a Next.js host.

## Rules

- Use `pnpm`. Run the CLI as `pnpm nextspark <command>`, so it is the installed version.
- Never edit `src/app/` or `.nextspark/`: they are generated, git-ignored and overwritten. Never edit `node_modules`.
- To change a route or screen, add a file in `templates/` or `routes/`, not in `src/app/`.
- Run `pnpm nextspark doctor` before guessing at a setup problem.
- In a web and mobile project, the web project is `web/`: run these commands there.

## Project map

| Path | Holds |
|---|---|
| `nextspark.config.ts` | `apiDir`, feature switches, billing webhook modules |
| `config/` | app, theme, dashboard, permissions, billing, features, dev settings |
| `entities/` | data models; each gets API and dashboard screens |
| `migrations/`, `entities/<name>/migrations/` | SQL, run by `pnpm db:migrate` |
| `routes/` | your Route Handlers: `routes/<path>/route.ts` is served at `/api/<path>` (an older project uses `api/`) |
| `templates/` | pages and layouts that replace or add to core's |
| `blocks/` | page-builder blocks |
| `messages/` | interface texts per locale |
| `styles/` | `globals.css`, the theme tokens |
| `components/`, `lib/`, `emails/` | your components, code and email templates |
| `tests/` | Jest and Cypress |
| `src/proxy.ts`, `src/instrumentation.ts` | project files that re-export core; keep them |

Your own Next.js headers, redirects, rewrites and CSP sources go in a new `next.config.extend.mjs`.

## Daily commands

| Command | Does |
|---|---|
| `pnpm dev` | prepares, starts Next.js and regenerates as sources change |
| `pnpm build:registries` | `nextspark prepare`: writes `src/app/` and the registries once |
| `pnpm nextspark prepare --check` | writes nothing; exits 1 if the generated output is stale |
| `pnpm build`, then `pnpm start` | production build and server |
| `pnpm db:migrate` | applies pending migrations (`--dry-run` lists them) |
| `pnpm db:seed` | migrations plus sample users and data; development only |
| `pnpm nextspark auth:otp <email>` | prints the pending sign-in code, for local testing |
| `pnpm nextspark doctor` | checks configuration, dependencies and database setup |
| `pnpm lint`, `pnpm test` | ESLint and Jest |

## Registries

Core finds entities, blocks, messages, templates and routes at build time and writes static registries under `.nextspark/registries/`, imported as `@nextsparkjs/registries/...`. There is nothing to register by hand.

A change that does not show: run `pnpm build:registries` and read its output. Its warning lines name what was skipped or ignored and why. Then check the folder and file names, and `doctor`.

## Agent skills

```bash
pnpm nextspark skills list        # what this version ships
pnpm nextspark skills get nextspark-cli
pnpm nextspark skills sync        # writes .agents/skills and .claude/skills
```

`sync` replaces edits to `nextspark-*` skills and leaves other skills alone. Run it after an update and commit the result. Project rules of your own belong in `AGENTS.md`.

## Environment variables for a deployment

`.env.example` lists the common ones; `.env` is never committed.

| Need | Variables |
|---|---|
| Database | `DATABASE_URL` (the restricted `nextspark_app` role), `DATABASE_SERVICE_URL` (owner or BYPASSRLS), `MIGRATE_DATABASE_URL` (owner) |
| Auth and URL | `BETTER_AUTH_SECRET`, `NEXT_PUBLIC_APP_URL`, `BETTER_AUTH_URL` |
| Email | `RESEND_API_KEY` or `EMAIL_PROVIDER=smtp` with `SMTP_HOST`; `EMAIL_FROM` |
| Uploads | `BLOB_READ_WRITE_TOKEN`, or `STORAGE_DRIVER=s3` with the `S3_*` variables, or `STORAGE_DRIVER=local` with `UPLOADS_DIR` |
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Scheduled jobs | `CRON_SECRET` |
| Rate limits on several instances | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` |

With `security.requireRls: true` in `config/app.config.ts`, as in a new project, a production server does not start while `DATABASE_URL` is the database owner, because row-level security would not apply. `NEXTSPARK_ALLOW_RLS_BYPASS=true` accepts that for a local try only. `NEXT_PUBLIC_*` values are fixed at build time. Without an email provider, production sign-in emails fail.

Deploy order: run `pnpm db:migrate` against the target database, then `pnpm build` and `pnpm start`. `next start` is the stable way to run the app. Changing a production database or deploying is the user's decision: prepare the commands and ask.

## Updating NextSpark

```bash
pnpm update-core --check
pnpm update-core --branch
```

It needs a clean git tree with `pnpm-lock.yaml` committed. It moves all `@nextsparkjs/*` packages to one version and regenerates the host; it does not replace your source. Afterwards read the "Upgrading from" sections of every version crossed in `node_modules/@nextsparkjs/core/CHANGELOG.md`, then `pnpm db:migrate`, `pnpm nextspark skills sync`, `pnpm build`.

Reference: https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/17-updates/01-update-core.md and https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/02-getting-started/08-deployment.md
