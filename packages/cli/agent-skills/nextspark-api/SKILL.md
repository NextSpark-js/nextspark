---
name: nextspark-api
description: "Covers a NextSpark project's own API: Route Handlers, authentication and API key scopes, team context, validation, errors, rate limits, server actions and MCP tools. Use when asked to add an endpoint, webhook, custom action, server action, rate limit or MCP tool."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark API

## First: do you need a route?

Every entity already has `/api/v1/<slug>` (CRUD, search, filters, permissions, scopes, rate limits), server actions and MCP tools. Put business rules in entity hooks (skill `nextspark-entities`). Write a route only for what is not CRUD.

## Rules

- A new route is a new file `routes/<path>/route.ts`, served at `/api/<path>` (`apiDir` in `nextspark.config.ts`; a project without `apiDir` uses the folder api). Never write in the generated app directory.
- `/api/v1/**` belongs to core: a project route there is refused. The one exception replaces an entity's handler, `templates/api/v1/<entity>/...`; your handler then owns auth, permissions, validation and hooks.
- The proxy does not protect `/api`. Every handler authenticates with `authenticateRequest`.
- Declare `requiredScope`. An API key on a route that declares none gets `403 SCOPE_NOT_DECLARED`. `allowAnyScope: true` is the explicit opt-out.
- A new scope must be declared in `config/app.config.ts` under `api.scopes`, or no key can be created with it. Prefer `<entity>:read|write|delete`: a scope that is not an entity's can be given only to keys of a superadmin or developer.
- Authentication is not authorization: resolve the team, check the permission, and filter SQL by `"teamId"`. A session passes every scope check.
- Never read the team id from the body; use `resolveTeamContext`.
- Wrap `POST`, `PUT`, `PATCH` and `DELETE` in `withRateLimitTier`: it also rejects cookie-authenticated writes from untrusted origins, which the automatic limit does not.

## Example

New file `routes/projects/[id]/archive/route.ts`, served at `POST /api/projects/<id>/archive`:

```ts
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  authenticateRequest,
  createAuthFailureResponse,
  resolveTeamContext,
} from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { MembershipService } from '@nextsparkjs/core/lib/services'
import { mutateWithRLS } from '@nextsparkjs/core/lib/db'

const Body = z.object({ reason: z.string().max(200).optional() })

const fail = (status: number, code: string, error: string) =>
  NextResponse.json({ success: false, error, code }, { status })

export const POST = withRateLimitTier(async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) => {
  const auth = await authenticateRequest(request, { requiredScope: 'projects:write' })
  if (!auth.success || !auth.user) return createAuthFailureResponse(auth)

  const teamId = await resolveTeamContext(request, auth)
  if (teamId instanceof NextResponse) return teamId

  const membership = await MembershipService.get(auth.user.id, teamId)
  if (!membership.hasPermission('projects.update')) {
    return fail(403, 'PERMISSION_DENIED', 'Permission denied')
  }

  const body = Body.safeParse(await request.json().catch(() => null))
  if (!body.success) return fail(400, 'VALIDATION_ERROR', 'Invalid request body')

  const { id } = await params
  const { rowCount } = await mutateWithRLS(
    `UPDATE "projects" SET status = 'archived' WHERE id = $1 AND "teamId" = $2`,
    [id, teamId],
    auth.user.id
  )
  if (!rowCount) return fail(404, 'NOT_FOUND', 'Project not found')

  return NextResponse.json({ success: true, data: { id } })
}, 'write')
```

Response shape, as core's: `{ success: true, data, info? }` or `{ success: false, error, code }`. Do not send database error messages to the caller.

`auth` gives `type` (`'session'` or `'api-key'`), `user` and `scopes`. `resolveTeamContext` takes the `x-team-id` header, then the session's active team, then the user's default team.

## Rate limits

- Routes under the project's API folder are already limited per client address: `GET` in tier `read`, writes in tier `write`. `export const rateLimit = false` turns that off for a module (for a signed webhook, for example, or wrap with tier `webhook`).
- Built-in tiers: `api`, `read`, `write`, `strict`, `auth`, `webhook`, `ingest`. Change numbers or add tiers in `rateLimit.tiers` of `config/app.config.ts` (a new tier needs `limit` and `windowMs`).
- API keys also have a per-key limit, applied by `authenticateRequest`.
- Counters are per process unless `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are both set.

## Webhooks

A webhook has no session: verify the provider's signature on the raw body (`await request.text()`) before anything else. Database calls without a `userId` bypass RLS, so scope them yourself.

## Server actions

For forms and client components, core has actions that take the user and active team from the session, check permissions and limits, and run hooks: `createEntity`, `updateEntity`, `deleteEntity`, `getEntity`, `listEntities`, `deleteEntities`. They return `{ success, data }` or `{ success: false, error }`. The module is not part of the stable API.

```ts
'use server'
import { createEntity } from '@nextsparkjs/core/lib/actions'

export async function addProject(name: string) {
  return createEntity('projects', { name }, { revalidatePaths: ['/dashboard/projects'] })
}
```

An action you write yourself is a public endpoint: read the session inside it and check the permission, as above.

## MCP

`/api/mcp` serves list/get/create/update/delete tools for every entity with `access.api`, authenticated with an API key (and its scopes); it answers one JSON-RPC message per request. In production it is off unless `MCP_ENABLED=true`. Do not write a server.

Customize one entity in a new file `entities/<slug>/mcp.ts`, default-exporting an object with `exclude`, `excludeOperations`, `describe`, `relaxRequired`, `transformInput`, `transformOutput` or `extraTools` (type `McpEntityOverride` from `@nextsparkjs/core/lib/mcp`; experimental). Extra tools call `api.execute` and declare `meta.requiredScopes`.

## Check

1. `pnpm build`, and read the scope warnings the preparation prints.
2. Call the route with no credential (401), with a key lacking the scope (403), with another team's id (403 or 404), and with a valid one.

Docs: [custom endpoints](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/05-api/04-custom-endpoints.md), [rate limiting](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/05-api/07-rate-limiting.md), [MCP server](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/05-api/20-mcp-server.md).
