# Entity Permission System

> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.

The permission system controls which users can perform which actions on each entity, integrating role-based control with the centralized permissions registry.

## Architecture Overview

Entity permissions are defined **centrally** in `permissions.config.ts`, not in individual entity config files. This provides a single source of truth for all permissions.

```
permissions.config.ts  →  Registry Generator  →  permissions-registry.ts  →  PermissionService
       ↓                                                                           ↓
   Define roles                                                              hasPermission()
   per action                                                                canPerformAction()
```

## Defining Entity Permissions

### In permissions.config.ts

All entity permissions are defined in the theme's `permissions.config.ts`:

```typescript
// permissions.config.ts
import type { ThemePermissionsConfig } from '@nextsparkjs/core/lib/permissions/types'

export const PERMISSIONS_CONFIG_OVERRIDES: ThemePermissionsConfig = {
  // Entity permissions - centralized definition
  entities: {
    customers: [
      { action: 'create', label: 'Create customers', description: 'Can create new customers', roles: ['owner', 'admin'] },
      { action: 'read', label: 'View customers', description: 'Can view customer details', roles: ['owner', 'admin', 'member', 'editor'] },
      { action: 'list', label: 'List customers', description: 'Can see the customers list', roles: ['owner', 'admin', 'member', 'editor'] },
      { action: 'update', label: 'Edit customers', description: 'Can modify customer information', roles: ['owner', 'admin'] },
      { action: 'delete', label: 'Delete customers', description: 'Can delete customers', roles: ['owner'], dangerous: true },
    ],
    tasks: [
      { action: 'create', label: 'Create tasks', roles: ['owner', 'admin', 'member'] },
      { action: 'read', label: 'View tasks', roles: ['owner', 'admin', 'member'] },
      { action: 'list', label: 'List tasks', roles: ['owner', 'admin', 'member'] },
      { action: 'update', label: 'Edit tasks', roles: ['owner', 'admin', 'member'] },
      { action: 'delete', label: 'Delete tasks', roles: ['owner', 'admin'], dangerous: true },
      { action: 'assign', label: 'Assign tasks', roles: ['owner', 'admin'] }, // custom action
    ],
  },

  // Feature permissions
  features: [...],

  // UI sections
  uiSections: [...],
}
```

> **Owner and `roles`:** `owner` receives every declared permission, including one declared with `roles: []` (read it as "no role except owner"). To keep an action from everyone else, list `['owner']`. See [How owner is resolved](../14-permissions/03-permission-service.md#how-owner-is-resolved).

### Permission ID Format

Entity permissions use the format `{entity}.{action}`:

- `customers.create`
- `customers.read`
- `tasks.delete`
- `posts.publish`

## Available Team Roles

The system uses team-based roles defined in `app.config.ts`:

| Role | Level | Description |
|------|-------|-------------|
| `owner` | 4 | Team owner, full control, all permissions |
| `admin` | 3 | Administrator, most permissions |
| `member` | 2 | Standard team member |
| `viewer` | 1 | Read-only access |
| `editor`* | Custom | Theme-defined custom role |

*Custom roles like `editor` are defined per-theme in `app.config.ts`

## Standard Actions

| Action | Description | Typical Roles |
|--------|-------------|---------------|
| `create` | Create new records | owner, admin, member |
| `read` | View record details | owner, admin, member, viewer |
| `list` | See records list | owner, admin, member, viewer |
| `update` | Modify records | owner, admin, member |
| `delete` | Delete records | owner, admin |

## Custom Actions

Define entity-specific actions beyond CRUD:

```typescript
entities: {
  posts: [
    // Standard CRUD
    { action: 'create', roles: ['owner', 'admin', 'member'] },
    { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
    { action: 'update', roles: ['owner', 'admin', 'member'] },
    { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    // Custom actions
    { action: 'publish', label: 'Publish Posts', roles: ['owner', 'admin'] },
    { action: 'schedule', label: 'Schedule Posts', roles: ['owner', 'admin'] },
  ],
  opportunities: [
    // ... CRUD ...
    { action: 'assign', label: 'Assign opportunities', roles: ['owner', 'admin'] },
    { action: 'move_stage', label: 'Move stage', roles: ['owner', 'admin'] },
    { action: 'close', label: 'Close opportunities', roles: ['owner', 'admin'] },
  ],
}
```

## Checking Permissions

### In API Routes

```typescript
import { MembershipService } from '@nextsparkjs/core/lib/services'

export async function POST(request: Request) {
  const membership = await MembershipService.get(userId, teamId)

  // Check permission (includes RBAC + billing layers)
  const result = membership.canPerformAction('customers.create')

  if (!result.allowed) {
    return NextResponse.json({ error: result.reason }, { status: 403 })
  }

  // Continue with creation...
}
```

### In Components

```typescript
'use client'

import { usePermission, usePermissions } from '@nextsparkjs/core/lib/permissions/hooks'

export function CustomerActions({ customer }) {
  const canUpdate = usePermission('customers.update')
  const canDelete = usePermission('customers.delete')

  // Or check multiple at once
  const { canUpdate, canDelete } = usePermissions({
    canUpdate: 'customers.update',
    canDelete: 'customers.delete',
  })

  return (
    <div>
      {canUpdate && <Button onClick={handleEdit}>Edit</Button>}
      {canDelete && <Button onClick={handleDelete} variant="destructive">Delete</Button>}
    </div>
  )
}
```

### Using PermissionService Directly

```typescript
import { PermissionService } from '@nextsparkjs/core/lib/services'

// O(1) lookup - pre-computed at build time
const canCreate = PermissionService.hasPermission('admin', 'customers.create')

// Get all permissions for a role
const adminPerms = PermissionService.getRolePermissions('admin')
```

## Row-Level Security (RLS)

RLS is the database-level security layer in PostgreSQL.

### Data per User (`shared: false`)

Each user sees only their records:

```sql
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tasks_select_own" ON "tasks"
  FOR SELECT
  USING ("userId" = auth.uid());
```

### Shared Data (`shared: true`)

All team members see all records:

```sql
CREATE POLICY "tasks_select_team" ON "tasks"
  FOR SELECT
  USING (
    "teamId" IN (
      SELECT "teamId" FROM "team_members"
      WHERE "userId" = auth.uid()
    )
  );
```

### Public Data (`public: true`)

Anonymous users can read:

```sql
CREATE POLICY "posts_select_public" ON "posts"
  FOR SELECT
  USING ("status" = 'published');
```

## Field-Level Access by Role

Permissions decide which actions a role can run; two `access` options decide which **fields** a role can read or write on an entity it can already reach. Neither changes anything for an entity that does not declare it.

```typescript
access: {
  shared: true,
  // Fields a role does not get back in list, read, create and update responses, and cannot send
  fieldVisibility: [{ roles: ['member'], hideFields: ['commissionRate'] }],
  // Fields a role cannot send on create (POST) or update (PATCH): 403 FIELD_MODIFICATION_DENIED
  ownershipFilter: {
    roles: ['member'],
    field: 'ownerId',
    fieldGuards: [{ roles: ['member'], denyFields: ['commissionRate'] }],
  },
}
```

- Both are keyed on the caller's role in the active team and apply alike to a session and an API key, through the REST routes, MCP and the server actions. An MCP connection made by browser sign-in (`features.mcpOAuth`) is handled as an API key here: inside the server it is a principal of type `'api-key'`, bound to the one team the user chose, with the scopes the user consented to cut down to what the user's role allows at that moment.
- A hidden field cannot be sent either: a create or update that carries it answers `403 FIELD_MODIFICATION_DENIED`, like a field in `denyFields`. The block editor does not show the SEO columns or sidebar fields the record came without.
- A hidden field cannot be used to filter, sort, search or list distinct values: for that role it behaves as a field that does not exist. A server action that lists without a team applies this for every role the user holds in any team, and strips each row with the role the user has in that row's team.
- The six SEO columns of a builder entity (`seoTitle`, `seoDescription`, `seoKeywords`, `ogImage`, `noindex`, `nofollow`) can be named in `hideFields` and `denyFields` like a declared field. The public page of an item is public data and does not follow these rules.
- Public requests follow `publicFields`, not `fieldVisibility`, and an admin bypass sees every field. See [`access.fieldVisibility`](./03-configuration-reference.md#accessfieldvisibility).
- Limit: `fieldVisibility` hides values, not their existence in constraints. If a hidden field has a unique constraint, a create or update that guesses its value can be answered with a conflict, which tells the caller the value exists.
- The dashboard edit form (`EntityFormWrapper`) does not render or send the fields the API left out of the record: a field absent from the GET cannot be edited from the form.

## Build-Time Registry

Permissions are pre-computed during build for O(1) runtime:

```bash
cd apps/dev && node ../../packages/cli/dist/cli.js prepare
```

This generates `.nextspark/registries/permissions-registry.ts` with:

- Pre-computed role matrices
- Category indices for UI
- Full matrix for Admin Panel visualization

## Permission Scenarios

### Scenario 1: Private Entity (Personal Tasks)

```typescript
entities: {
  tasks: [
    { action: 'create', roles: ['owner', 'admin', 'member'] },
    { action: 'read', roles: ['owner', 'admin', 'member'] },
    { action: 'update', roles: ['owner', 'admin', 'member'] },
    { action: 'delete', roles: ['owner', 'admin', 'member'] },
  ],
}
// Combined with access.shared: false in entity config
```

### Scenario 2: Shared Workspace Entity

```typescript
entities: {
  projects: [
    { action: 'create', roles: ['owner', 'admin'] },
    { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
    { action: 'update', roles: ['owner', 'admin'] },
    { action: 'delete', roles: ['owner'] },
  ],
}
// Combined with access.shared: true in entity config
```

### Scenario 3: Admin-Only Entity

```typescript
entities: {
  settings: [
    { action: 'read', roles: ['owner', 'admin'] },
    { action: 'update', roles: ['owner'] },
  ],
}
```

## Best Practices

1. **Define all permissions centrally** in `permissions.config.ts`
2. **Use `dangerous: true`** for destructive actions (delete, etc.)
3. **Owner gets all permissions** automatically (hardcoded in registry)
4. **Prefer explicit roles** over implicit hierarchy
5. **Combine RBAC with RLS** for defense in depth
6. **Test permissions** with different roles

## See Also

- **[Theme Permissions Configuration](../06-authentication/10-permissions-config.md)** - Full config reference
- **[Permission Service](../14-permissions/03-permission-service.md)** - API reference
- **[Teams Permissions](../10-teams/06-permissions.md)** - Team-level permissions
- **[Validation](./10-validation.md)** - Validation system

---

> **Important**: Entity permissions are now defined **exclusively** in `permissions.config.ts`. Defining permissions directly in `entity.config.ts` is deprecated and no longer supported.
