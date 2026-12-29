---
name: nextspark-permissions
description: "Covers NextSpark authorization: config/permissions.config.ts, team roles, permission checks on server and UI, superadmin and developer app roles, and teams. Use when asked who can do what, to add a role, restrict a button or action, fix a 403 permission denied, or change team behaviour."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark permissions

## Two kinds of role

- **Team role** (`owner`, `admin`, `member`, `viewer`, or your own): what a user can do inside one team. Permissions are about this.
- **App role** (`users.role`: `member`, `superadmin`, `developer`): platform administration. `superadmin` reaches `/superadmin`; `developer` can do everything a superadmin can, plus `/devtools`. Both bypass row-level security in the database.

## Rules

- All permissions are in `config/permissions.config.ts`. An entity config holds none.
- An entity with no entry there is unusable: every role gets `403`. Give `list` together with `read`.
- `owner` always has every entity permission, even if not listed. `roles: []` means owner only. `team.*` actions are read as written by the team screens: list `owner` in them.
- Never write `role === 'admin'` or `user.role === 'superadmin'` to authorize. Check a permission: it follows `teams.appRoleBypass`.
- The UI hides; the server decides. Check again in every route and action. The entity API, entity server actions and MCP already check: do not repeat it for them.
- A permission id is `<entity or scope>.<action>`, for example `projects.update`.

## Configure

```ts
import type { ThemePermissionsConfig } from '@nextsparkjs/core/lib/permissions/types'

export const PERMISSIONS_CONFIG_OVERRIDES: ThemePermissionsConfig = {
  entities: {
    projects: [
      { action: 'create', roles: ['owner', 'admin'] },
      { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
      { action: 'list', roles: ['owner', 'admin', 'member', 'viewer'] },
      { action: 'update', roles: ['owner', 'admin', 'member'] },
      { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    ],
  },
  features: [
    { action: 'reports.export', label: 'Export reports', roles: ['owner', 'admin'] },
  ],
}
```

In an existing project add to the file that is there; keep its `teams` and `entities` entries.

A custom team role (for example `editor`) goes in three places: `teams.availableTeamRoles` in `config/app.config.ts`, `roles.additionalRoles` (and `hierarchy`, `displayNames`) in the permissions config, and the `roles` arrays of what it may do.

## Check on the server

```ts
import { MembershipService } from '@nextsparkjs/core/lib/services'

export async function canExport(userId: string, teamId: string) {
  const membership = await MembershipService.get(userId, teamId)
  return membership.hasPermission('reports.export')
}
```

`userId` and `teamId` come from the authenticated request (`resolveTeamContext`, skill `nextspark-api`), never from input. `membership.role` is `null` for a non-member. `membership.canPerformAction(id)` also applies the plan's features and quotas and returns `{ allowed, reason, message }`.

## Check in the UI

```tsx
'use client'
import { usePermission } from '@nextsparkjs/core/lib/permissions/hooks'

export function ExportButton({ label }: { label: string }) {
  if (!usePermission('reports.export')) return null
  return <button>{label}</button>
}
```

It needs the team provider, which the dashboard has. `usePermissions({ canEdit: 'projects.update' })` checks several. The generated entity screens already hide what the role cannot do.

## App roles inside a team

`teams.appRoleBypass` in `config/app.config.ts`: `'developer'` (default) gives a developer every permission in teams they belong to; `'developer-and-superadmin'` adds superadmin; `'none'` makes both follow their team role. It never applies to a team they are not a member of.

Cross-team access for administrators through the API needs an elevated app role, membership of the system admin team and the header `x-admin-bypass: confirm-cross-team-access`. Do not build your own bypass.

## Teams

`teams.mode` in `config/app.config.ts`: `'multi-tenant'` (many teams, switcher), `'single-tenant'` (one organization), `'single-user'` (no teams shown). Data belongs to a team in every mode. `teams.options` has `maxMembersPerTeam`, `allowLeaveTeam`, `allowCreateTeams`.

Members, invitations, role changes and ownership transfer have screens, API routes and actions already. In client code, `useTeamContext` from `@nextsparkjs/core/contexts/TeamContext` gives `currentTeam`, `userTeams`, `switchTeam` and `isReady`.

## Ownership of records

`access.shared` in the entity config decides whether team members see each other's records. For finer rules use `access.ownershipFilter` (limit some roles to their own rows) and `access.fieldVisibility` (hide fields from roles), not code in pages.

## Check

1. Restart or wait for the dev server to regenerate.
2. As each role, try the allowed and the refused action, in the UI and against the API.

Docs: [team permissions](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/24-teams/06-permissions.md), [roles](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/06-authentication/06-permissions-and-roles.md).
