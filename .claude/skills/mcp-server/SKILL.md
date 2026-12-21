---
name: mcp-server
description: |
  The app's own MCP server (`/api/mcp`): tools generated from the entity registry, the two credentials
  it accepts (API key, OAuth access token) and MCP browser sign-in (OAuth 2.1 with Better Auth as the
  authorization server): one team per connection, per-entity consent bound to the role, connected
  applications, the allow-list of applications, the rules migration 052 keeps in the database, audit
  and rate limit.
  Use this skill when changing anything under `lib/mcp/`, the `/api/mcp` route, an `entities/<slug>/mcp.ts`
  override, the OAuth consent or team pages, `/api/internal/oauth-*`, or the OAuth tables and triggers.
  For building an MCP server for another service see anthropics-mcp-builder.
allowed-tools: Read, Glob, Grep, Bash
version: 1.0.0
---

# MCP Server Skill

The MCP endpoint every NextSpark app serves, and the browser sign-in that lets an application such as Claude
connect to it without an API key.

**Canonical user-facing reference:** `packages/core/docs/05-api/20-mcp-server.md`. This skill is the companion
for an agent about to change the code: where each rule lives and what breaks when it is moved.

All paths below are relative to `packages/core/` unless they start with another top-level directory.

## Architecture Overview

```
src/routes/api/mcp/route.ts            # POST /api/mcp: picks the credential path, builds the engine
src/lib/mcp/
├── engine.ts                          # createMcpEngine: tools from the registry, handleJsonRpc,
│                                      #   requiredScopesFor, toolScopes, auditRefused
├── exposure.ts                        # which entities and operations get a tool (exposedEntities), and the
│                                      #   scopes they need (toolScopesOf): shared by the engine and sign-in
├── tool-generator.ts                  # the five tools of an entity, tool names, withData
├── schema-builder.ts                  # tool input schemas from the entity's fields
├── executor.ts                        # runs a tool by calling the generic entity handler in process
├── audit.ts                           # api_audit_log rows (mcp:<tool>), redactSecrets
├── errors.ts, transport.ts, types.ts
└── oauth/                             # MCP browser sign-in (#541)
    ├── config.ts                      # isMcpEnabled, isMcpOAuthBuilt, isMcpOAuthEnabled, URLs, claims
    ├── production-risks.ts            # the production gate, env half: Redis, MCP_OAUTH_ACCEPT_RISKS
    ├── production-gate.ts             # the production gate, database half: the role of DATABASE_URL and RLS
    ├── tool-scopes.ts                 # mcpToolScopes, mcpApiEntities (generated data), mcpScopeDrift
    ├── plugins.ts                     # mcpOAuthPlugins(): jwt(), mcp(), cimd(), consentWithinRolePlugin()
    ├── consent-plugin.ts              # server-side bound of a consent; refusals
    ├── resource-server.ts             # handleOAuthMcpRequest: token -> principal, insufficient_scope
    ├── team-selection.ts              # the team of an authorization
    ├── scopes.ts, scope-names.ts      # what a client is told to ask for; entityScope, isPreselectedScope
    ├── allowed-clients.ts             # mcp.oauth.allowedClientHosts
    ├── connection-store.ts            # connections in the database: list, disconnect, narrow,
    │                                  #   revokeScopeFromConnections (the operator's)
    ├── connections.ts                 # who may manage other members' connections
    ├── revocation.ts                  # the `rev` claim against oauthRevocation
    ├── purge.ts                       # housekeeping of expired rows
    ├── discovery.ts                   # the .well-known documents
    └── sign-in-continuation.ts        # going on with an authorization after sign-in

src/lib/api/auth/in-process-principal.ts   # the verified principal attached to in-process requests
src/lib/api/auth/entity-role-scopes.ts     # entityScopesOfRole: permissions -> scopes, one rule for the scope
                                           #   registry and for sign-in
src/lib/api/auth/user-scopes.ts            # scopesAllowedForUser: body of validateScopesForUser, role source injected
scripts/build/registry/generators/mcp-scopes.mjs   # generates .nextspark/registries/mcp-scopes.ts from source
scripts/db/revoke-oauth-scope.mjs          # nextspark mcp:revoke-scope
src/routes/(auth)/oauth/{select-team,consent}/   # team picker and consent pages
src/routes/.well-known/oauth-{protected-resource,authorization-server}/
src/routes/api/internal/oauth-team/route.ts
src/routes/api/internal/oauth-connections/route.ts
src/components/auth/OAuthConsent.tsx
src/components/settings/ConnectedApps.tsx
migrations/052_oauth_provider.sql      # tables, RLS, triggers
```

## When to Use This Skill

- Changing how tools are generated, named, described or audited
- Writing or reviewing an `entities/<slug>/mcp.ts` override or a hand-written tool
- Touching the OAuth flow: plugins, consent, team picker, resource server, allow-list
- Adding any code path that writes or deletes a consent, a refresh token or a revocation
- Debugging a 401 / 403 / 429 from `/api/mcp`
- Changing migration 052's tables or triggers (see the checklist first)

## The endpoint: `/api/mcp`

- Streamable HTTP, stateless JSON. `POST` only; `GET` and `DELETE` answer 405.
- Kill switch `MCP_ENABLED` (`isMcpEnabled`): in development on unless `'false'`; in production off unless
  `'true'`. Off is a 404.
- An `Origin` header, when present, must be the app's own (`NEXT_PUBLIC_APP_URL`, `BETTER_AUTH_URL` or the
  request's origin): otherwise 403.
- Wrapped in `withRateLimitTier(..., 'api')` (per address); the per-credential limit is on top (see Rate limit).

### How tools are generated

`createMcpEngine(registry, options)` in `src/lib/mcp/engine.ts` builds the tool set once, when the route module
loads. The engine never imports theme files: overrides arrive through `options.overrides`, which the route
fills from the generated `MCP_OVERRIDES` registry (`@nextsparkjs/registries/mcp-registry`).

- Every entity that is `enabled` and has `access.api` gets `list`, `get`, `create`, `update`, `delete`. When
  `access.api` is an object, only the operations it enables (`isApiOperationEnabled`; `list` and `get` are reads).
- `patterns` is excluded by default (`DEFAULT_EXCLUDED_SLUGS` in `exposure.ts`; `options.excludeSlugs` replaces
  the list). An excluded entity has no tools and, with browser sign-in, no permissions either.
- Which entities and operations are exposed is decided in one function, `exposedEntities` (`lib/mcp/exposure.ts`).
  The engine builds its tools from it and browser sign-in takes its scopes from it. Change the rule there, never
  in the engine alone.
- `entities/<slug>/mcp.ts` (default export of type `McpEntityOverride`, a sibling of `<slug>.config.ts`, not
  under `api/`) is discovered by `scripts/build/registry/discovery/mcp-overrides.mjs`. It can: `exclude` the
  entity, `excludeOperations`, `relaxRequired`, `describe`, add `errorHints`, `transformInput`,
  `transformOutput`, and add `extraTools`. Working example: `apps/dev/entities/tasks/mcp.ts`.
- Tool names: `{prefix}_list_{plural}`, `{prefix}_{get|create|update|delete}_{singular}`. The prefix is
  `MCP_TOOL_PREFIX` (default `app`). The plural comes from the entity **slug**, the singular from
  `names.singular`, both through `toolToken`. A duplicate name throws at startup (`assertUniqueNames`).
- A generated tool runs by calling the real generic entity handler in process (`executeEntityOperation`), with
  `x-team-id` set to the resolved team. Scopes, team-role permissions, ownership and field guards are the
  handler's: there is no second authorization layer to keep in step. A hand-written tool (`extraTools`,
  `utilityTools`) runs its own handler and is bound by them only for the handlers it calls through
  `api.execute`.
- A delete tool is refused unless its arguments carry `confirm: true`, before the executor is called. The flag
  is set by the model, after asking the user: it is not a confirmation the server gets from a person.
- Entity tools return their data twice (`withData` in `tool-generator.ts`): as `structuredContent`, and as the
  same JSON in a second text block after the summary. Clients such as Claude read only the text; without the
  second block a list answered "15 Tasks" and nothing else. This applies to both credentials.

### Scopes a tool call needs

`engine.requiredScopesFor(toolName)`:

| Tool | Scopes |
|------|--------|
| generated `list` / `get` | `<entity>:read` |
| generated `create` / `update` | `<entity>:write` |
| generated `delete` | `<entity>:delete` |
| hand-written (`extraTools`, `utilityTools`) | what it declares in `meta.requiredScopes`; none if it declares nothing, and then an OAuth connection is refused the tool |

**A hand-written tool that declares nothing is refused to every OAuth connection** (`declaresScopes` in
`exposure.ts`, checked in the tool handler of `engine.ts`): a `403` tool error before it runs, audited. A
hand-written tool "declares" only by having `meta.requiredScopes` (an empty list means it needs no permission).
`entitySlug` plus an operation in its `meta` is not a declaration: that pair is taken at its word only for a tool
the engine generated itself (the engine keeps where each tool came from). With an API key nothing changes. In a project built with `features.mcpOAuth` the engine
warns when it builds such a tool (`isMcpOAuthBuilt()`). `tools/list` still lists it (P-17 is open).

`engine.toolScopes` is the sorted union over all tools. `toolScopesOf(registry, options)` (`exposure.ts`) is what
browser sign-in publishes, offers and grants: the scopes of the generated tools plus the ones the project
declares as plain data for its hand-written tools (`extraToolScopes` next to `extraTools` in an `mcp.ts`,
`utilityToolScopes` next to `utilityTools`). It never runs a tool factory: sign-in is configured while `lib/auth`
loads, before there is an engine, and a factory may depend on anything the engine hands it. Sign-in does not call
it at run time either: `nextspark prepare` calls it on facts read from source and writes the result as data (see
"Where the scopes come from"). The two lists are
equal when the declarations are complete; the engine warns (`[mcp] The tool "..." needs ...`) when it builds a
hand-written tool that needs a scope outside `toolScopesOf`.

## Two credentials, never mixed

| | API key | OAuth access token |
|---|---------|--------------------|
| Presented as | `Authorization: Bearer sk_live_...` / `sk_test_...`, or `x-api-key` | `Authorization: Bearer <JWT>` |
| Available | always | only when `isMcpOAuthEnabled()` |
| Team | `x-team-id` header or the user's default team (`resolveTeamContext`) | the token's `team_id` claim; `x-team-id` cannot change it |
| Lifetime | does not expire by default | 10 minutes, renewed with a rotating refresh token |
| Handled by | `authenticateRequest(request, { allowAnyScope: true })` in the route | `handleOAuthMcpRequest` in `oauth/resource-server.ts` |

- `presentsApiKey` / `presentsOAuthBearer` decide. A request that presents both is refused:
  `400`, JSON-RPC `-32600`. An empty or whitespace `x-api-key` is not a credential.
- With browser sign-in on, a request with no API key is an OAuth request: with no token it gets the `401`
  with the `WWW-Authenticate` challenge that tells the client where to sign in.
- With browser sign-in off, a request without a valid API key gets `401` `-32001`.
- Session cookies are not a credential for this endpoint.
- The access token goes no further than the resource server. Tools receive a principal, and the executor
  attaches it to the request it builds (`attachInProcessPrincipal`, a `WeakMap<Request, DualAuthResult>`);
  `authenticateRequest` reads it back (`inProcessPrincipal`). Nothing sent over HTTP can set it.
- That principal has `type: 'api-key'` plus `oauth: { clientId, tokenId, teamId }` (`DualAuthResult` in
  `src/lib/api/auth/dual-auth.ts`). A route that branches on `type === 'api-key'` treats an OAuth connection
  as a key. It is a bridge, not the final model: do not read `keyId` for such a principal (there is no
  `api_key` row), check `oauth` when the difference matters.

## Turning on browser sign-in

1. `features: { mcpOAuth: true }` in `nextspark.config.ts` (opt-in, default `false`). `nextspark prepare` then
   generates the routes. Without it the host has none of them, no plugin is registered, and `/api/mcp` takes
   an API key only.
2. Apply migration `migrations/052_oauth_provider.sql`.
3. `MCP_ENABLED` must allow the endpoint. `MCP_OAUTH_ENABLED=false` switches browser sign-in off at runtime
   without a build.

`isMcpOAuthBuilt()` (the build flag, client-safe) and `isMcpOAuthEnabled()` (build flag, env and `MCP_ENABLED`)
are in `src/lib/mcp/oauth/config.ts`. Use the second for anything that serves a request.

### Routes the host serves when it is on

| URL | What |
|-----|------|
| `/.well-known/oauth-protected-resource/api/mcp` | Resource metadata (RFC 9728) |
| `/.well-known/oauth-authorization-server/api/auth`, `/api/auth/.well-known/openid-configuration` | Authorization server metadata (RFC 8414) |
| `/api/auth/oauth2/authorize`, `/token`, `/revoke`, `/userinfo`, `/consent`, `/continue` | Better Auth's OAuth endpoints |
| `/api/auth/jwks` | Signing keys (public half) |
| `/oauth/select-team`, `/oauth/consent` | Team picker and consent pages |
| `/api/internal/oauth-team` | GET: teams, `selected`, `allowed`, `granted`, `offered` (the active scopes). POST: choose the team. Session only |
| `/api/internal/oauth-connections` | GET list, PATCH narrow, DELETE disconnect. Session only |

`src/routes/manifest.json` lists the routes; `OPT_IN_CORE_ROUTES.mcpOAuth` in
`scripts/build/registry/host/features.mjs` leaves them out unless the feature is `true`. A route added to the
feature needs both. `oauth` and `.well-known` are reserved slugs (`src/lib/constants/reserved-slugs.ts`).
Built with the feature and switched off at runtime, the two pages are rewritten to a 404 by `src/proxy/index.ts`
and every route handler answers 404 itself (`if (!isMcpOAuthEnabled()) return notFound()`).

## The model

- **Plugins** (`mcpOAuthPlugins()` in `oauth/plugins.ts`, spread into `lib/auth.ts`; returns `[]` while the
  feature is off): Better Auth `jwt()` signs the access tokens (EdDSA keys in table `jwks`), `mcp()` from
  `@better-auth/mcp` is the OAuth provider bound to the MCP resource, `cimd()` from `@better-auth/cimd` accepts
  Client ID Metadata Documents, and the project's own `consentWithinRolePlugin()`.
- **Clients** identify themselves with a Client ID Metadata Document (an https URL as client id), as Claude and
  ChatGPT do. Unauthenticated dynamic client registration is closed. A client set to skip consent
  (`skipConsent`) is refused (`refuseConsentSkippingClient`): the consent is where the user chooses and the row
  every refresh token is held to.
- **Grants**: authorization code with PKCE (S256), and refresh token. No client credentials.
- **Access tokens** are JWTs for the resource `/api/mcp`, valid 10 minutes (`accessTokenExpiresIn: 600`).
  **Refresh tokens rotate.**
- **Resource vs issuer**: the resource is a URL of the app (`mcpResourceUrl()`: `NEXT_PUBLIC_APP_URL` +
  `/api/mcp`); the issuer is where Better Auth is served (`mcpOAuthIssuer()`: `BETTER_AUTH_URL`, with its own
  path when it has one, otherwise the origin + `/api/auth`). They may be different origins. Everything goes
  through `withBasePath`, so it works under a Next.js `basePath`. Never build these URLs by hand.
- **Signing keys rotate** every 30 days (`SIGNING_KEY_ROTATION_SECONDS`); the replaced key stays published for
  Better Auth's 30-day grace period. A key created before rotation was configured has no expiry and does not
  rotate by itself.

## Multi-tenant: one team per connection

- A connection is a client acting for a user in **one team**: `(userId, clientId, teamId)`. The team is the
  consent's `referenceId` and the access token's `team_id` claim (`TEAM_CLAIM`).
- **The binding is enforced in `authenticateRequest`, not in the tool layer.** Every handler takes the team from
  `x-team-id` and checks membership only. For an injected OAuth principal (`oauth.teamId`), a request for any
  other team is refused with `403 TEAM_NOT_IN_CONNECTION`, and a principal with no `teamId` is refused too. A
  hand-written tool that hands `api.execute` a context with another team therefore fails, whatever the user is a
  member of. Never resolve a team for an OAuth call anywhere else.
- **A connection ends with the membership** (trigger `oauth_end_on_member_removed` on `team_members`): leaving,
  being removed, and the deletion of the team delete the consents for that team, and each consent takes its
  connection with it. A change of role is not a removal: the connection stays and is held to the new role.
- A user in one team gets that team. A user in several picks one on `/oauth/select-team`
  (`oauth/team-selection.ts`, table `oauthTeamSelection`). The choice is stored per browser session and per
  authorization request (its PKCE challenge, `isAuthorizationKey`), is written once (`409 TEAM_ALREADY_CHOSEN`
  for a different second choice) and is checked against the user's memberships when written and when read.
- To use two teams the application is connected twice.
- On every request `principalFromClaims` re-reads the user, the team and the membership: a suspended account,
  a user removed from the team or a deleted team is refused on the next call, not when the token expires.

## Permissions

- Scopes are the entity scopes API keys use: `<entity>:read|write|delete`; wildcards are never offered.
  `offline_access` and the identity scopes (`OIDC_SCOPES`) are not permissions.
- **Two lists** (`lib/mcp/oauth/scopes.ts`). **Accepted**, `mcpOAuthAcceptedScopes()`: every entity scope a
  team role can hold; the provider's `scopes`, stable whatever tools exist; anything outside it is
  `invalid_scope`. **Active**, `mcpOAuthResourceScopes()`: accepted ∩ `mcpToolScopes()`
  (`lib/mcp/oauth/tool-scopes.ts`: the generated `MCP_SCOPES.toolScopes`). Everything seen or granted goes by the active list: `scopes_supported` of both metadata documents
  (`advertisedMetadata.scopes_supported`), the 401 and step-up challenges, the consent screen (`offered` and
  `allowed` of `/api/internal/oauth-team`), what a consent can hold (both hooks of `consentWithinRolePlugin`,
  through `activeScopes`), what a token for the resource carries (`resources[].allowedScopes`, kept in the
  `oauthResource` row; `resourceSeedMode: 'merge'` is what updates that row at startup, never remove it), and what
  Connected applications lists (`withActiveScopes`). Never use the accepted list for anything a user sees.
  A hand-written tool that needs a scope no generated tool uses must have it in `extraToolScopes` of its
  `mcp.ts`, or it is not active. A custom route with other `excludeSlugs`, `defaultOperations` or
  `utilityTools` is not what the active list follows.
- **What the challenge asks for**: the 401 tells a connecting client to request `offline_access` plus every
  scope of the resource (`mcpOAuthDefaultScopes`). Without `offline_access` there is no refresh token and the
  connection ends with its first access token.
- **Retiring a scope** (excluding an operation or an entity later) cuts nobody off: the scope stays accepted
  and stops being active. A client that kept an older list (ChatGPT stores it with the connector) still
  authorizes and is granted the active part; a connection that holds the scope renews, and its new access and
  refresh tokens no longer carry it. The stored consent of an earlier connection is not rewritten, so if a tool
  later needs the same scope again, a connection that never renewed meanwhile can use it at once, and one that
  renewed gets it back at its next authorization or step-up without a consent screen: retiring a tool is not a
  revocation. To revoke, the operator runs `nextspark mcp:revoke-scope <scope> --yes` (see "Retiring a scope for
  good"). Never make the two lists one again: the real ChatGPT connector was cut off twice when they were (renewal
  and authorization, both `invalid_scope`).
- **The user chooses** on the consent screen (`OAuthConsent.tsx`): one row per entity with read, write,
  delete. First connection: read and write ticked, delete not (`isPreselectedScope`). A permission the role
  cannot hold is shown disabled (`allowed` from `/api/internal/oauth-team`); one the application asked for
  that is not active is not shown at all (`offered`). An application already connected
  to that team comes with exactly what it holds ticked (`granted`).
- **The server holds the grant to the role** whatever the browser sends: `consentWithinRolePlugin` rewrites
  the scopes of `/oauth2/consent` and `/oauth2/update-consent` to requested ∩ ticked ∩ active ∩ what the role
  can hold in that team (`consentedScopes`, `activeScopes`, and `scopesAllowedForUser` with `mcpOAuthRoleScopes`
  as the source of a role's scopes: the rule of `validateScopesForUser`, without importing the scope registry).
- **The consent is the authority and it is read on every request** (`principalFromClaims`): effective scopes =
  token scopes ∩ consent scopes, then cut down to what the user's role in the team allows now. A connection
  with no consent row is refused (401), whatever its token says.
- **`insufficient_scope` and step-up**: a call that needs a scope the connection was not granted is answered
  `403` before anything runs, with `WWW-Authenticate: Bearer error="insufficient_scope", scope="..."` naming
  the active scopes it has plus the active ones that are missing (`mcpOAuthStepUpScopes`: a retired scope the
  connection still holds is not named), so authorizing again with that list loses nothing that does something. A batch is refused whole. A scope that was granted and the role no longer allows is refused by the
  engine before the tool runs (a tool error, no challenge: asking again would not help), for every tool that names
  it, hand-written ones included (`roleLacks` in `engine.ts`). Only an OAuth connection: an API key's calls are
  checked by the handlers.

### Where the scopes come from

- **Generated data.** `nextspark prepare` writes `.nextspark/registries/mcp-scopes.ts`:
  `MCP_SCOPES = { apiEntities, toolScopes }`, no imports. `tool-scopes.ts` imports it statically
  (`mcpToolScopes()`, `mcpApiEntities()`). In a project without `features.mcpOAuth` both lists are empty and the
  sources are not read.
- **Read from source, nothing runs** (`scripts/build/registry/generators/mcp-scopes.mjs`): of each entity config
  `slug`, `enabled`, `access.api`; of each `entities/<slug>/mcp.ts` `exclude`, `excludeOperations`,
  `extraToolScopes` and whether it has `extraTools`. They must be literals (a `const` of the same file or of a
  relative import is followed; an `mcp.ts` needs an `export default` of an object literal with no spread). A value
  that is not a literal **stops the build** with the file and what to write. Never make it guess or warn instead:
  the lists are an authorization policy.
- **One implementation of the rules.** The generator transpiles and evaluates core's own `src/lib/mcp/exposure.ts`
  (and `src/lib/entities/api-access.ts`) and calls `toolScopesOf` on the facts. So `exposure.ts` may import
  `../entities/api-access` and types only, `api-access.ts` nothing, and both are in `files` of `package.json`
  (`mcp-scopes.test.mjs` holds all three).
- **Role scopes without the scope registry.** `mcpOAuthRoleScopes(role)` (`scopes.ts`) =
  `entityScopesOfRole(mcpApiEntities(), PERMISSIONS_BY_ROLE[role])`. The generated `scope-registry.ts` calls the
  same `entityScopesOfRole`, so API keys and sign-in cannot drift. Do not add a second copy of that mapping.
- **Why.** `lib/auth` is in the graph of every route. Sign-in must add no path from it to the entity registry,
  the scope registry or `mcp-registry` (`tests/node/mcp-oauth-auth-graph.test.ts`, which follows `import`,
  literal `require()` and literal `import()`). Two older late loads on `main` are named there as the only
  exceptions and are not sign-in's: `types/meta.types.ts` (`require` of the entity registry) and
  `lib/auth/suspension.ts` (`import('../api/auth')`). Do not claim `lib/auth` is free of the entity registry.
- **The route checks the data.** `/api/mcp` has both registries: at load, in a project built with the feature, it
  logs an error naming each difference between `MCP_SCOPES` and what the registries say (`mcpScopeDrift`). Safe
  in both directions; it means stale registries or a config the generator cannot see.
- **Every process reads the same list**, `nextspark worker` included, and `mcpOAuthPlugins` seeds the resource
  with `resourceSeedMode: 'merge'` always.

### Retiring a scope for good

- `nextspark mcp:revoke-scope <entity>:<read|write|delete> [--yes] [--no-env-file]`
  (`scripts/db/revoke-oauth-scope.mjs`, wired in `packages/cli/src/cli.ts`). Without `--yes` it reports only:
  how many connections hold the scope, how many would be ended, and whether a tool still needs it (from
  `oauthResource."allowedScopes"`).
- The work is the SQL function `revoke_oauth_scope(text)` of migration 052: the scope leaves every consent with a
  team that holds it (the triggers cut the live tokens and record the revocation); a consent left with no entity
  scope is deleted, which ends the connection. **Not `SECURITY DEFINER`, on purpose**: for a role RLS applies to
  it changes nothing. From code: `revokeScopeFromConnections(scope)` (`connection-store.ts`, re-exported by
  `connections.ts`); it checks nobody's role and must stay behind no route.
- The script connects with `MIGRATE_DATABASE_URL`, else `DATABASE_SERVICE_URL`, else `DATABASE_URL`, and refuses
  a role that cannot see the consents (it would report nothing to do).
- Never run the cut automatically at start: in a rolling deployment the new version would take the scope from
  connections the old version still serves the tool to. The operator runs it once the new version is the only
  one serving.

## Production gate

In production (`NODE_ENV=production`) sign-in does not run with either of two conditions, unless the deployment
names it in `MCP_OAUTH_ACCEPT_RISKS` (comma or space separated; a value that is not a risk name, such as `true`,
accepts nothing and is logged once).

| Risk | Condition | Where it is enforced |
|------|-----------|----------------------|
| `no-shared-rate-limit` | No Redis (`maybeRedisConfigured(env)`: both `UPSTASH_*` variables) | Sync, in `isMcpOAuthEnabled()` through `sharedRateLimitGate` (`production-risks.ts`): the feature is off, as with `MCP_OAUTH_ENABLED=false` |
| `rls-not-enforced` | The role of `DATABASE_URL` skips RLS (`readRlsRuntime` / `rlsRuntimeVerdict` of `lib/rls-runtime.ts`, on the app pool), or no RLS table exists, or the catalogs cannot be read | Async, `mcpOAuthRefusedByGate()` (`production-gate.ts`), asked on the requests: the first `before` hook of `consentWithinRolePlugin` (`isHeldByProductionGate`: `/oauth2/*`, `/admin/oauth2/*`, the `.well-known` documents; 503 `temporarily_unavailable`), `serveOAuthDiscovery` (503) and `handleOAuthMcpRequest` (503, no challenge) |

- The database half cannot be decided while `lib/auth` loads (it is a query), which is why the plugins are
  registered on the env half alone and the role is asked per request. The verdict is kept on `globalThis` for a
  minute (`GATE_RECHECK_MS`) and then read again, so a role changed while the process lives is seen in either
  direction; a failed read is not kept and refuses that request.
- `/oauth2/revoke` and `/oauth2/delete-consent` are not held: they only take access away.
- `production-risks.ts` reads the environment only: the proxy imports it through `config.ts`. Anything that needs
  the database goes in `production-gate.ts`.
- `instrumentation/index.ts` evaluates both halves at production start (not during `next build`), so the log line
  appears then. Log lines are said once per process (`sayOnce`); nothing of a database error is logged.
- A new endpoint of the authorization server must be covered by `isHeldByProductionGate` unless it only takes
  access away. A new accepted risk is a new name in `MCP_OAUTH_RISKS`, never a catch-all value.
- Outside production there is no gate. The API key path has none.

## Ending and narrowing a connection

- **Settings > Security > Connected applications** (`ConnectedApps.tsx`, rendered only when
  `isMcpOAuthBuilt()`): application, host, team, permissions per entity, dates; "Edit permissions" and
  "Disconnect". A connection is listed while it has a live refresh token.
- **Edit permissions only takes permissions away** (`narrowConnection`, `PATCH /api/internal/oauth-connections`):
  the application stays connected with what is left, and what it had been issued is refused at once. Keeping
  nothing is `400 NO_PERMISSION_LEFT`: that is disconnecting. More is asked for by the application, on the
  consent screen.
- **Disconnect** (`disconnect`, `DELETE /api/internal/oauth-connections`) ends it at once. The refresh tokens
  are deleted, not marked revoked: Better Auth takes a revoked refresh token presented again for a stolen one
  and ends every connection of that client for the user, in every team.
- **Other members' connections** are managed with the team permission `settings.integrations`
  (`MANAGE_CONNECTIONS` in `oauth/connections.ts`): owner and admin by default, decided by
  `hasTeamPermission`, so a project's own roles and `teams.appRoleBypass` count. Such a member sees
  (`managedConnections`, the `managed` field of the GET) and can end (`disconnectManaged`, `userId` in the
  DELETE body), not edit, the other members' connections to that team. The actor's team role and app role
  are read and locked (`FOR SHARE`) in the transaction that ends the connection (`disconnectAs`).
- **Also ending connections**: a changed password and a suspended account (every connection of the user;
  every application asks for consent again), a refresh token presented again after it was replaced, the
  client revoking its token (`/oauth2/revoke`), and Better Auth's own `/oauth2/delete-consent`.
- Signing out of the browser does not disconnect an application.

## Which applications may connect

By default any application with a valid metadata document can start a sign-in; the consent screen names it and
its host. A project can list the hosts it accepts in `config/app.config.ts`:

```typescript
mcp: { oauth: { allowedClientHosts: ['claude.ai', 'chatgpt.com'] } }  // '*.example.com' accepts subdomains
```

Rule (`oauth/allowed-clients.ts`, `isClientAllowed`): with a list, an application is accepted only when its
client id is an https URL, with no credentials in it, on one of the hosts.

**Fail-closed.** Only an absent (`undefined`) or empty list is open. Anything else that names no usable host,
`null` included, closes the server to every application and logs the unusable entries once
(`allowedClientHosts()` in `config.ts`). `['https//claude.ai']` must never mean "anyone".

The list applies in four places; a change must keep all four:

1. Before the metadata document is fetched (`isMetadataDocumentUrlAllowed` of `cimd()`).
2. When the application asks for authorization (`refuseUnlistedClient` in `consentReferenceId`).
3. At `/oauth2/token` and `/oauth2/userinfo` (`isRequestAllowed` in `consentWithinRolePlugin`): the request
   must name a client, and every client it names (body `client_id`, a client assertion, HTTP Basic, the `azp`
   of a token) must be accepted. With a list, `/oauth2/userinfo` therefore answers only to JWT access tokens:
   an opaque token does not say whose it is.
4. On every request to `/api/mcp` (`principalFromClaims`), so a token issued before the list changed counts
   no more.

## Rules that live in the database (migration 052)

Better Auth changes these rows from several endpoints (`/oauth2/consent`, `/oauth2/update-consent`,
`/oauth2/delete-consent`, `/oauth2/revoke`, `/oauth2/token`) and renews a token in separate statements (it
reads the old one, marks it replaced, writes the new one). A rule kept in application code would hold for the
paths core wrote and for none of Better Auth's. So the rules are triggers:

| Trigger | Rule |
|---------|------|
| `oauth_refresh_token_requires_consent` (BEFORE INSERT on `oauthRefreshToken`) | A refresh token with a team is written only while the connection's consent exists (it takes `FOR SHARE` on the consent row; otherwise `oauth connection ended`), and holding no more than the consent (cut down with `oauth_scopes_within`, not refused) |
| `oauth_consent_narrowed` (AFTER UPDATE OF scopes on `oauthConsent`) | A consent that loses a scope records a revocation and cuts the connection's live refresh tokens down to it |
| `oauth_consent_removed` (AFTER DELETE on `oauthConsent`) | Removing a consent records a revocation and removes the connection's refresh tokens, so nothing comes back with the next consent |
| `oauth_refresh_token_revoked`, `oauth_refresh_token_deleted` | A live refresh token revoked or deleted records a revocation of that connection. A rotation is not one |
| `oauth_revoke_on_password_change` (on `account`), `oauth_revoke_on_suspension` (on `users`) | End every connection of the user |
| `oauth_end_on_member_removed` (AFTER DELETE on `team_members`) | A member who leaves or is removed, and every member of a deleted team, loses the connections to that team |
| `oauth_consent_requires_membership` (BEFORE INSERT, UPDATE of user or team, on `oauthConsent`) | A consent only for a member, with the membership row locked `FOR KEY SHARE`: a removal and a consent written at the same moment are ordered |

- **The share lock is what orders a renewal against a disconnection or a narrowing.** The new token either is
  written first (and removed or cut down with the rest), or waits and then finds no consent (refused) or a
  smaller one (cut down). Code that ends or narrows a connection must touch the consent row first, in one
  transaction (`withServiceTransaction`; `narrowConnection` takes it `FOR UPDATE`).
- **Revocation** (`oauth/revocation.ts`, table `oauthRevocation`): an access token carries in its `rev` claim
  (`REVOCATION_CLAIM`) the number of the user's newest revocation when it was issued (`latestRevocation`), and
  is refused once a newer row covers its client and team, or all of the user's connections
  (`isRevokedSince`). No clock is compared, so it holds across instances. A missing or malformed `rev` is
  refused.
- **Unique index** `uq_oauth_consent_connection` on `oauthConsent("userId", "clientId", "referenceId")`: one
  consent per connection.
- **RLS**: every OAuth table is service-only (`can_bypass_rls()`), `jwks` included. All code that reads them
  uses the service connection (`query`, `queryOne`, `queryRows`), never `queryWithRLS` with a user id.
- **Single migration file.** Everything is in `052_oauth_provider.sql`, written to be applied again without
  effect (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS`). Until the
  branch is published a change goes in that file; once published, in a new migration.

## Housekeeping

`oauth/purge.ts`: `purgeExpiredOAuthIfDue()` runs where tokens are issued (`customAccessTokenClaims`), at most
once an hour per process, and never fails the token. It removes, a day after expiry and at most `PURGE_BATCH`
(2000) rows of each kind per run with `FOR UPDATE SKIP LOCKED`: access token rows, refresh tokens (by their own
expiry only: a replaced token is kept until then, the authorization server needs it to recognise reuse),
client assertions, team selections, old revocations (a user's newest stays: it is the number the next token
carries), and signing keys 31 days after they expired. There is no job to set up and it is not a scheduled
action. A project that wants its own schedule calls `purgeExpiredOAuth()`.

## Audit

`src/lib/mcp/audit.ts`, table `api_audit_log`, endpoint `mcp:<tool>`:

- Every tool call that reaches its handler is a `mcp:<tool>` row. `statusCode` is `200`; the HTTP status the
  API answered for an error (403, 404, 409...); `400` for an error that never reached the API (a rule the
  handler checks, such as an update with no fields); `500` for a handler that threw.
- A generated entity tool also leaves the row of the generic handler it calls (`/api/v1/...`): what the agent
  asked for, and what the API answered. A hand-written tool leaves one such row per API handler it actually
  calls: none, one or several.
- **Known gaps:** a call the SDK rejects before the handler (wrong shape or type, an unknown parameter or tool)
  leaves no row, and the audit write is best effort: a failed insert is logged and the call goes on.
- A call refused before running because the connection lacks a scope is recorded too (`engine.auditRefused`):
  status `403`, `requestBody.refused = 'insufficient_scope'`, `requestBody.missingScopes`.
- An OAuth call has `apiKeyId` null and `requestBody.credential = 'oauth'`, `oauthClientId`, `oauthTokenId`.
- Argument values whose key names a secret are replaced by `[redacted]` at any depth (`redactSecrets`,
  `namesSecret`: by the words of the key, so `tokenCount` and `secretaryName` are left alone). Arguments over
  4000 characters are truncated.

## Rate limit

- The route's own tier is `api`, per address.
- On top, the per-credential limit `credentialRateLimitResponse` (tier `credential`, 1000 charges a minute): for an
  API key by its key id, for an OAuth connection by `oauthRateLimitKey` (`oauth:<clientId>:<userId>:<teamId>`:
  one count per connection, so the same client in two teams has two).
- The charge is per authenticated `Request` object: one charge for the request and one more for each API handler a tool calls in process. A request with one generated entity tool
  costs two; a hand-written tool costs one plus the handlers it calls; a batch pays the outer request once and
  then each handler. Same with an API key.
- On the OAuth path a request batches at most 50 JSON-RPC messages (`MAX_BATCH_MESSAGES`); a larger batch is
  `400 -32600`.

Details (Redis, fail-open, `DISABLE_RATE_LIMITING`): see the `rate-limiting` skill.

## When you change this code

- **Any new path that writes or deletes a consent or a refresh token** (a new endpoint, a new Better Auth
  plugin or version, an admin tool, a cleanup) must be checked against the triggers: what records the
  revocation, what removes or cuts down the tokens, and which lock orders it against a renewal in flight.
- **End a connection by removing its consent, first, in one transaction.** Delete refresh tokens; do not mark
  them revoked.
- **Never add scopes outside the consent screen.** `narrowConnection` only removes. A path that widens a
  consent must go through `/oauth2/consent` so `consentWithinRolePlugin` bounds it.
- **Never trust the consent page.** What it sends is a suggestion; the bound is on the server
  (`consentWithinRolePlugin`) and again on every request (`principalFromClaims`).
- **A hand-written tool declares `meta.requiredScopes`** with every scope its calls need, or `[]` when it needs
  none. Without it every OAuth connection is refused the tool (`declaresScopes`). Never loosen that to "run and
  let the handlers check": a handler that does not go through `api.execute` would run for any connection.
- **A scope only hand-written tools need goes in `extraToolScopes`** of the entity's `mcp.ts` (plain list, next
  to `extraTools`), or in `utilityToolScopes`. Sign-in grants only the scopes of generated tools plus those.
- **What sign-in reads of an `mcp.ts` and of an entity config is a literal** (`exclude`, `excludeOperations`,
  `extraToolScopes`; `slug`, `enabled`, `access.api`). A new option that changes which tools exist has to be read
  by `generators/mcp-scopes.mjs` too, as a literal, and be applied by `exposure.ts`, or the generated list and the
  engine disagree (the route's `mcpScopeDrift` error).
- **`tool-scopes.ts`, `scopes.ts` and `consent-plugin.ts` import no registry of the project's code**: only
  `mcp-scopes` (data) and `permissions-registry`. They are in the graph of `lib/auth`, which every route reaches.
  Importing the entity registry, the scope registry (`ScopeService`, `lib/api/auth`) or `mcp-registry` there, with
  `import`, `require()` or `import()`, fails `tests/node/mcp-oauth-auth-graph.test.ts`. No module under `lib/mcp`
  loads anything late.
- **`exposure.ts` stays evaluable on its own**: one value import (`../entities/api-access`), the rest types. The
  registry build transpiles and runs it.
- **Remove a scope from `extraToolScopes` with its tool.** The list is trusted: a leftover scope is offered again
  with no warning, and a scope no role can hold (a typo) is dropped silently.
- **A hand-written tool calls `api.execute` and `api.entitySchemas`**, the engine's wired versions, never the
  handlers directly: output normalization and `transformOutput` would be skipped.
- **A new route of the feature** is added to `src/routes/manifest.json` and to `OPT_IN_CORE_ROUTES.mcpOAuth`,
  and answers 404 while `isMcpOAuthEnabled()` is false.
- **A new check of the allow-list** uses `isClientAllowed(clientId, allowedClientHosts())`. Do not read the
  config yourself: the fail-closed reading is in `readAllowList`.
- **Keep `connection-store.ts` free of project-config imports** (`@nextsparkjs/registries/*`, `config-client`):
  the PostgreSQL integration test loads it against a bare database. Who-may-do-it logic that needs the
  permission registry goes in `connections.ts`.
- **Anything involving two statements or two connections** (a race, a lock, a trigger) gets a case in
  `tests/node/oauth-connections-pg.test.ts`. A Jest test with mocked queries proves nothing about it.
- **A Better Auth upgrade**: re-read the column list at the top of migration 052 against the new version's
  schema, and run both node suites below.
- **Before asking for review of a change to this code**, run the end-to-end check (see *How to test*), locally or
  dispatched by hand on the branch, and say in the pull request that you did. This applies to any change to this
  code. For a change to the OAuth code paths (anything under `lib/mcp/oauth`, the auth plugins, the consent and team
  pages, the routes of the feature, migration 052) and for a Better Auth upgrade, also run the **full battery**
  locally, or tell the developer exactly how to run it (the commands are in *How to test*) and that they can
  dispatch it by hand with `gh workflow run mcp-oauth-full.yml --ref <branch>`. Say in the pull request what was
  run: the end-to-end check, the full battery, or neither and why. When you work on this code for someone, remind
  them of it: the unit suites pass with the seams between Better Auth, Next and the database broken.
- **The full battery is manual by decision of the project owner.** Never add `push`, `pull_request`, `schedule` or
  any other automatic trigger to `mcp-oauth-full.yml`, and never call it from another workflow.

## How to test

```bash
# Jest (queries mocked): from packages/core
pnpm test -- tests/jest/lib/mcp
pnpm test -- tests/jest/api/oauth-connections-route.test.ts tests/jest/components/auth/OAuthConsent.test.tsx
pnpm test -- tests/jest/lib/api/credential-rate-limit.test.ts tests/jest/lib/api/in-process-principal.test.ts

# PostgreSQL integration (real triggers and locks): from packages/core
npx tsx --test tests/node/oauth-connections-pg.test.ts
npx tsx --test tests/node/mcp-oauth-sign-in.test.ts
npx tsx --test tests/node/mcp-oauth-auth-graph.test.ts tests/node/core-routes.test.ts   # what lib/auth may load
pnpm test:node          # every node test

# The generator of mcp-scopes.ts: from the repository root
node --test packages/core/scripts/build/registry/__tests__/mcp-scopes.test.mjs

# One connection end to end against a built starter project: from the repository root (see below)
node scripts/auth/mcp-oauth-runtime-check.mjs --app <built project> --port 3990 --rls-database-url <nextspark_app URL>

# The full battery against the built apps/dev, by hand only: from the repository root (see below)
node scripts/auth/mcp-oauth-full-check.mjs --app apps/dev --port 3995 --rls-database-url <nextspark_app URL>
node scripts/auth/mcp-oauth-browser-check.mjs --app apps/dev --port 3995 --rls-database-url <nextspark_app URL>
```

- **Jest suites**: `tests/jest/lib/mcp/**` (engine, audit, tool generator, executor, and `oauth/`:
  allowed-clients, config, connections, consent-plugin, credentials, plugins, production-gate, purge,
  resource-server, revocation, scopes, sign-in-continuation, team-selection, tool-scopes), plus the route, consent screen, rate limit and principal suites
  above. The Better Auth OAuth packages are mocked (`tests/jest/__mocks__/better-auth-oauth.js`).
- **`tests/node/oauth-connections-pg.test.ts`** (29 cases) starts a throwaway cluster
  (`tests/node/_pg-cutover.ts`, `scripts/test/throwaway-postgres.cjs`), applies every core migration from
  nothing, and loads the real `connection-store.ts` and `purge.ts` against it. It needs `initdb`, `pg_ctl`
  and `postgres` on the PATH (`HAS_POSTGRES`) and is skipped otherwise: a skipped run is not a pass. It uses
  two clients and a `stillWaiting` helper to prove lock ordering (which statement waits for which). It also runs
  `revoke_oauth_scope` as the owner and as the app role, and `scripts/db/revoke-oauth-scope.mjs` as a process.
- **`tests/node/mcp-oauth-sign-in.test.ts`** runs real Better Auth and the real auth route in a child process
  against a throwaway cluster: an authorization goes on after password, Google and magic-link sign-in, and in
  production mode the discovery documents follow the database half of the gate. No server listens and no token
  reaches `/api/mcp`.
- **End to end: `scripts/auth/mcp-oauth-runtime-check.mjs`.** It starts a built starter project installed from
  the packed packages (`next start`, production mode, `features: { mcpOAuth: true }`) and walks one connection
  over HTTP: the two discovery documents -> `POST /api/mcp` with no credential (401 and its challenge) -> sign-in
  by email OTP -> a client registered by the signed-in user -> authorize with PKCE -> consent with one permission
  unticked -> token and its claims -> `tools/list`, a read and a write -> the tool of the unticked permission
  (403 `insufficient_scope`) -> refresh -> the connection in the settings API -> disconnect and confirm the token
  and the refresh token are refused. With `--rls-database-url` the server connects as `nextspark_app`, so
  row-level security applies to every request. It is the only layer that builds the feature as an installed
  project gets it.
  - **In CI**: the `mcp-oauth-runtime` job of the *Generated projects* workflow, on every pull request that
    changes a package.
  - **By hand on a branch**: `gh workflow run generated-projects.yml --ref <branch>`.
  - **Locally**: `pnpm setup:local` (a starter project in `../projects/test-local-packages`), set
    `features: { mcpOAuth: true }` in its `nextspark.config.ts`, a throwaway `DATABASE_URL` and
    `NEXT_PUBLIC_APP_URL=http://localhost:3990` in its `.env`, then `pnpm db:migrate`,
    `NEXTSPARK_AUTH_RUNTIME_ONLY=email,google pnpm build`, `ALTER ROLE nextspark_app LOGIN PASSWORD '...'` in
    that database, and from the repository
    `node scripts/auth/mcp-oauth-runtime-check.mjs --app ../projects/test-local-packages --port 3990 --rls-database-url <the nextspark_app URL>`.
    Never against a database other people use: it signs a user up and writes a task.
  - Its own tests: `node --test scripts/auth/mcp-oauth-runtime-check.test.mjs` (a stand-in server with one
    behaviour broken at a time).
- **The full battery: `scripts/auth/mcp-oauth-full-check.mjs` and `scripts/auth/mcp-oauth-browser-check.mjs`.**
  The first runs 184 checks over HTTP and SQL against the built `apps/dev` and its seeded sample users and teams:
  every protocol rule, refusal and state change (the sections are listed in the header of the script). The second
  drives Chromium (Playwright) through the pages: the happy path, a wrong password and then the right one, Deny on
  the consent screen, one permission unticked, and the consent screen making a small constant number of requests
  while it is held open. **It never runs automatically**; run it by hand when the change touches the OAuth code
  paths (see *When you change this code*), for a Better Auth upgrade, and before a release that advertises the
  feature.
  - **What it needs**: `psql` on the PATH; a PostgreSQL on this machine whose owner is a superuser (three checks
    switch triggers off; without it they are skipped and the run says so); `pnpm db:seed` (migrations and sample
    data); a build of `apps/dev` made with `MCP_OAUTH_ENABLED=true`. The HTTP script refuses any database host but
    localhost, 127.0.0.1 or ::1. It reads the sample users' password from `apps/dev/config/dev.config.ts`
    (`MCP_FULL_CHECK_PASSWORD` overrides it); never write that password anywhere.
    The browser check starts the server with `NEXTSPARK_DEMO_MODE=true`: `apps/dev` restricts registration by
    domain, and a production build then shows no password form on the login page without the demo mode. The
    variable is read when the server starts, so one build serves both scripts.
  - **What it changes**: it deletes every consent of the database, suspends and demotes a sample user, changes and
    restores a password, expires the signing key, and creates OAuth clients and tasks. **Never point it at a
    database other people use.** A second run on the same database passes.
  - **How long**: the HTTP script takes about 5 minutes, about 4 of them waiting: the token endpoint allows 20
    requests a minute and the script waits out each `429` (the rate limiter stays on), and it waits out the
    30-second reuse window of a refresh token. Do not shorten that by turning the limiter off.
  - **Locally**, from the repository root: `CYPRESS_INSTALL_BINARY=0 pnpm install --frozen-lockfile`;
    `pnpm build:cli && pnpm build:core`; `pnpm exec playwright install chromium`; an empty local database and an
    `apps/dev/.env` with `DATABASE_URL=postgresql://<superuser>@127.0.0.1:<port>/<database>?sslmode=disable`,
    `BETTER_AUTH_SECRET`, `CRON_SECRET` (random), `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` both
    `http://localhost:3995`, `PORT=3995`, `NEXT_PUBLIC_APP_NAME`, `EMAIL_FROM` and `EMAIL_FROM_NAME` (keep
    `?sslmode=disable`: in production mode a local PostgreSQL without SSL answers every request with 500);
    `pnpm db:seed`; in `apps/dev`, `MCP_OAUTH_ENABLED=true NEXTSPARK_AUTH_RUNTIME_ONLY=email,google NEXT_PUBLIC_APP_URL=http://localhost:3995 BETTER_AUTH_URL=http://localhost:3995 pnpm build`;
    `ALTER ROLE nextspark_app LOGIN PASSWORD '<password>'` in that database; then the two commands above, with
    `--rls-database-url 'postgresql://nextspark_app:<password>@127.0.0.1:<port>/<database>?sslmode=disable'`. The
    guide has the same steps: `packages/core/docs/06-authentication/14-mcp-browser-sign-in.md`, *The full battery*.
  - **By dispatch**: `gh workflow run mcp-oauth-full.yml --ref <branch>`. It runs both scripts (the second even if
    the first failed) and uploads their `--json` results. GitHub dispatches only a workflow that exists on the
    default branch; `--ref` picks the code it runs on.
- **A real client** is in no suite: Claude and ChatGPT register with a metadata document and renew and reconnect
  in their own ways. From Claude Code: `claude mcp add --transport http <name> <app-url>/api/mcp`, then `/mcp`
  to sign in. Better Auth's own limiter answers 429 to a bulk run of authorizations from one address.

## Known limits

- The production gate checks Redis and the database role and nothing else (not the list of accepted
  applications). A deployment that accepts a risk with `MCP_OAUTH_ACCEPT_RISKS` runs with it.
- A retired scope stays in the consents until the operator runs `nextspark mcp:revoke-scope`; nothing runs it.
- The values the scope list is generated from must be literals; a computed one stops the build of a project with
  the feature on.
- Run against Claude (web, desktop, mobile), Claude Code and ChatGPT (web). ChatGPT differs: `private_key_jwt`
  client authentication, asks for all of `scopes_supported` and keeps the list of the day the connector was
  created, renews before almost every call, shows a 403 for a missing scope as "connection expired, reconnect"
  and repeats the call by itself once the user reconnects with the missing permission. Claude Code: on a 403 its
  next sign-in asks for what it holds plus what was refused; it revokes its previous tokens when a new sign-in
  starts; removing the server from its config does not tell the server. Step-up completed with all three.
- The policy that cuts tokens to the active scopes (`oauthResource`, `resourceSeedMode: 'merge'`) is written by
  every instance at start, with no version: last start wins. In a gradual deployment an instance of the earlier
  version that starts late writes the earlier list back until one of the new version starts again. A change to
  the active list has to be deployed all at once, or with the earlier version drained.
- A renewal retried within the 30 seconds of the replay window across a deployment that changed the active list
  is refused with `invalid_grant`; the client has to authorize again.
- A hand-written tool that declares no `meta.requiredScopes` cannot be called through a connection (API keys
  are unaffected).
- `tools/list` shows every tool, including those the connection cannot use and the ones that declare nothing.
- If everything a client asks for is already consented, Better Auth shows no consent screen on reconnect.
- An API key is not bound to a team and does not expire by default; an OAuth connection is bound to one team
  and its token lives 10 minutes. The two models are not reconciled.
- A call the SDK rejects before the handler runs (arguments that fail the input schema) is not audited.

## Anti-Patterns

```typescript
// NEVER: forward the access token to another route or to a handler
headers.authorization = request.headers.get('authorization')  // issued for /api/mcp only

// CORRECT: the executor attaches the verified principal to the request it builds
attachInProcessPrincipal(request, ctx.principal)

// NEVER: take the team of an OAuth call from a header
const teamId = request.headers.get('x-team-id')

// CORRECT: the team is the token's claim, already in the context
const teamId = ctx.teamId

// NEVER: decide who manages connections by role name
if (role === 'owner' || role === 'admin') { /* ... */ }

// CORRECT: the team permission, so extended roles and teams.appRoleBypass count
hasTeamPermission(appRole, teamRole, MANAGE_CONNECTIONS)

// NEVER: trust the scopes a token carries
const scopes = String(claims.scope).split(' ')

// CORRECT: token ∩ consent ∩ what the role allows now (principalFromClaims)

// NEVER: treat a list that names no usable host as "no list"
if (!hosts.length) return true

// CORRECT: only undefined or [] is open (readAllowList)
```

```sql
-- NEVER: end a connection by revoking its tokens and leaving the consent
UPDATE "oauthRefreshToken" SET revoked = now() WHERE ...;

-- CORRECT: remove the consent; the trigger records the revocation and removes the tokens
DELETE FROM "oauthConsent" WHERE "userId" = $1 AND "clientId" = $2 AND "referenceId" = $3;
```

## Checklist

- [ ] Both credential paths still work, and a request with both is still refused
- [ ] New feature route: in `manifest.json`, in `OPT_IN_CORE_ROUTES.mcpOAuth`, 404 while the feature is off
- [ ] Session-only routes use `getAuthorizationSession`, never `authenticateRequest`
- [ ] Hand-written tool declares `meta.requiredScopes` (`[]` if it needs none) and uses `api.execute`; a scope no generated tool uses is in `extraToolScopes`
- [ ] What decides which tools exist is a literal in the config or the `mcp.ts`, read by `generators/mcp-scopes.mjs` and applied by `exposure.ts`
- [ ] Nothing in the graph of `lib/auth` imports the entity registry, the scope registry or `mcp-registry` (`mcp-oauth-auth-graph.test.ts`)
- [ ] A new endpoint of the authorization server is held by the production gate (`isHeldByProductionGate`)
- [ ] Consent scopes are bound on the server, not only in `OAuthConsent.tsx`
- [ ] A write or delete of a consent or a refresh token was checked against the triggers of migration 052
- [ ] Multi-statement work on OAuth tables runs inside `withServiceTransaction`, consent row first
- [ ] OAuth tables are read on the service connection
- [ ] The allow-list is still applied in its four places
- [ ] `connection-store.ts` imports no project configuration
- [ ] New race, lock or trigger has a case in `tests/node/oauth-connections-pg.test.ts`, run where
      `HAS_POSTGRES` is true
- [ ] Nothing listed under "Known limits" is described as done in docs or messages

## Related Skills

- `better-auth` - Better Auth configuration, plugins, the principal of a request
- `rate-limiting` - the `credential` tier and the shared count
- `permissions-system` - `settings.integrations`, `hasTeamPermission`, role scopes
- `database-migrations` - invariants as triggers, idempotent migrations
- `rls-enforcement` - service-only tables, `withServiceTransaction`
- `jest-unit` - when a mocked-query test is not enough; `tests/node/*-pg.test.ts`
- `nextjs-api-development` - session-only internal routes, feature-gated routes
- `entity-api` - the handlers every generated entity tool runs through
- `entity-system` - `access.api`, which decides what becomes a tool
- `anthropics-mcp-builder` - building an MCP server for another service
