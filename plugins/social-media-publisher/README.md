# @nextsparkjs/plugin-social-media-publisher

Publish to Instagram Business accounts and Facebook Pages from a NextSpark project, with OAuth connection, encrypted token storage, token refresh and an audit log. It is entity-agnostic: your project supplies an adapter that says which of its entities uses a connected account.

> **Stability: experimental.** The first-party plugins are not part of the stable 1.0 surface and may change in a minor release without a deprecation period. See [Stability](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/22-stability-and-support/01-stability.md).

## What it provides

| Piece | Where |
| --- | --- |
| OAuth connection | `GET /api/plugins/social-media-publisher/social/connect` starts it, `.../social/connect/callback` finishes it (Facebook Login, API `v21.0`) |
| Accounts | `GET .../social/accounts`, `POST .../social/assign`, `.../social/disconnect` |
| Publishing | `POST .../social/publish` |
| Audit log | The `audit-logs` entity (`/api/v1/audit-logs`), stored in `social_audit_logs` |
| Adapter | `SocialPlatformAdapter` and `registerSocialPlatformAdapter` in `lib/adapter` |
| Tables | `social_accounts` and `social_audit_logs`, with row-level security |

Routes accept a session or an API key with the `social:read` or `social:write` scope. Each route has a `docs.md` beside it.

## Installation

1. Add it to your project as a local plugin:

   ```bash
   pnpm exec nextspark add:plugin @nextsparkjs/plugin-social-media-publisher
   ```

   The command copies the plugin into `plugins/social-media-publisher/` (it is part of your project and your Git history), lists `'social-media-publisher'` in `plugins` in `nextspark.config.ts`, and adds the plugin's dependencies to your `package.json`; run `pnpm install` afterwards. Do not install it with `pnpm add`: a plugin installed as a package does not get its migrations run, and `nextspark prepare` and `pnpm db:migrate` stop with an error if it ships them. `add:plugin` is experimental, like the plugins.

2. Create a Facebook app and set its variables in your project's `.env` (the package's `.env.example` is the template):

   | Variable | Purpose |
   | --- | --- |
   | `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET` | The Facebook app. `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` are read as aliases |
   | `OAUTH_ENCRYPTION_KEY` | 32 bytes, base64-encoded, that encrypt the stored tokens: `openssl rand -base64 32` |
   | `CRON_SECRET` | Read by the plugin for scheduled publishing requests; no route of the plugin uses it yet |

   Register `<your app URL>/api/plugins/social-media-publisher/social/connect/callback` as a valid OAuth redirect URI in the Facebook app. The [installation guide](./docs/01-getting-started/02-installation.md) walks through the Facebook app and its permissions.

3. Run `pnpm db:migrate`; if your app connects as `nextspark_app`, run it as the tables' owner (`MIGRATE_DATABASE_URL`). `GET /api/v1/audit-logs` checks the permissions `audit-logs.list` and `audit-logs.read`, which only your project's `config/permissions.config.ts` declares: add them under `entities` with the roles that may read the logs (see the [core changelog](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/CHANGELOG.md), 0.1.0-beta.203).

4. Write the adapter and register it from the `register()` of your `src/instrumentation.ts`, after core's: [Adapter integration](./docs/03-advanced-usage/04-adapter-integration.md). The adapter says which of your entities uses each account (access, assignments, the entities shown next to an account, where a published post is recorded); the plugin's routes query only its own tables.

## Without an adapter

Until the project registers an adapter, `connect`, `disconnect`, the audit log and `GET .../social/accounts` without `entityId` (the user's connected accounts) work. `GET .../social/accounts?entityId=...`, `assign` and `publish` answer `501` with `code: "SOCIAL_ADAPTER_NOT_REGISTERED"` and a link to the adapter guide, and the OAuth callback's popup shows that the adapter is missing.

## Requirements

- `@nextsparkjs/core` `>=0.1.0-beta.199`, with Next.js `~16.4.5` and React `^19.2.0`
- Peer dependencies: `lucide-react` `^0.539.0` and `zod` `^4.6.6`
- Node.js 22.x (22.14.0 or later) or 24.x
- Standard PostgreSQL 15 to 18 (see the [support matrix](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/22-stability-and-support/02-support-matrix.md))
- A Facebook developer account and app; for Instagram, an Instagram Business account linked to a Facebook Page

## Documentation

- [Introduction](./docs/01-getting-started/01-introduction.md), [installation](./docs/01-getting-started/02-installation.md) and [configuration](./docs/01-getting-started/03-configuration.md)
- [OAuth integration](./docs/02-core-features/01-oauth-integration.md), [publishing](./docs/02-core-features/02-publishing.md), [token management](./docs/02-core-features/03-token-management.md) and [audit logging](./docs/02-core-features/04-audit-logging.md)
- [Adapter integration](./docs/03-advanced-usage/04-adapter-integration.md), [provider APIs](./docs/03-advanced-usage/01-provider-apis.md) and [custom integrations](./docs/03-advanced-usage/02-custom-integrations.md)
- [Plugin system](https://www.nextspark.dev/docs/plugin-system/introduction) in the NextSpark documentation

## License

MIT
