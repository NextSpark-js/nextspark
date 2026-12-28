# MCP Browser Sign-in (OAuth 2.1)

> **Experimental:** MCP browser sign-in is opt-in and not part of the stable 1.0 surface. It may change without a
> deprecation period. See [Known limits](#known-limits).

**OAuth 2.1 authorization server • One team per connection • Consent as the authority • Connected applications**

---

## Table of Contents

- [Overview](#overview)
- [API key or browser sign-in?](#api-key-or-browser-sign-in)
- [Turning it on](#turning-it-on)
- [Production gate](#production-gate)
- [What the host serves](#what-the-host-serves)
- [The flow a user sees](#the-flow-a-user-sees)
- [The model](#the-model)
- [Multi-tenant logic: one team per connection](#multi-tenant-logic-one-team-per-connection)
- [Permissions](#permissions)
- [Connected applications](#connected-applications)
- [Which applications may connect](#which-applications-may-connect)
- [Security model](#security-model)
- [Internal API](#internal-api)
- [Testing](#testing)
- [Known limits](#known-limits)
- [Related documentation](#related-documentation)

---

## Overview

The [MCP server](../05-api/20-mcp-server.md) at `/api/mcp` exposes the project's entities as tools for an LLM client.
Out of the box it takes an API key. With MCP browser sign-in turned on, the app is also the **OAuth 2.1 authorization
server of its own MCP endpoint**: a client such as Claude or ChatGPT connects by sending the user to the app in a
browser, where the user signs in, chooses a team and approves the permissions. No API key is created or copied.

This is not the same thing as [OAuth providers](./03-oauth-providers.md). There the app is an OAuth *client* of
Google, GitHub, Microsoft or Apple, and the result is a browser session. Here the app is the authorization server
and the resource server, the client is an MCP application, and the result is an access token that is accepted at
`/api/mcp` and nowhere else.

Use it when the MCP client is an application a user connects from its own interface (a hosted assistant, a desktop
or mobile app) and the user should decide, per team, what it may do. Keep using an API key for a script, a server
integration or any client that cannot open a browser.

---

## API key or browser sign-in?

Both credentials are accepted at `/api/mcp` when the feature is on, never both in one request. They use the same
scope vocabulary (`<entity>:read|write|delete`) and the same entity handlers, and they differ in the following:

| | API key | Browser sign-in (OAuth) |
|---|---|---|
| **Where it is accepted** | `/api/v1/*` and `/api/mcp` | `/api/mcp` only |
| **Team binding** | Not bound to a team. Each request names one with `x-team-id`, or falls back to the user's default team | Bound to one team, chosen when the application is authorized. `x-team-id` cannot change it |
| **Expiry** | None by default; `expiresAt` is optional when the key is created | Access token: 10 minutes. The connection lasts while its refresh token is renewed |
| **Who can create one** | A signed-in user, in Settings > API Keys, with scopes the user's role allows | A signed-in user, by approving the application on the consent screen, with scopes the role allows in the chosen team |
| **What it may do over time** | The scopes it was created with | The consent, read on every request and cut down to what the role allows at that moment |
| **Revocation** | The user revokes the key. Another instance that has the key in its 5-minute cache can accept it until the entry expires | Disconnect in Settings > Security, a changed password, a suspension, and the events listed in [What ends a connection](#what-ends-a-connection). Refused on the next request on every instance |
| **Rate limit** | Tier `credential`: 1000 charges per minute per key | Tier `credential`: 1000 charges per minute per application and user |
| **Secret handling** | A long-lived secret the user copies into the client's configuration | Nothing is copied; the client holds short-lived tokens it obtained itself |
| **Audit** | `api_audit_log` rows carry `apiKeyId` | `apiKeyId` is null; the row carries `credential: 'oauth'`, the client id and the token id |

The two models are not unified. In particular an API key still acts in whichever team a request
names, and a connection never does.

---

## Turning it on

1. Opt in at build time, in `nextspark.config.ts`:

   ```ts
   import { defineConfig } from '@nextsparkjs/core/lib/config'

   export default defineConfig({
     features: { mcpOAuth: true },
   })
   ```

   The default is `false`. `nextspark prepare` generates the routes of the feature only when it is `true`; without
   it the host has none of them, the authorization server is not registered, and `/api/mcp` takes an API key only.

   With it on, `nextspark prepare` also reads a few values from the source of the entity configs and of the
   `entities/<slug>/mcp.ts` files, and they have to be literals: see
   [Where the list comes from](#where-the-list-comes-from). A value it cannot read stops the build and names the file.

2. Apply the migrations. `migrations/052_oauth_provider.sql` adds the tables and the database rules described in
   [Security model](#security-model). The tables exist whether or not the feature is on, and the app neither reads
   nor writes them while it is off. Three triggers on existing tables run in every project all the same: a changed
   password or a suspension records one row in `oauthRevocation`, and a member removed from a team deletes that
   member's consents for it (there are none while the feature is off).

3. Make sure the MCP endpoint itself is on: `MCP_ENABLED=true` in production (in development it is on unless
   `MCP_ENABLED=false`).

4. Check the two URLs the feature is built from: `NEXT_PUBLIC_APP_URL` (the MCP resource) and `BETTER_AUTH_URL`
   (the issuer). See [Resource and issuer](#resource-and-issuer).

Runtime switch: `MCP_OAUTH_ENABLED=false` turns browser sign-in off without a build. The OAuth pages then answer
`404`, the internal APIs answer `404`, the plugins are not registered, and `/api/mcp` goes back to API keys only.

The two functions that decide this are in `lib/mcp/oauth/config.ts`: `isMcpOAuthBuilt()` (the build flag) and
`isMcpOAuthEnabled()` (the build flag, `MCP_OAUTH_ENABLED`, `MCP_ENABLED` and, in production, the Redis half of the
[production gate](#production-gate) together).

Before going to production read
[Security Best Practices: MCP browser sign-in](./07-security-best-practices.md#mcp-browser-sign-in). The framework
checks two of those settings for you, Redis and the database role (the production gate, next). It checks none of
the others.

---

## Production gate

In production (`NODE_ENV=production`) browser sign-in has two conditions it does not run without. Both are
conditions the framework tolerates, with a warning, for sessions and API keys. They are not tolerated here by
default because a connection is an agent that makes many calls on its own, and any user can create one without an
administrator.

| Risk name | Condition | What the gate does |
|---|---|---|
| `no-shared-rate-limit` | Redis is not configured (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, both). Every instance counts its own limits, so the real limit of a connection is the nominal one times the number of instances | Sign-in does not start. The deployment behaves as with `MCP_OAUTH_ENABLED=false`: no authorization server, the OAuth pages and internal APIs answer `404`, and `/api/mcp` takes API keys only |
| `rls-not-enforced` | The role `DATABASE_URL` connects as skips row-level security: it owns the tables, is a superuser or has `BYPASSRLS`. A check missed in the code is then not contained by the database | No OAuth request is served. Every endpoint of the authorization server under the auth route and the discovery documents answer `503` (`temporarily_unavailable`). The OAuth path of `/api/mcp` answers `503` with no challenge |

A deployment that knows about a condition and accepts it names it:

```bash
MCP_OAUTH_ACCEPT_RISKS=no-shared-rate-limit,rls-not-enforced
```

- The names are separated by commas or spaces. Each one accepts that condition and no other.
- A value that is not one of the two names, such as `true`, accepts nothing. It is logged once and ignored.
- With a risk accepted the server logs, once, what it is running without.
- Outside production nothing changes: there is no gate in development or in tests.

Details of the database half (`lib/mcp/oauth/production-gate.ts`):

- Whether the role skips RLS is read from the catalogs, with the query `nextspark doctor` and the start warning use
  (`lib/rls-runtime.ts`). It runs on the app pool, the connection the requests themselves use.
- A database with no table under row-level security has not been migrated and is refused too.
- The verdict is kept for a minute and then read again, so a role that changes while the process lives
  (`ALTER ROLE ... BYPASSRLS`, a table given another owner, or the fix of either) is seen without a restart. A
  failure to read the catalogs is not kept: that request is refused and the next one asks again.
- `/oauth2/revoke` and `/oauth2/delete-consent` are still served while the gate refuses. They only take access
  away.
- Both halves are evaluated at server start (`instrumentation`), so the log line that says what is refused, and
  how to fix or accept it, appears then and not on the first OAuth request. The client is told only that sign-in
  is not available on the server.

A project that turns the feature on and connects as the owner of the tables, which is the default setup until the
`nextspark_app` cutover, therefore needs the cutover
([RLS policies: runtime role and cutover](../10-backend/03-rls-policies.md)) or `rls-not-enforced` in the variable. A project created with 0.1.0-beta.213 or later does not start in production as the owner without `NEXTSPARK_ALLOW_RLS_BYPASS=true`.

---

## What the host serves

| URL | What it is |
|---|---|
| `/.well-known/oauth-protected-resource/api/mcp` | The resource's metadata (RFC 9728). The `401` of `/api/mcp` names it in `WWW-Authenticate` |
| `/.well-known/oauth-authorization-server/api/auth`, `/api/auth/.well-known/openid-configuration` | The authorization server's metadata (RFC 8414) |
| `/api/auth/oauth2/authorize`, `/api/auth/oauth2/token`, `/api/auth/oauth2/revoke`, `/api/auth/oauth2/userinfo`, `/api/auth/oauth2/consent`, `/api/auth/oauth2/continue` | Better Auth's OAuth endpoints |
| `/api/auth/jwks` | The public half of the signing keys |
| `/oauth/select-team`, `/oauth/consent` | The team picker and the consent screen (`routes/(auth)/oauth/`) |
| `/api/internal/oauth-team`, `/api/internal/oauth-connections` | The APIs behind those two pages and the settings card. Session only. See [Internal API](#internal-api) |

`packages/core/src/routes/manifest.json` lists the routes core adds, and the registry build
(`OPT_IN_CORE_ROUTES.mcpOAuth` in `scripts/build/registry/host/features.mjs`) leaves them out unless the feature is
on. `oauth` and `.well-known` are reserved slugs, so a project's content cannot take those paths.

Under a Next.js `basePath` the discovery documents are served inside it, and the challenge of `/api/mcp` points
there.

---

## The flow a user sees

1. **The user adds the server in the application**, giving it the URL of `/api/mcp`. The application calls it with
   no credential and gets a `401` whose `WWW-Authenticate` header names the resource metadata and the scopes to ask
   for. From the metadata it finds the authorization server.
2. **Sign in.** The application opens the app's authorization endpoint in a browser. A user with no session lands on
   the login page and signs in with any method the project offers. After a password or a one-time code the
   authorization goes on from that page; after Google or a sign-in link, which come back somewhere else, the browser
   is sent to the authorization endpoint again with the application's original request (`useAuth`,
   `lib/mcp/oauth/sign-in-continuation.ts`). Nothing is trusted from that URL: the server validates the request from
   scratch.
3. **Team picker.** A user who belongs to several teams chooses one on `/oauth/select-team`. A user in one team does
   not see this step. A user in no team cannot connect.
4. **Consent.** `/oauth/consent` names the application and its host and lists the permissions, one row per entity
   with read, write and delete. The user ticks what to grant and accepts, or denies.
5. **Connected.** The browser returns to the application, which exchanges its code for tokens and starts calling
   tools. The connection now appears in Settings > Security > Connected applications.

---

## The model

### Plugins

`mcpOAuthPlugins()` (`lib/mcp/oauth/plugins.ts`) adds four Better Auth plugins to `lib/auth.ts`, and none when the
feature is off:

| Plugin | From | Role |
|---|---|---|
| `jwt()` | `better-auth/plugins` | Signs the access tokens. EdDSA keys, stored in the table `jwks` |
| `mcp()` | `@better-auth/mcp` | The OAuth provider, bound to the MCP resource |
| `cimd()` | `@better-auth/cimd` | Lets a client identify itself with a Client ID Metadata Document |
| `consentWithinRolePlugin()` | `lib/mcp/oauth/consent-plugin.ts` | The project's own: holds a consent to the user's role and applies the list of accepted applications |

### Clients

A client identifies itself with a **Client ID Metadata Document**: its client id is an `https` URL where it
publishes its name and redirect URIs. This is how Claude and ChatGPT register. Unauthenticated dynamic client
registration is closed. A client set to skip consent (`skipConsent`) is refused (`refuseConsentSkippingClient`): the
consent is where the user chooses the permissions and the row every refresh token is held to.

### Grants

Authorization code with PKCE (S256), and refresh token. There is no client credentials grant: a token for
`/api/mcp` is always a user's in a team.

### Tokens

- **Access tokens** are JWTs issued for the resource `/api/mcp` and valid for **10 minutes**. They carry the user
  (`sub`), the client (`azp`), the granted scopes, the team (`team_id`) and a revocation number (`rev`).
- **Refresh tokens rotate**: each renewal replaces the token. A replaced token presented again is treated by Better
  Auth as stolen and ends every connection of that client for the user.

### Resource and issuer

- The **resource** is a URL of the app: `NEXT_PUBLIC_APP_URL` plus `/api/mcp` (`mcpResourceUrl()`). Tokens are
  issued for it, and it is the only audience `/api/mcp` accepts.
- The **issuer** is where Better Auth is served: `BETTER_AUTH_URL`, with its own path when it has one, otherwise
  its origin plus `/api/auth` (`mcpOAuthIssuer()`).

The two may be different origins. Both work under a Next.js `basePath`.

### Signing key rotation

The signing key is replaced every 30 days (`SIGNING_KEY_ROTATION_SECONDS`). The key it replaces stays published for
Better Auth's 30-day grace period, far longer than a token it signed can live, so no token fails over a rotation. A
key that was created before rotation was configured has no expiry and does not rotate by itself.

---

## Multi-tenant logic: one team per connection

A connection is **one application acting for one user in one team**: the triple (user, client, team).

- **The team is part of the grant.** It is stored as the consent's `referenceId` and travels in the access token as
  the `team_id` claim. A request cannot change it: the `x-team-id` header of the request to `/api/mcp` is ignored,
  the tools call the entity handlers with the team of the token, and a handler reached with any other team refuses
  the call (`403 TEAM_NOT_IN_CONNECTION`, in `authenticateRequest`). That last check is what holds a tool the
  project wrote: one that passes another team to `api.execute` is refused, even when the user is a member of it.
- **How the team is chosen.** A user in one team gets that team. A user in several picks one on
  `/oauth/select-team` (`lib/mcp/oauth/team-selection.ts`).
- **How the choice is bound.** It is stored per browser session and per authorization request, identified by the
  request's PKCE challenge, so two authorizations open at once in one browser keep their own teams. It is written
  once: choosing a different team for the same authorization is refused with `409 TEAM_ALREADY_CHOSEN`, and the user
  starts again from the application. It is checked against the user's memberships when it is written and again when
  it is read, and it is only valid for 15 minutes.
- **Two teams means two connections.** To use an application in two teams the user connects it twice, once per
  team. Each connection has its own consent, its own permissions and its own entry in the settings card.
- **What is read again on every request.** The resource server (`principalFromClaims` in
  `lib/mcp/oauth/resource-server.ts`) does not trust what the token said ten minutes ago. On each request it reads:
  - the user: a suspended or deleted account is refused;
  - the team and the membership: a deleted team, or a user removed from it, is refused;
  - the list of accepted applications as it is now;
  - the revocations recorded since the token was issued;
  - the consent of the connection;
  - the user's role in the team, to cut the scopes down to what it allows now.

---

## Permissions

### Scopes

The scopes are the entity scopes API keys use: `<entity>:read`, `<entity>:write`, `<entity>:delete`. Wildcards are
never offered or accepted. `offline_access` and the identity scopes (`openid`, `profile`, `email`) are part of
sign-in and are not MCP permissions.

**Two lists: what is accepted and what is active.**

- **Accepted** (`mcpOAuthAcceptedScopes()` in `lib/mcp/oauth/scopes.ts`): every entity scope a team role can hold.
  It is the vocabulary of the authorization server and it does not change when a tool is added or removed. A scope
  that never was in it is refused with `invalid_scope`.
- **Active** (`mcpOAuthResourceScopes()`): of the accepted scopes, the ones some tool of the MCP server needs
  (`mcpToolScopes()` in `lib/mcp/oauth/tool-scopes.ts`). An entity kept out of MCP (`patterns`, by default) and an
  operation an entity's `mcp.ts` excludes have no tool, and so no active scope.

Everything a user or a client sees or gets goes by the active list:

- what the server publishes as `scopes_supported`, in the protected resource metadata and in the authorization
  server metadata (`advertisedMetadata.scopes_supported` of the provider);
- what the `401` challenge asks for and what a step-up challenge names;
- what the consent screen shows (`offered` of `/api/internal/oauth-team`) and lets the user tick (`allowed`);
- what a consent can hold: both endpoints that write one, `/oauth2/consent` and `/oauth2/update-consent`, are cut
  down to it;
- what a token issued for the resource carries (`allowedScopes` of the resource): an access token and the refresh
  token issued with it never hold a scope that is not active.

None of it depends on what a client chooses to request. Claude asks for the scopes of the `401` challenge; ChatGPT
asks for everything in `scopes_supported`, and keeps asking for the list of the day its connector was created;
both are offered the same rows.

### Where the list comes from

The list is generated data. `nextspark prepare` writes `.nextspark/registries/mcp-scopes.ts`:

```ts
export const MCP_SCOPES = {
  apiEntities: ['customers', 'pages', 'patterns', 'posts', 'tasks'],   // the entities the API serves
  toolScopes: ['customers:delete', 'customers:read', /* ... */ 'tasks:read', 'tasks:write'],
}
```

- `toolScopes` is what `mcpToolScopes()` returns: the scopes some tool of the default `/api/mcp` route needs.
- `apiEntities` are the entities a scope can name. With the permissions registry they give the scopes each team
  role holds (`mcpOAuthRoleScopes`), by the rule the scope registry uses for API keys (`entityScopesOfRole` in
  `lib/api/auth/entity-role-scopes.ts`, one implementation for both).
- The module imports nothing. In a project without `features.mcpOAuth` both lists are empty and the project's
  sources are not read.

The generator (`scripts/build/registry/generators/mcp-scopes.mjs`) runs nothing of the project. It parses the
sources and reads literals:

| File | What is read |
|---|---|
| Each entity config (the project's, the plugins' and core's) | `slug`, `enabled`, `access.api` |
| Each `entities/<slug>/mcp.ts` | `exclude`, `excludeOperations`, `extraToolScopes`, and whether it has `extraTools` |

It then applies core's own `lib/mcp/exposure.ts` to those facts, the module the engine uses to decide which
entities and operations get a tool, so there is one implementation of the rules. For hand-written tools the list
takes what the project declares as plain data: `extraToolScopes` next to `extraTools`. No tool factory is run. A
hand-written tool that needs a scope no generated tool uses and no `extraToolScopes` declares cannot be granted it
by any connection; the engine warns about it when it builds the tool. See
[Scopes a tool needs](../05-api/20-mcp-server.md#scopes-a-tool-needs).

**The values have to be literals.** With `features.mcpOAuth` on:

- `slug` is a string literal, `enabled` is `true` or `false`, and `access.api` is `true`, `false` or an object of
  literal booleans (`{ read: true, create: true }`).
- An `mcp.ts` has an `export default` of an object literal: directly, or a `const` of the same file or of a
  relative import. The object does not spread another one.
- `exclude` is `true` or `false`; `excludeOperations` and `extraToolScopes` are literal arrays of strings.
- A value that is a `const` of the same file or of a relative import is followed.

A value the generator cannot read stops the build, with the file and what to write. The lists are an authorization
policy: a guess would publish a permission no tool needs, or hide one a tool does.

**Why data.** The authorization server is configured while `lib/auth` loads, and `lib/auth` is in the module graph
of every route of the app. Read from the registries, the list made auth load the entity registry (the config of
every entity, which core keeps out of the per-entity routes) and the registry of overrides, which evaluates every
`mcp.ts` of the project. With the data, sign-in adds no path from `lib/auth` to the entity registry, the scope
registry or the `mcp.ts` files, and an `mcp.ts` is evaluated by the `/api/mcp` route only, with sign-in on or off.
`tests/node/mcp-oauth-auth-graph.test.ts` holds this.

**Every process reads the same list.** `nextspark worker`, or any other process that builds auth, imports the same
generated module as the app. The authorization server brings the stored policy of the resource to the list each
time it starts (`resourceSeedMode: 'merge'`).

**The route checks the data against the running app.** `/api/mcp` has both registries loaded. When it loads, in a
project built with the feature, it compares the generated lists with what the registries say (`mcpScopeDrift`) and
logs an error that names each difference. A difference is safe in both directions: a scope no tool needs does
nothing, and a tool whose scope is not in the list cannot be called through a connection. It means the registries
are stale (run `nextspark prepare`) or a config is built in a way the generator cannot see.

A project that mounts its own MCP route with other `excludeSlugs`, `defaultOperations` or `utilityTools` exposes
something else than the list says: the default route is the one it follows.

**A declaration is trusted.** A scope left in `extraToolScopes` after its tool is gone is published and offered
again, and nothing warns about it: remove the scope with the tool. A scope no team role can hold (a typo such as
`task:read`) is dropped from the list without a message.

The `401` challenge tells a connecting client to ask for `offline_access` plus every scope of the resource
(`mcpOAuthDefaultScopes`). Asking is not getting: the request carries them all because a consent can only take
scopes away from what was asked.

### When a scope is retired

Excluding an operation later (or an entity) takes its scope out of the active list and leaves it in the accepted
one. Nobody is cut off:

- An application that kept an older list (ChatGPT stores the scopes it discovered with the connector) can still
  authorize. The scope is accepted when asked for and it is not granted: the consent screen does not show it, and
  the token response names the scopes that were granted, as RFC 6749 section 3.3 has it.
- A connection that holds the scope keeps renewing. The token it gets no longer carries it, and neither does the
  refresh token that replaces the old one, so the connection sheds it at its next renewal.
- Connected applications shows a connection with its active permissions only.

The consent of an earlier connection is not rewritten when the list changes: it still names the scope until the
user edits the permissions or connects again. That matters if a tool that needs exactly that scope comes back
later. A connection that never renewed while the scope was retired still has it in its tokens and can use the
tool at once. One that renewed lost it from its tokens, so the tool does not work for it by itself; but since the
consent still names the scope, its next authorization or step-up gets it back without a consent screen.
Retiring a tool is not a revocation.

**To take a permission away for good, the operator runs one command:**

```bash
nextspark mcp:revoke-scope tasks:delete          # reports, changes nothing
nextspark mcp:revoke-scope tasks:delete --yes    # applies it
```

- It removes the scope from every consent that holds it, in every team. The database does the rest for each one
  ([Rules that live in the database](#rules-that-live-in-the-database-migration-052)): the live refresh tokens are
  cut down and the access tokens already issued are refused. A connection left with no entity permission is ended.
- After it, holding the scope again takes a new consent.
- Without `--yes` it reports how many connections hold the scope, how many of them would be ended, and whether a
  tool of the running app still needs it (from the policy the app last stored for the resource).
- It also works on a scope a tool still needs: every connection loses it, and each application asks its user again
  when it needs it.
- It connects with `MIGRATE_DATABASE_URL`, else `DATABASE_SERVICE_URL`, else `DATABASE_URL`. The consents are
  service-only, so it refuses to run with a role that row-level security applies to: that role would see no
  consent and report nothing to do. `--no-env-file` ignores the project's `.env` files.
- It accepts an entity scope only (`<entity>:read`, `:write` or `:delete`), never a wildcard or an identity scope.

Run it after the deployment that retires the tool is the only one serving. The cut is not made automatically at
start: during a rolling deployment an instance of the new version would take the scope away from connections the
instances of the old version still serve the tool to.

The work is the database function `revoke_oauth_scope(text)` of migration 052. Code can call it through
`revokeScopeFromConnections(scope)` (`lib/mcp/oauth/connections.ts`), which checks nobody's role and is behind no
route. Do not give a scope name a wider meaning than it had.

### The consent screen and its defaults

`components/auth/OAuthConsent.tsx` shows one row per entity with read, write and delete.

- **First connection:** read and write come ticked, delete does not (`isPreselectedScope`). Permission to delete is
  always something the user chose.
- **A permission the user's role cannot hold in that team** is shown disabled and cannot be ticked.
- **An application already connected to that team** comes with exactly what it holds ticked and nothing else, so
  accepting the screen as it is takes nothing away and adds nothing.

Only what stays ticked is granted.

### The server-side bound to the role

The browser is not trusted with that decision. `consentWithinRolePlugin` rewrites the scopes of two Better Auth
endpoints before they run:

- `/oauth2/consent`: the granted scopes become *requested* ∩ *ticked by the user* ∩ *active* ∩ *what the role can
  hold in the chosen team*.
- `/oauth2/update-consent`, which lets a signed-in user rewrite the scopes of a consent directly: the same bound,
  for the team of that consent.

Without this, a request written by hand could put a scope the role does not have into the grant. The resource
server would still refuse to act on it, but the grant, the token and the list of connected applications would name a
permission the user never had.

### The consent is the authority

What a connection may do is its consent row, and it is read on every request:

```text
effective scopes = scopes in the token ∩ scopes in the consent
                   then cut down to what the user's role in the team allows now
```

A token therefore counts for what it holds and the consent still has. Narrowing the consent takes effect on the
next request, and a connection with no consent row is refused with `401`, whatever its token says.

### Step-up

A call that needs a scope the connection was not granted is answered `403` before anything runs, with an RFC 6750
`insufficient_scope` challenge. The `scope` of the challenge is the active scopes the connection has plus the
active scopes that are missing (`mcpOAuthStepUpScopes`), so a client that authorizes again with exactly that list
loses nothing that does something. A retired scope the connection still holds is not named. A batch is refused
whole when any of its calls lacks a scope. The refused calls are written to the audit log.

A scope that *was* granted and that the user's role no longer allows is a different case: the call is answered
with a tool error and no challenge, because asking again would not help. The engine refuses it before the tool
runs, for every tool that names the scope (an entity tool, or one that declares it in `meta.requiredScopes`), so a
tool the project wrote that does its work without the API is held to the role too.

A hand-written tool that declares no `meta.requiredScopes` is a third case: it is refused to every connection,
before it runs, with a tool error and no challenge. Nothing says which of the granted permissions it stands for,
so no consent can cover it. `requiredScopes: []` says the tool needs no permission and lets it run.

Which scopes a tool needs comes from `engine.requiredScopesFor(toolName)`; see
[MCP Server: scopes a tool needs](../05-api/20-mcp-server.md#scopes-a-tool-needs).

---

## Connected applications

**Settings > Security > Connected applications** (`components/settings/ConnectedApps.tsx`) is rendered only in a
project built with the feature. It lists the user's connections: application, host, team, permissions per entity,
when it was connected and when it last renewed. A connection is listed while it has a refresh token that is neither
revoked nor expired.

### Edit permissions

Editing **only takes permissions away** (`narrowConnection` in `lib/mcp/oauth/connection-store.ts`,
`PATCH /api/internal/oauth-connections`). The application stays connected with what is left, and what it had been
issued before is refused at once. Keeping nothing is refused with `400 NO_PERMISSION_LEFT`: that is disconnecting.
Giving an application more is done from the application, which opens the consent screen.

### Disconnect

`DELETE /api/internal/oauth-connections` ends the connection at once: its consent and its refresh tokens are
removed, and the access tokens already issued are refused on the next request. To use the application again the
user connects and authorizes it again.

### Managing other members' connections

A connection acts with its user's role in the team, so whoever manages a team's integrations needs to see which
applications reach its data. That is the team permission **`settings.integrations`** (`MANAGE_CONNECTIONS` in
`lib/mcp/oauth/connections.ts`), held by `owner` and `admin` by default.

A member who holds it sees the other members' connections to that team in the same card and **can end them, not
edit them**.

It is a team permission and not a check on a role name because it is decided by `hasTeamPermission`, like every
other team permission: a project's own roles can be given it, and `teams.appRoleBypass` counts. When a manager ends
a connection, the manager's team role and app role are read and locked in the same transaction that ends it
(`disconnectAs`), so a role taken away at that moment is either seen or waits. The answer for a team the caller does
not manage is the same `404` as for a connection that is not there.

---

## Which applications may connect

By default **any application with a valid metadata document can start a sign-in**, and the user decides on the
consent screen, which names the application and its host.

A project that wants to decide itself lists the hosts it accepts in `config/app.config.ts`:

```ts
export const APP_CONFIG_OVERRIDES = {
  mcp: { oauth: { allowedClientHosts: ['claude.ai', 'chatgpt.com'] } },
}
```

`*.example.com` accepts the subdomains of a host. The rule is in `lib/mcp/oauth/allowed-clients.ts`.

**With a list, an application is accepted only when its client id is an `https` URL, with no credentials in it, on
one of the listed hosts.** The list is applied in four places:

1. Before the application's metadata document is fetched.
2. When the application asks for authorization.
3. At `/oauth2/token` and `/oauth2/userinfo`: the request must name at least one client, and every client it names
   must be accepted. Naming an accepted client beside the real one gains nothing.
4. On every request to `/api/mcp`, so a token issued before the list changed stops being accepted.

**Exact semantics of the value:**

| `allowedClientHosts` | Result |
|---|---|
| absent (`undefined`) | Open: every application may connect |
| `[]` | Open: every application may connect |
| a list with at least one usable host | Closed to every application not on a listed host |
| anything else that names no usable host: `null`, a string, `['https//claude.ai']` | **Closed to every application** |

An unusable list closes the server instead of opening it: a typo in a security setting must not mean "anyone". The
unusable entries are logged once (`[mcp:oauth] mcp.oauth.allowedClientHosts has entries that name no host...`). In a
list that mixes usable and unusable entries, the unusable ones are ignored and logged, and only the usable hosts may
connect.

With a list, `/oauth2/userinfo` answers only to JWT access tokens: an opaque token does not say which application it
was issued to.

---

## Security model

Each guarantee, and what enforces it.

| Guarantee | Enforced by |
|---|---|
| A token is accepted only if it was issued by this server, for this resource, and has not expired | `requireMcpAuth` (`@better-auth/mcp`) verifies signature, issuer, audience and expiry in process, in `handleOAuthMcpRequest` |
| The access token is never presented to another route | The MCP endpoint verifies it once and attaches the resulting principal to the request object it builds for each tool (`lib/api/auth/in-process-principal.ts`, a `WeakMap` keyed by object identity). Nothing sent over HTTP can set it |
| A connection acts in one team | The `team_id` claim, set from the consent's `referenceId`; `x-team-id` of the request is not read, and `authenticateRequest` refuses an in-process call for any other team (`TEAM_NOT_IN_CONNECTION`) |
| A connection ends with the membership | The trigger `oauth_end_on_member_removed`: leaving or being removed from a team, and the deletion of the team, delete the consents for it, and with each its connection |
| A connection never holds more than the user's role | `consentWithinRolePlugin` when the consent is written; `validateScopesForUser` on every request |
| A tool runs only for a permission the user granted | The up-front `403` for a scope that was not granted; the engine refuses a hand-written tool that declares no `meta.requiredScopes` to every connection |
| The consent decides what a connection may do | The consent row is read on every request; the database rules below hold every refresh token to it |
| A connection that was ended stays ended, at once, on every instance | The revocation number (`oauthRevocation` and the `rev` claim), and the removal of the consent and the refresh tokens |
| Only accepted applications connect | `allowedClientHosts`, applied in four places |
| A suspended account authorizes nothing and gets no token | Checked at authorization (read from the database, since the session's copy of the user can be older than the suspension), at every token issuance and on every request; a suspension also ends every connection of the user |
| The authorization server's tables are not readable through a user's database role | Service-only RLS policies on every OAuth table |
| What one connection may send is limited | The `credential` rate limit tier, shared between instances only with Redis configured. In production sign-in does not start without Redis unless the deployment accepts it ([production gate](#production-gate)) |
| Row-level security is behind every query a connection causes | In production no OAuth request is served while the role of `DATABASE_URL` skips RLS, unless the deployment accepts it ([production gate](#production-gate)) |
| What an application did, and what it was refused for lack of a permission, is recorded | `api_audit_log`, best effort: a call rejected before its handler for malformed arguments leaves no row, and a failed audit write does not stop the call |

### Rules that live in the database (migration 052)

These rules are **triggers**, not application code, because Better Auth changes these rows from several endpoints
and in separate statements. A rule written in the app would hold only for the paths the app wrote; a trigger holds
for every path, Better Auth's own endpoints included, and on every instance.

| Trigger | Rule |
|---|---|
| `oauth_refresh_token_requires_consent` (BEFORE INSERT on `oauthRefreshToken`) | A refresh token with a team is written only while the connection's consent exists, and holding no more than the consent. It takes `FOR SHARE` on the consent row; with no consent the insert fails with "oauth connection ended". A token that would hold more is cut down with `oauth_scopes_within` |
| `oauth_consent_narrowed` (AFTER UPDATE OF `scopes` on `oauthConsent`) | A consent that loses a scope records a revocation and cuts the connection's live refresh tokens down to it |
| `oauth_consent_removed` (AFTER DELETE on `oauthConsent`) | Removing a consent, by whatever means, records a revocation and removes the connection's refresh tokens |
| `oauth_refresh_token_revoked`, `oauth_refresh_token_deleted` | A live refresh token revoked or deleted records a revocation of that connection. A rotation is not one |
| `oauth_revoke_on_password_change` (on `account`), `oauth_revoke_on_suspension` (on `users`) | End every connection of the user |
| `oauth_end_on_member_removed` (AFTER DELETE on `team_members`) | A member who leaves or is removed loses the connections to that team, and they do not come back if the member does. Deleting a team removes its members, so its connections end the same way. A change of role is not a removal |
| `oauth_consent_requires_membership` (BEFORE INSERT, and UPDATE of the user or the team, on `oauthConsent`) | A consent is written only for a member of its team, with the membership row locked (`FOR KEY SHARE`), so a removal and a consent being written at the same moment are ordered: the consent is refused, or it is deleted with the membership |

The share lock in the first rule is what makes a renewal and a disconnection exclude each other. A renewal in flight
either writes its new token before the consent goes, and the token is removed with the rest, or finds no consent and
is refused. No race leaves a live token behind for a connection that was ended. The same lock orders a renewal
against a narrowing: the new token holds no more than the consent it finds.

Also in the migration:

- The function `revoke_oauth_scope(text)`, for the operator: it takes a scope away from every consent that holds
  it, and ends a connection left with no entity permission
  ([When a scope is retired](#when-a-scope-is-retired)). It is not `SECURITY DEFINER`: the consents are
  service-only, so for a role that row-level security applies to it changes nothing.
- The unique index `uq_oauth_consent_connection` on `oauthConsent("userId", "clientId", "referenceId")`: one consent
  per connection.
- The function `purge_oauth_revocations(text)`, which the trigger functions call to drop a user's old revocation
  rows. It is `SECURITY DEFINER` and only its owner may run it: the migration takes `EXECUTE` from `PUBLIC` and from
  every other role that holds it (`nextspark_app` gets it from migration 022). The triggers run as their owner, so
  they reach it whatever role fired them.
- Every OAuth table, `jwks` and `oauthRevocation` included, has RLS enabled with a service-only policy. `jwks` holds
  the signing private key and the token tables hold credentials.

Everything is in the single file `052_oauth_provider.sql`: the feature has no other migration and changes no
existing one. Once it is released, changes go in new migrations.

### The revocation number

An access token is a signed JWT that lives ten minutes, and a revocation must not wait for that. Every event that
ends or narrows a connection writes a numbered row in `oauthRevocation`: with the client and the team when one
connection is affected, with neither when all of the user's are.

A token is issued carrying the number of the user's newest revocation (the `rev` claim, `latestRevocation`). It is
refused once a newer row covers its client and team, or all of the user's connections (`isRevokedSince` in
`lib/mcp/oauth/revocation.ts`). **No clock is compared**, so the check holds across instances with different clocks.
Another client's connection, and the same client's connection to another team, are not touched. A token whose `rev`
claim is missing or malformed is refused.

### What ends a connection

- **Disconnect** in Settings > Security, by the user or by a member who manages the team's integrations.
- **A changed password** (a change, a reset, or an administrator's write) and **a suspended account**: every
  connection of the user ends, and every application asks for consent again.
- **A refresh token presented again after it was replaced:** Better Auth ends every connection of that client for
  the user.
- **The client revoking its token** at `/oauth2/revoke`.
- **Better Auth's own `/oauth2/delete-consent`.**

A removed consent ends its connection for good: nothing it had been issued comes back when the same application is
authorized again.

The following do not end a connection but stop it from working, on the next request: the user removed from the
team, the team deleted, the application dropped from `allowedClientHosts`.

**Signing out of the browser does not disconnect an application.**

### Audit

Every tool call that reaches its handler is recorded in `api_audit_log`, best effort, with the endpoint
`mcp:<tool>` and the real status. A call refused for a missing scope is recorded too, with status `403`. An OAuth call has `apiKeyId` null and
carries `credential: 'oauth'`, `oauthClientId` and `oauthTokenId` in `requestBody`. Argument values whose key names a
secret are replaced by `[redacted]`. The full contract is in
[MCP Server: audit trail](../05-api/20-mcp-server.md#audit-trail).

### Rate limit

A connection has 1000 charges per minute against the built-in tier `credential`, which is also what an API key
gets. A request such as `ping` or `tools/list` is one charge; a generated entity tool is two, the MCP request and
the API handler it calls, so about 500 such calls fit in a minute. It is counted per application and user. The count is shared between instances only when Redis is configured; see
[Rate Limiting: the per-credential limit](../05-api/07-rate-limiting.md#the-per-credential-limit-the-credential-tier).

### Housekeeping

Better Auth never deletes what has expired. `lib/mcp/oauth/purge.ts` does: `purgeExpiredOAuthIfDue()` runs where
tokens are issued, at most once an hour per process, and never fails the token being issued. Each run removes, a day
after expiry and at most 2000 rows of each kind (`PURGE_BATCH`, with `FOR UPDATE SKIP LOCKED` so several instances
do not wait for each other):

- access token rows;
- refresh tokens, by their own expiry only. A replaced or revoked token is kept until then: the authorization server
  needs that row to recognise a token presented again;
- client assertions;
- team selections;
- old revocations (a user's newest always stays: it is the number the next token carries);
- signing keys, 31 days after they expired.

There is no job to set up, and this is not a Scheduled Action. A project that wants its own schedule can call
`purgeExpiredOAuth()`.

---

## Internal API

Both routes take the browser session only, and answer `404` while the feature is off. They are the app's own
screens' APIs, not a public surface.

### `/api/internal/oauth-team`

| Method | Purpose |
|---|---|
| `GET ?authorization=<PKCE challenge>&client_id=<client id>` | `data`: the teams the user can connect. `selected`: the team chosen for that authorization, or `null`. `allowed`: of the active scopes, the ones the user's role can hold in the selected team. `offered`: the active scopes, whatever the role; the screen does not show a permission the application asks for that is not among them. `granted`: what the application already holds in that team, or `null` when it is not connected to it |
| `POST { teamId, authorization }` | Chooses the team. `403 NOT_A_MEMBER` when the user is not a member; `409 TEAM_ALREADY_CHOSEN` when another team was already chosen for that authorization |

### `/api/internal/oauth-connections`

| Method | Purpose |
|---|---|
| `GET` | `data`: the user's own connections. `managed`: other members' connections to the teams whose integrations the user manages |
| `PATCH { clientId, teamId, scopes }` | Narrows one of the user's own connections to `scopes`, the entity permissions it keeps. Answers `changed: true` or `false`. `400 NO_PERMISSION_LEFT` when nothing would be left; `404` when there is no such connection |
| `DELETE { clientId, teamId, userId? }` | Ends the user's own connection, or with `userId` another member's in a team the caller manages. `404` when there was nothing to end or the caller may not |

---

## Testing

The feature is tested in five layers. Each one sees what the one before it replaces with a stand-in. The first four
run on their own. The fifth, the full battery, never does: it is run by hand.

| Layer | Where | Runs | What it replaces |
|---|---|---|---|
| Units | `tests/jest/lib/mcp/**`, the route, consent and rate-limit suites | Every pull request (Jest) | Better Auth and the database are mocks |
| The database rules | `tests/node/oauth-connections-pg.test.ts` | Every pull request (Node, throwaway PostgreSQL) | No HTTP: it runs the triggers, the locks and the two modules that rely on them |
| The authorization server | `tests/node/mcp-oauth-sign-in.test.ts` | Every pull request (Node, throwaway PostgreSQL) | The real Better Auth, called through the auth route with no server listening; no token reaches `/api/mcp` |
| One connection end to end | `scripts/auth/mcp-oauth-runtime-check.mjs` | Every pull request that changes a package (the `mcp-oauth-runtime` job of the *Generated projects* workflow) | Nothing of the app: a starter project installed from the packed packages, built with the feature on and served in production mode. Its client is registered by the signed-in user instead of publishing a metadata document |
| The full battery | `scripts/auth/mcp-oauth-full-check.mjs` and `scripts/auth/mcp-oauth-browser-check.mjs` | **Never automatically.** By hand, locally or through the manual `mcp-oauth-full.yml` workflow | Nothing of the app: the built `apps/dev` with its seeded sample users and teams, served in production mode. The browser half drives Chromium through the pages |

The runtime check does what a client and its user do, over HTTP: the two discovery documents, the `401` challenge,
sign-in, the consent with one permission unticked, the token and its claims, `tools/list`, a read, a write, the
`403 insufficient_scope` of the unticked permission, a refresh, the connection in the settings API and the
disconnection. In CI the database is cut over to `nextspark_app` first, so every request goes through row-level
security and only `no-shared-rate-limit` is accepted. It is the only automatic layer that builds the feature the way
a project that installs the packages gets it.

### The full battery

The full battery is two scripts. It is not automatic by decision: it needs the seeded sample data of `apps/dev`,
it takes minutes of deliberate waiting, and it changes the database it runs on. Nothing in the repository runs it
on a push, a pull request or a schedule, and none should.

- `scripts/auth/mcp-oauth-full-check.mjs` runs 184 checks over HTTP and SQL against the built `apps/dev`: the
  discovery documents, the `401` challenge, the team picker, consent, the token claims, every MCP call and its
  refusals (missing scopes, invalid tokens, protocol negatives), role changes and removal from a team, refresh
  rotation and reuse, revocation, the audit trail, the connected-apps API, permission edits, key rotation,
  password change, suspension and sign-out. Each section is listed at the top of the script.
- `scripts/auth/mcp-oauth-browser-check.mjs` drives Chromium (Playwright) through the pages: the happy path (authorize
  signed out, the login page, the password, the team picker, the consent screen, Allow, the code, the token,
  `tools/list` and a read), a wrong password and then the right one, Deny on the consent screen, one permission
  unticked on the consent screen, and the consent screen making a small constant number of requests while it is held
  open.

Both take the same options: `--app <built apps/dev dir>`, `--port` (default `3995`), `--rls-database-url`,
`--json <file>`, `--request-timeout` (default `30000`). The browser check also takes `--shots <dir>` for screenshots.
Both start the app themselves (`next start`) and stop it at the end.

The browser check starts it with `NEXTSPARK_DEMO_MODE=true`. `apps/dev` restricts registration by domain, and in
that mode a production build shows no password form on the login page unless the
[demo mode](../14-deployment/11-demo-instance.md) is on. The variable is read when the server starts, so the same
build serves both scripts. Nothing in the OAuth endpoints, the consent screen or the MCP resource depends on it.

What they need:

- `psql` on the `PATH`, and a PostgreSQL on this machine. The HTTP script refuses (exit `2`) any database host but
  `localhost`, `127.0.0.1` or `::1`.
- A database owner that is a superuser. Three checks of the "consent authority" section switch triggers off; without
  it they are skipped and the run says so.
- The seeded sample data and a build made with the feature on (below). The sample users' password is read from
  `config/dev.config.ts` of the app (`devKeyring`); `MCP_FULL_CHECK_PASSWORD` overrides it. Neither script prints it.

What the HTTP script changes in the database: it deletes every consent, suspends and demotes a sample user, changes
and restores a password, expires the signing key, and creates OAuth clients and tasks. A second run on the same
database works. **Never point it at a database other people use.**

A run of the HTTP script takes about 5 minutes, about 4 of them waiting. The token endpoint allows 20 requests a
minute; the rate limiter stays on, so the script waits out each `429` instead of switching it off. It also waits
out the 30-second reuse window of a refresh token. Without `--rls-database-url` the server connects as the owner and
accepts `rls-not-enforced`: the checks run, row-level security is not exercised, and the run says so.

**Locally**, from the root of the repository, with a throwaway PostgreSQL and an empty database:

```bash
CYPRESS_INSTALL_BINARY=0 pnpm install --frozen-lockfile
pnpm build:cli && pnpm build:core
pnpm exec playwright install chromium                 # once, for the browser check
# apps/dev/.env (there is no example in apps/dev; the root .env.example lists the variables):
#   DATABASE_URL=postgresql://<superuser>@127.0.0.1:<port>/<database>?sslmode=disable
#   BETTER_AUTH_SECRET=<random>  CRON_SECRET=<random>
#   BETTER_AUTH_URL=http://localhost:3995  NEXT_PUBLIC_APP_URL=http://localhost:3995  PORT=3995
#   NEXT_PUBLIC_APP_NAME=<name>  EMAIL_FROM=<address>  EMAIL_FROM_NAME=<name>
pnpm db:seed                                          # migrations plus the sample data
(cd apps/dev && MCP_OAUTH_ENABLED=true NEXTSPARK_AUTH_RUNTIME_ONLY=email,google \
  NEXT_PUBLIC_APP_URL=http://localhost:3995 BETTER_AUTH_URL=http://localhost:3995 pnpm build)
psql "<DATABASE_URL>" -c "ALTER ROLE nextspark_app LOGIN PASSWORD '<password>'"   # the cutover, once
node scripts/auth/mcp-oauth-full-check.mjs --app apps/dev --port 3995 \
  --rls-database-url 'postgresql://nextspark_app:<password>@127.0.0.1:<port>/<database>?sslmode=disable'
node scripts/auth/mcp-oauth-browser-check.mjs --app apps/dev --port 3995 \
  --rls-database-url 'postgresql://nextspark_app:<password>@127.0.0.1:<port>/<database>?sslmode=disable'
```

Keep `?sslmode=disable` on every URL: in production mode the app asks the database for SSL, and a local PostgreSQL
without it answers every request with `500`. The MCP resource is `NEXT_PUBLIC_APP_URL`, fixed when the app is
built, so the build and the `--port` must agree.

**By dispatch**, when you do not want to set up a database:

```bash
gh workflow run mcp-oauth-full.yml --ref <branch>
```

The workflow starts a PostgreSQL service, does the steps above, runs both scripts (the second runs even if the first
failed) and uploads their `--json` results as the `mcp-oauth-full-results` artifact. GitHub dispatches only a
workflow file that exists on the default branch; `--ref` picks the code it runs on.

### Which one to run when

- **The runtime check, for any change to this code.** It is cheap, and CI runs it anyway. To run it on a branch
  without a pull request: `gh workflow run generated-projects.yml --ref <branch>`.
- **The full battery, before review of a change that touches the OAuth code paths:** `lib/mcp/oauth`, the auth
  plugins, the consent and team pages, the routes of the feature or migration 052. Run it also for a Better Auth
  upgrade, and before a release that advertises the feature. Say in the pull request that you ran it.

To run the runtime check locally:

```bash
pnpm setup:local                     # a starter project from this checkout's packages, in ../projects/test-local-packages
cd ../projects/test-local-packages
# nextspark.config.ts: features: { mcpOAuth: true }
# .env: DATABASE_URL of a throwaway local database, NEXT_PUBLIC_APP_URL=http://localhost:3990
pnpm db:migrate
NEXTSPARK_AUTH_RUNTIME_ONLY=email,google pnpm build
psql "<DATABASE_URL>" -c "ALTER ROLE nextspark_app LOGIN PASSWORD '<password>'"   # the cutover, once
cd -
node scripts/auth/mcp-oauth-runtime-check.mjs --app ../projects/test-local-packages --port 3990 \
  --rls-database-url "postgresql://nextspark_app:<password>@localhost:5432/<database>"
```

Without `--rls-database-url` the server connects as the owner and accepts `rls-not-enforced`: the flow is checked,
row-level security is not, and the run says so. Never point it at a database other people use: it signs a user up
and writes a task.

What no layer covers is a real client. Claude and ChatGPT register with a metadata document, renew and
reconnect in their own ways, and show their own confirmation screens: before a release that changes the flow,
connect one of each to a deployed instance ([MCP Server: connecting a client](../05-api/20-mcp-server.md#connecting-an-mcp-client)).

---

## Known limits

- **The production gate checks two things and no others.** Redis and the role of the database
  ([Production gate](#production-gate)). The rest of the production checklist is the operator's to check; see
  [Security Best Practices](./07-security-best-practices.md#mcp-browser-sign-in). A deployment that accepts a risk
  with `MCP_OAUTH_ACCEPT_RISKS` runs with it: without Redis the rate limit is per process, and with a role that
  skips RLS the database contains nothing a check in the code misses.
- **A retired scope stays in the consents until the operator revokes it.** Retiring a tool does not rewrite them,
  so the scope counts again if a tool needs it again. `nextspark mcp:revoke-scope` removes it; nothing runs it
  for you. See [When a scope is retired](#when-a-scope-is-retired).
- **Run against Claude** (web, desktop and mobile), **Claude Code and ChatGPT** (web), with their real clients.
  Other clients have not been run. What was seen with ChatGPT, which differs from Claude: it authenticates itself
  to the token endpoint with a signed assertion (`private_key_jwt`) instead of being a public client; it asks for
  every scope in `scopes_supported` and keeps asking for the list of the day its connector was created; it
  renews its token before almost every call; it presents a `403` for a missing scope as "the connection has
  expired, reconnect", and after the user reconnects and ticks the missing permission it repeats the call by
  itself; and before a delete it asks its user twice, once because the tool asks for `confirm` and once with its
  own approval of the call. What was seen with Claude Code: on a `403` it says the server needs additional
  permissions, and its next sign-in asks for what it holds plus what was refused; it revokes its previous tokens
  when a new sign-in starts, so a sign-in that is started and not finished leaves it disconnected; and removing
  the server from its configuration tells the server nothing, so the connection stays in "Connected apps" until
  the user disconnects it there. What was seen with the connector of claude.ai, the client the Claude apps on the
  web, desktop and mobile share: it reports a `403` as "Insufficient scope" with what it holds plus what was
  refused, and before it connects or widens a connection Claude asks its user to confirm, on claude.ai, that they
  started it. In the chats of Claude on the web and in the desktop app, a refused call is shown as "Claude needs
  a permission you have not granted this connector yet", with a button to reconnect. Claude Code, ChatGPT, that
  connector and the chats of Claude on the web, in the desktop app and in the mobile app were all run on the code
  of the release this page belongs to.
- **A deployment that changes the active list, and a renewal retried across it.** A client that renews a token,
  loses the answer and retries within 30 seconds gets the first answer again. If the deployment changed the active
  list between the two, the retry no longer matches and is refused with `invalid_grant`; the client must
  authorize again. Whether it does so by itself depends on the client and has not been verified across this
  race. The window is the 30 seconds after a renewal that straddles the deployment.
- **A deployment that changes the active list, while instances of two versions run.** The policy that cuts tokens
  down to the active scopes is a row in the database (`oauthResource`), and every instance writes it from its own
  configuration when it starts (`resourceSeedMode: 'merge'`). Nothing compares versions: the last instance to start
  wins. In a gradual deployment, an instance of the earlier version that starts after one of the new version writes
  the earlier list back, and tokens are cut to that list until an instance of the new version starts again. What
  the consent screen offers and what a consent can hold do not read that row: each instance computes them from
  its own version. Deploy
  a change to the list all at once, or drain the earlier version first.
- **A hand-written tool that declares no `meta.requiredScopes` cannot be called through a connection.** It is
  refused to every connection and keeps working with an API key. Declare its scopes, or `requiredScopes: []` for a
  tool that needs none.
- **`tools/list` shows every tool**, including those the connection cannot use and the hand-written ones that
  declare nothing.
- **The values the scope list is generated from have to be literals.** A config or an `mcp.ts` that computes
  `enabled`, `access.api`, `exclude`, `excludeOperations` or `extraToolScopes` stops the build of a project with
  the feature on. See [Where the list comes from](#where-the-list-comes-from).
- **No consent screen on reconnect when nothing new is asked.** If everything a client asks for is already
  consented, Better Auth does not show the consent screen again.
- **The in-process principal is a bridge.** Inside the server an OAuth call is carried as a principal of type
  `'api-key'` with an `oauth` field, so a route that branches on `type === 'api-key'` treats a connection as a key.
  See [API Authentication](../05-api/02-authentication.md#oauth-access-token-authentication-apimcp-only).
- **The API key and connection models differ** in team binding and expiry, as the comparison table says. They are
  not unified.

---

## Related documentation

- [MCP Server](../05-api/20-mcp-server.md) - the endpoint, the tools, connecting a client, troubleshooting
- [API Authentication](../05-api/02-authentication.md) - the credentials of the API and where each is accepted
- [API Keys](./04-api-keys.md) - the other credential of `/api/mcp`
- [Rate Limiting](../05-api/07-rate-limiting.md) - tiers, the per-credential limit and Redis
- [Security Best Practices](./07-security-best-practices.md#mcp-browser-sign-in) - what an operator should do
- [MCP Browser Sign-In Deployment](../14-deployment/12-mcp-browser-sign-in.md) - the deployment checklist
- [RLS Policies](../10-backend/03-rls-policies.md#enforcement-layer-beta167) - the runtime database role and row-level security
- [OAuth Providers](./03-oauth-providers.md) - signing users in with Google and others, where the app is the client
