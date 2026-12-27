# Root-first Source Contract

## Status and release boundary

This document is the source contract for the `0.1.0-beta.192` compiler work. It is intentionally breaking: the compiler reads the root-first layout only. It does not read `contents/themes/<theme>`, does not fall back to that layout, and has no compatibility flag. `NEXT_PUBLIC_ACTIVE_THEME` is removed rather than renamed. A 0.x project must run the one-shot migration before upgrading.

Themes are install-once project templates. Scaffolding may record their origin, but after extraction every file is project-owned source and is never synchronized from the template again.

This contract defines source locations and ownership. The generated-host implementation must still pass the Next.js conformance gates in issue #203.

## Root terminology

- **Workspace root:** the package-manager workspace and shared-package boundary. It may contain one or more independent project roots.
- **Project root:** the directory containing `nextspark.config.ts`, the runnable Next.js host, and the NextSpark product source. These are one directory and cannot be selected independently.
- **Generated roots:** `<projectRoot>/src/app` and `<projectRoot>/.nextspark/registries`.

The registry directory keeps its existing name because renaming dozens of consumers has no user-visible benefit, and this cutover is already large.

A monorepo may contain several project roots, but each is self-contained and compiled independently. There is no active-project setting, `project.root` field, `--project` flag, or sibling-project selection algorithm.

## Project layout

The following paths are relative to the project root:

```text
my-project/
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── nextspark.config.ts
├── next.config.ts
│
├── api/                         # project route-handler source (`apiDir` names another directory: `routes/` in a new project)
├── blocks/                      # project block definitions
├── components/                  # project React components
├── config/                      # app, dashboard, permissions and hook config
│   └── hooks/
│       ├── proxy.ts             # optional project request hook
│       └── instrumentation.ts   # optional project instrumentation hook
├── entities/                    # project entity definitions
├── hooks/                       # project React and application hooks
├── lib/                         # project services and other application code
├── messages/                    # project translations
├── migrations/                  # project-owned migration history
├── plugins/                     # local runtime plugins, one directory per plugin
├── public/                      # project static assets
├── services/                    # project service modules
├── scripts/                     # project-owned helper scripts
├── styles/                      # project styles, including globals.css
├── templates/                   # page, layout and route-template source
├── tests/                       # project tests and fixtures
├── docs/                        # project documentation and documentation source
├── about/                       # project-owned about content
│
├── src/
│   ├── app/                     # GENERATED Next.js adapter; never edit
│   ├── proxy.ts                 # Next.js 16 request entry: re-exports @nextsparkjs/core/proxy
│   └── instrumentation.ts       # Next.js startup entry: re-exports @nextsparkjs/core/instrumentation
└── .nextspark/
    └── registries/              # GENERATED registries and manifests; never edit
```

The compiler must not search for a theme directory. It discovers project contributions directly from the root directories above and local plugin contributions from `plugins/<plugin>/`.

`api/` and `templates/` are separate source surfaces. Their route collision rules must be deterministic and diagnosed before generation; a project route must not silently replace another project route.

## `nextspark.config.ts`

The config file is required at the project root and must default-export the value returned by `defineConfig`. The compiler-facing schema is validated by `validateNextSparkConfig` from `@nextsparkjs/core/lib/config`.

```ts
import { defineConfig } from '@nextsparkjs/core/lib/config'

export default defineConfig({
  plugins: ['analytics', 'billing-local'],
  features: {
    billing: false,
  },
  template: {
    name: 'crm',
    version: '0.1.0-beta.192',
  },
})
```

### Compiler-read fields

| Field | Type | Default | Required | Meaning |
| --- | --- | --- | --- | --- |
| `plugins` | `string[]` | `[]` | No | Names of enabled local plugin directories immediately under `<projectRoot>/plugins`. Entries are names, not paths or package specifiers. |
| `apiDir` | `string` | `'api'` | No | Directory of the project's Route Handlers, from the project root (`'routes'`, `'server/api'`). The wizard writes `'routes'` in a new project. It is still served at `/api/<path>`; the generated routes, `nextspark migrate` and `prepare --check` follow it. A relative path with segments of letters, digits, `-` and `_`, not under another root directory (`app`, `public`, `node_modules`, `templates`, ...) or `api/`. See [Vercel Deployment](../14-deployment/03-vercel-deployment.md#the-projects-api-directory). |
| `features` | object | `billing` and `superadmin` enabled, `mcpOAuth` disabled | No | Build-time feature selection: a flag set to `false` leaves core's routes and pages for it out of the generated host (`nextspark prepare`, `prepare --check`), and the UI links to none of them. |
| `features.billing` | `boolean` | `true` | No | `false` leaves out the payment routes (checkout, portal, change-plan, cancel, the provider webhooks), the lifecycle cron, the team invoices API and the billing, plans and invoices settings pages. The billing config, its tables and what plans as tiers read (plans list, `check-action`, the team's subscription and usage) stay. With `billing.webhookExtensions` set, `prepare` stops. See [Plans without payments](../19-billing/01-overview.md#plans-without-payments-featuresbilling-false). |
| `features.teams` | `boolean` | absent | No | Deprecated, not read; it will be removed. The data of every project is kept per team, so team support cannot be left out: a project without team features sets `teams.mode: 'single-user'` in `config/app.config.ts`. Setting the key prints a warning when the config is loaded. |
| `features.superadmin` | `boolean` | `true` | No | `false` leaves out the `/superadmin` area (layout, pages, private docs) and `/api/superadmin/*`; the UI links to none of it. A project or plugin route under `/superadmin` stops `prepare`, since the area's role check goes with its layout. `/devtools` and the roles stay. See [An app without the Admin Panel](../26-restricted-zones/01-overview.md#an-app-without-the-admin-panel-featuressuperadmin-false). |
| `features.mcpOAuth` | `boolean` | `false` | No | Opt-in. `true` adds MCP browser sign-in (OAuth 2.1): the discovery routes under `/.well-known`, the `/oauth/consent` and `/oauth/select-team` pages, `/api/internal/oauth-team` and `/api/internal/oauth-connections`, and the authorization server on `/api/auth/oauth2/*`. Without it the host has none of them and `/api/mcp` takes an API key only. `MCP_OAUTH_ENABLED=false` switches it off at runtime without a build. See [MCP browser sign-in](../06-authentication/14-mcp-browser-sign-in.md). |
| `features.aiChat` | `boolean` | absent | No | Deprecated, not read; it will be removed. Core has no AI chat: the AI features come from plugins, turned on in `plugins`. Setting the key prints a warning when the config is loaded. |
| `billing.webhookExtensions` | `{ stripe?: string; polar?: string }` | absent | No | Paths (from the project root) of the modules that extend core's billing webhooks. `nextspark prepare` imports each one statically into the generated webhook route: `stripe` must export `stripeWebhookExtensions`, `polar` must export `polarWebhookExtensions`. |
| `sitemap` | `{ enabled?: boolean; urls?: string[]; exclude?: string[] }` | `enabled: true` | No | `/sitemap.xml` and the `Sitemap:` line of `/robots.txt`. `urls` adds paths from the app root, `exclude` removes exact paths or prefixes ending in `*`; `enabled: false` serves no sitemap. `nextspark prepare` writes them into the generated sitemap route. See [SEO guide](../23-search-engine-optimization/01-guide.md). |

No compiler-read field is required because the root-first defaults are complete. The file itself is required so root discovery is deterministic and invalid configuration can fail before generation.

Plugin names are logical local identifiers. For example, `plugins: ['analytics']` enables `<projectRoot>/plugins/analytics`; `plugins: ['plugins/analytics']`, absolute paths (including Windows paths with either slash style), traversal, and duplicate names are invalid. Packaged plugins and their identities are a later plugin-contract concern and are not represented by this local-plugin list.

`project`, `project.root`, `project.activeProject`, and equivalent selector fields are unsupported. Configuration cannot point outside its own directory.

### Fields retained but not read by the root-first compiler

| Field | Type | Default | Required | Ownership |
| --- | --- | --- | --- | --- |
| `template` | `{ name: string; version: string }` | absent | No | Informational scaffold origin only; it never triggers synchronization or updates. Both nested fields are required when present. |
| `database` | `{ provider: 'postgres' \| 'mysql' \| 'sqlite'; runMigrations?: boolean }` | absent | No | Runtime/tooling configuration outside source discovery. |
| `auth` | `{ providers: ('email' \| 'google')[]; requireEmailVerification?: boolean }` | absent | No | Runtime authentication configuration outside source discovery. |
| `app` | `{ name?: string; description?: string }` | absent | No | Runtime application metadata outside source discovery. |

This slice adds the contract type and validator only. It deliberately does not change the beta.192 regex config loader; slice B replaces compiler consumption.

### Packaged plugins

This section supersedes the local-only wording above when a project consumes a published plugin.

- A local plugin is enabled by its directory name, for example `plugins: ['analytics']`, and resolves to `<projectRoot>/plugins/analytics` exactly as before.
- A packaged plugin is enabled by its scoped npm package name, for example `plugins: ['@nextsparkjs/plugin-langchain']`. The same package must be declared in the project's `dependencies`, `devDependencies`, or `optionalDependencies`.
- The compiler resolves that package with Node dependency resolution anchored at `<projectRoot>/package.json`. It never scans `node_modules`, a workspace, or sibling directories for packages whose names look like plugins.
- A packaged plugin's `package.json` must declare `nextspark.type: 'plugin'` and a directory-safe logical `nextspark.name`. Registry keys and route identities use that logical name; generated imports use the configured package name and its exported source paths.
- If `<projectRoot>/plugins/<nextspark.name>/plugin.config.ts` exists, that local plugin shadows the packaged plugin. The package declaration is still resolved and validated so a stale or missing dependency cannot be hidden accidentally.
- If an enabled package is undeclared, not installed, not resolvable from the project, or lacks valid NextSpark plugin metadata, compilation fails before generation with an actionable diagnostic naming the package and directing the project to declare it and run `pnpm install`.

Local and packaged plugins expose the same registry contribution surface. This rule changes source discovery only; packaged-plugin migration ownership remains deferred as described under open questions.

### Removal of active-theme selection

`NEXT_PUBLIC_ACTIVE_THEME` is not part of the root-first contract. The compiler, runtime, CLI, database tooling, generated environment files, tests, and documentation must stop reading, writing, forwarding, or requiring it. The project root is the former active theme's replacement: project source is read directly from that root. The one-shot migration owns its legacy parsing privately and removes the old field; the shared root-first config type does not expose it.

### Tooling and scaffold configuration

Root-first paths are a repository and scaffolding contract, not only a compiler concern. The project templates copied by `create-nextspark-app` must emit root-first aliases and workspace globs: `packages/core/templates/tsconfig.json` must not map through `contents/themes/*` or `contents/plugins/*`, and `packages/core/templates/pnpm-workspace.yaml` must not create those legacy workspaces. The repository development host must follow the same rule, so the legacy mappings and includes in `apps/dev/tsconfig.json` are part of the scaffolding-and-repository-tooling cutover.

These files must change atomically with scaffold generation. Otherwise a newly created project, or the repository's reference development project, would reintroduce the old layout even after compiler discovery becomes root-first.

## Project-root recognition

Commands recognize exactly one project root; they never select among sibling projects.

1. There is no `--project` flag, active-project environment variable, or config selector.
2. A command searches upward from its working directory for the nearest `nextspark.config.ts`.
3. The directory containing that file is the project, host, config, and source root. Search stops there and never inspects sibling applications.
4. The compiler reads `<projectRoot>/package.json` and requires a non-empty `next` entry in `dependencies` or `devDependencies`. A `next.config.*` file is optional and is never a root-selection signal. A root with the dependency but no `next.config.*` is valid; a directory with `next.config.*` but no declared `next` dependency is rejected with an actionable error.

To host several projects in one repository, give each project its own root and `nextspark.config.ts`, then invoke commands from that root or one of its descendants.

## Reserved project-root names

Project-template source may not provide these names at the project root:

| Reserved name | Owner and replacement |
| --- | --- |
| `middleware.*` | Reserved by Next.js. A migrated theme middleware hook moves to `config/hooks/proxy.ts` and is composed by the framework request entry under `src/`. |
| `proxy.*` | Reserved for the Next.js/framework request entry under `src/`. Project request behavior belongs in `config/hooks/proxy.ts`. |
| `instrumentation.*` | Reserved for the Next.js/framework instrumentation entry under `src/` (next to `src/app`, the only place `next build` takes it from). Project instrumentation behavior belongs in `config/hooks/instrumentation.ts`. |
| `app/` | Must not coexist with generated `src/app/`. Route source belongs in `templates/` or `api/`. |
| `pages/` | Unsupported Pages Router root. Route source belongs in `templates/` or `api/`. |
| `src/` | Reserved for generated host integration, beginning with `src/app/`. Project modules use the named root directories. |
| `next.config.*` | Single host integration file. Template copies are not project source; migration must preserve and report existing host customizations for explicit integration. |

## Migration source extraction

The named directories in the layout are recognized project source roots. In particular, `services/`, `hooks/`, `scripts/`, `docs/`, and `about/` are recognized alongside the original named roots.

The migration is intentionally not a fixed-root allowlist: it moves every top-level theme directory and file to the same path under the project root, including a project-specific directory that is not named above. The exceptions are only the reserved project-root names in the table above. The explicit reserved-name mapping is:

- `middleware.*` and `proxy.*` move to `config/hooks/proxy.*`; the migrated module must export the named `proxyHook` hook.
- `instrumentation.*` moves to `config/hooks/instrumentation.*`.
- `app/`, `pages/`, `src/`, and `next.config.*` are reported and are never copied directly to the project root.

### Legacy generated `app/` host

The former root `app/` host (and the `src/app` that `sync:app` and the wizard wrote after it) is generated output, not root-first source: since 0.1.0-beta.192 `src/app` is generated by `nextspark prepare` and git-ignored, and `nextspark sync:app` no longer exists. Migration converts a committed app tree ([full guide](../17-updates/06-upgrade-0x-projects.md)):

- A file proven to be untouched output of core is removed, because the generator emits it again. The proof is an intact generated tag, a sync-state hash, the registry's `(templates)` output, a byte match with the templates of the core version the project used before (found in git history or lockfiles, and fetched once with a timeout), or being exactly the file the generator emits for that route.
- A wrapper that only looks a project template up at run time is removed: the project's `templates/` file at that path is a static override now.
- A file the project changed, at a path core has a route for, becomes an override: `templates/<path>` for pages, layouts and the like, and for a core Route Handler under `api/v1/**` too. The report shows each with a diff against the version it replaces.
- A file the project added moves to `templates/<path>`, or, for a Route Handler under `api/`, to `api/<path without the api/ prefix>`. A project route inside `/api/v1/**` or `/api/plugins/**` (namespaces core owns) is not placed: the generator would refuse it.
- Anything else stops the migration **before it writes**, with the file and the reason: a file of the app root that is not a route (`globals.css`, a binary file such as `logo.png`; the static metadata files `favicon.ico`, `icon.*`, `apple-icon.*`, `opengraph-image.*` and `twitter-image.*` move to `public/`), a source the generator cannot use as a facade (segment config it cannot read statically), an import of a file that is not kept, a destination that already exists, a wrapper that mixes a run-time template lookup with its own code.
- Relative imports of every moved file are rewritten to keep pointing at the same file. `billing.webhookExtensions` in `nextspark.config.ts` names a project's `lib/billing/<provider>-webhook-extensions` module, which core's webhook route used to load itself.
- The report lists the project URLs that change: core's dispatchers under `/api/v1/theme/**` and `/api/v1/plugin/**` are gone; the project's `api/` is served at `/api/<path>` and a plugin's at `/api/plugins/<plugin>/<path>`.

After converting, migration writes `src/proxy.ts` from core's template when the project has none (Next loads the request proxy from `src/` once `src/app` exists), adds `.nextspark/` and `src/app/` to `.gitignore`, and runs `nextspark prepare` to generate the host; a failure stops it and prints the rollback command. `--no-prepare` skips that last step.

Migration creates `nextspark.config.ts` only when it is absent. Its plugin list retains required local plugins that exist under `plugins/` and required packaged plugins declared by the project. If a legacy theme config declares plugins dynamically rather than as string literals, migration warns that the generated list may be incomplete. A theme `.env.example` moves to the project root only if no root example exists; differing root and theme examples are reported and never merged. Plugin `.env.example` files stay with their plugins.

Before writing, the migration reports reserved-name exceptions and its move plan. It stops without changing the tree if a destination already exists with different bytes; byte-identical source/destination pairs are verified and deduplicated. It must never delete a source it has not recognized as owned by the migration.

## Precedence and ownership

The source precedence is:

```text
core defaults < project source < generated output
```

- **Core defaults** are replaceable framework inputs from the installed core version.
- **Project source** is the checked-in root-first tree. It wins over replaceable core presentation defaults and is never overwritten by framework updates.
- **Generated output** is the deterministic materialization of the resolved core and project inputs. Runtime imports consume this output, so it has final operational precedence; it is not an independent customization layer.

This ordering does not authorize replacing migration history, authentication invariants, permission enforcement, or protected framework routes. Those collisions must fail with diagnostics or follow a separately documented composition rule.

The framework may create, replace, and remove only manifest-owned files under:

- `<projectRoot>/src/app/`
- `<projectRoot>/.nextspark/registries/`

Everything else is source or host configuration. The compiler must not overwrite it. A migration may move or rewrite project files only as an explicit user-invoked operation with its report, cleanliness check, and rollback guarantees.

## Install-once templates

`create-nextspark-app --theme <name>` extracts a template into the root-first source tree once. The extracted files immediately become project source. Upgrading NextSpark does not compare, merge, or restore them from the original template. `template.name` and `template.version` are provenance for documentation and upgrade guidance only: `template.version` is the version the project was created with, `update-core` does not change it, and the installed version is the one of `@nextsparkjs/core` in `package.json`.

The repository's `blog`, `crm`, and `productivity` trees move from runnable workspace themes to the core-owned catalog at `packages/core/templates/projects/<name>/`. They are payloads, not compiler inputs or independently selected projects.

Their test suites have this explicit fate:

- The blog Jest tests and all blog, CRM, and productivity Cypress behavior suites are kept with their template payloads.
- CI extracts each template into a clean temporary project root and runs the retained suite against that generated root-first project. No suite runs by selecting a theme inside `apps/dev`.
- Theme-selection harnesses and empty suite scaffolding are retired: `NEXT_PUBLIC_ACTIVE_THEME`, the `test:theme` selector, `jest-theme.mjs`, theme-path Cypress selection, and CRM/productivity Jest config/setup trees that contain no tests do not survive merely to preserve the old package shape.
- Tests of the default product run against `apps/dev`, which becomes a root-first project rather than a host that selects a workspace theme.

Runtime product packages are deferred. In particular, this contract does not decide whether a plugin or future product package may own database migrations.

## Out of scope and full platform picture

This source contract covers the always-present web host. It intentionally does not define the source contracts for:

- `mobile/` and Expo Router;
- `desktop/` and Tauri;
- project-authored `mcp/` tools and their authenticated transport.

Those surfaces must not force another web-source move. See [issue #203, “Full platform picture (later releases, not a 1.0 commitment)”](https://github.com/NextSpark-js/nextspark/issues/203#full-platform-picture-later-releases-not-a-10-commitment) for the intended sibling `mobile/`, `desktop/`, `mcp/`, and portable `packages/` layout. Until the platform-contracts work lands, none of those directories is a beta.192 compiler input.

## Open questions for later slices

1. **Request-hook export contract:** the legacy theme hook can export a named `middleware` or a default function. Recommendation: define one named `proxyHook` export in `config/hooks/proxy.ts` and make the migration produce a diagnostic when it cannot rewrite the old shape safely.
2. **Packaged plugin migrations:** presentation precedence cannot decide migration ownership or history. Recommendation: defer packaged plugin migrations until logical plugin identity, ordering, uninstall behavior, and database history retention are specified.
3. **Host integration composition:** which explicit adapter or composition API should connect preserved, user-owned `next.config.*`, `proxy.*`, and `instrumentation.*` custom logic to framework behavior? Recommendation: decide this from the Next conformance/adoption result; do not make the migration infer custom logic.
