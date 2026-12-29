# Working in the NextSpark monorepo

For a project **created with** NextSpark, read `packages/cli/agent-skills/` instead: those skills are written for that project, and `nextspark skills sync` puts them in it.

## Map

- `packages/core`: the framework. `src/` (code), `src/routes/` (the host every project gets), `migrations/`, `scripts/` (prepare, registries, migrate, update-core), `docs/`, `templates/projects/` (what a new project starts from; `starter` is the stable one), `CHANGELOG.md`.
- `packages/cli`: the `nextspark` command, the creation wizard and the agent skills. `packages/create-nextspark-app` starts it.
- `packages/ui`, `packages/testing`, `packages/mobile`, `packages/contracts`; `plugins/`; `apps/dev`, the project used to develop.

## Rules

- `pnpm` only. Never edit what is generated: `apps/dev/src/app/`, `.nextspark/`, `dist/`.
- An applied migration is never edited: add the next number in `packages/core/migrations/`.
- Tables are camelCase with `"teamId"`, `TIMESTAMPTZ` and row-level security. A query with a user goes through `queryWithRLS`.
- A user's text lives in `packages/core/src/messages/<locale>/`. New texts go at least in `en` and `es`.
- A change a project notices goes in `packages/core/CHANGELOG.md`; if the project has to do something, under "Upgrading from".
- A change of a path, export, command or option may leave a skill wrong: `packages/cli/tests/agent-skills.test.ts` checks them.
- No new dependency, query per request or client JavaScript without a reason in the pull request.

## Check your work

From the package's folder, only what the change touches; CI runs everything:

- `packages/core`: `pnpm exec jest <path>`, `node --import tsx --test tests/node/<file>`, `pnpm exec tsc --noEmit`.
- `packages/cli`: `node --import tsx --test tests/<file>`.
- `pnpm build:core` before running `apps/dev` with a change of core.

Pull requests and commits follow `CONTRIBUTING.md`.
