# Support matrix

> **Status:** the "Supported for 1.0" column records the 1.0 decisions (issue [#204](https://github.com/NextSpark-js/nextspark/issues/204), G0). The "Tested in CI today" column describes the workflows in `.github/workflows` at `0.1.0-beta.197`. Where the two differ, the row says so.

A version outside this table is not supported. "Tested" means a CI job installs or runs that version; "supported" is the promise. The two are the same unless the row states otherwise.

## Runtime and framework

| Axis | Supported for 1.0 | Tested in CI today |
| --- | --- | --- |
| Node.js | 22.14 and later 22.x, and 24.x. `engines.node` is `>=22.14.0`. | 22.14.0 and 24 (unit and package suites, template builds). |
| Next.js | `~16.4.5`. This is the peer range of `@nextsparkjs/core`, and the generated host refuses 16.4.4 and earlier, and 16.3.x. | The version pinned by the repository, 16.4.5. |
| React | `^19.2.0` | 19.2.4. |
| Better Auth | `~1.7.27`, the 1.7 line (issue [#225](https://github.com/NextSpark-js/nextspark/issues/225)). Core, a generated project and `create-nextspark-app` declare the same range. A generated project also pins `@better-fetch/fetch` to the exact version Better Auth pins; core itself lists it only in `devDependencies`. A project does not choose another line: core's migrations and the auth schema check of `db:migrate` follow this line's tables. | The version the repository's lockfile resolves, 1.7.30, compiled by the template builds. Core's Jest suites mock Better Auth. Core's `node:test` suites (`tests.yml`, suite `core`) run the real library and core's real auth routes against a throwaway PostgreSQL 16: password, one-time code, sign-in link and invitation sign-up, the Google callback with Google's token exchange stubbed, and the OAuth authorization of MCP browser sign-in. No CI job signs in through a real external provider, and none connects a real MCP client. |
| Bundler | Turbopack. Webpack is deferred. | Project builds use the default bundler. The host conformance build also builds its fixture with webpack, which is not a support promise. |
| Operating system | Linux x64 and macOS arm64. Windows is not supported. Linux arm64 is untested. | `ubuntu-24.04`, and macOS arm64 (`macos-latest`): the `macos` job of `generated-projects-macos.yml` (its own workflow, so a macOS runner that never starts does not mark *Generated projects*) creates the starter from the packed packages, builds it, serves it and requests `/login` and `/`, with PostgreSQL 17 from Homebrew. Every release candidate also gets the same check by hand. |

A new minor of Next.js may be adopted in a minor of NextSpark if it does not break the public API. It ships with an upgrade note, a re-verified export table and a passing conformance suite. A new major of Next.js or React is a NextSpark major. See [Stability and versioning policy](./03-versioning-policy.md).

## Package managers

These apply to a **generated project**. The framework repository itself is pinned to pnpm 9 (`packageManager` in the root `package.json`), which is for contributing only.

| Package manager | Supported for 1.0 | Tested in CI today |
| --- | --- | --- |
| pnpm 10 | 10.34.6 and later 10.x | 10.34.6 on Node 22.14.0. |
| pnpm 11 | Yes | 11.28.4 on Node 24. |
| pnpm 12 | Yes | 12.9.1 on Node 24. |
| pnpm 12 on Node 22.x | Only with an updated Corepack or a standalone pnpm. The Corepack bundled with Node 22.x cannot install pnpm 12. | No. |
| pnpm 9 | Contributing to the framework repository only. | Yes, as the repository's own package manager. |
| npm, yarn, bun | Not supported. | No. |

The floor is 10.34.6 because pnpm 10.16 fails on a warm store cache with `ERR_PNPM_MISSING_TIME`. The pnpm cells are the matrix of the `pnpm` job in `generated-projects.yml`, which creates a project with each version and fails if a different pnpm ran.

## Database

| Axis | Supported for 1.0 | Tested in CI today |
| --- | --- | --- |
| PostgreSQL | Standard PostgreSQL 15, 16, 17 and 18, with the [written requirements](./04-postgresql-requirements.md). | 15 for every build. 15, 16, 17 and 18 for the migrations of every template, core migrations included: PostgreSQL 18 is verified in CI by `theme-migrations.yml` (`verify`) and by `generated-projects.yml` (`migrate`, which also migrates each created project on 16, 17 and 18). |
| Neon, Supabase, Amazon RDS | **Not verified.** They may work if they meet the requirements. None is tested for 1.0 and none is promised. | No. |

## Deployment

| Axis | Supported for 1.0 | Tested in CI today |
| --- | --- | --- |
| `next start` | Stable. | Yes. |
| Standalone output | Stable if a Linux CI job for it exists before the release candidate. Otherwise experimental. | Job added (`standalone`, `scripts/deploy/verify-standalone.sh`, Linux, Node 24, PostgreSQL 16); it checks standalone output on every push to `main`. |
| Behind a TLS reverse proxy | Stable with the documented settings: `NEXTSPARK_CLIENT_IP_SOURCE` and `NEXTSPARK_TRUSTED_PROXY_HOPS` (see [Client address](../14-deployment/10-client-address.md)), and a proxy that sets `X-Forwarded-Proto`. The `X-Forwarded-Proto` requirement is not documented in a guide yet. | Partly, once the `standalone` job has run: it checks standalone output behind a Node TLS proxy that sends `X-Forwarded-Proto: https` and asserts the https redirect and the Secure cookies; `next start` behind a proxy is not checked. |
| Docker | No separate promise. A container running standalone output is standalone output. | No. |
| Vercel | Experimental. | No. |
| Legacy ISR (`cacheComponents` off) | Supported, not the default. | Yes, the `legacy-isr` job. |

## Mobile

| Axis | Supported for 1.0 | Tested in CI today |
| --- | --- | --- |
| Expo and React Native | Expo SDK 58 with React Native 0.88, and only in the web and mobile profile. Stable if a real sign-in from the app passes in an iOS or Android simulator before the release candidate; otherwise experimental. | `mobile.yml` checks the import boundary, the generated contracts, and type-checks and tests `apps/mobile` (Expo `~58.0.14`, React Native 0.88.1). It does not sign in from a simulator. |

The `@nextsparkjs/mobile` package declares wider peer ranges (`expo >=55.0.0`, `react-native >=0.83.0`, `react ^19.2.0`, the versions of Expo SDK 55). `@nextsparkjs/ui` asks for `react ^19.2.0` and `react-native >=0.83.0` (optional), like mobile. Projects generated by `create-nextspark-app` and `apps/mobile` use the SDK 58 and React Native 0.88 pair, which is the only one tested here; the wider ranges still accept SDK 55 and later.

## What the matrix does not promise

- A version listed as supported but not tested has no CI evidence; report a failure as a bug.
- Experimental surfaces in [Stability](./01-stability.md) are outside the matrix.
