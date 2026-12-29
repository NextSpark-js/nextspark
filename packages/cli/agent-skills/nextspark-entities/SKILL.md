---
name: nextspark-entities
description: "Covers NextSpark entities: config, fields, relations, child entities, hooks, metadata, access rules, the generated REST API, dashboard screens and typed client. Use when asked to add a resource, model, table with CRUD, field, relation or \"sub-items\" to the app."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark entities

An entity is a folder under `entities/`. From it the framework generates the REST API, the dashboard screens, the menu entry, search, the MCP tools and a typed client. Do not write routes, pages, forms, list components or a registry entry for plain CRUD.

## Rules

- The config file is `entities/<slug>/<slug>.config.ts`. There is no index or list of entities to edit: `pnpm dev` picks it up, and `pnpm build:registries` regenerates without the dev server. Never edit generated files.
- An entity needs four things outside its config, or it does not work: a migration, permissions in `config/permissions.config.ts` (without them every role gets `403`), message files, and API key scopes (below).
- Do not declare `id`, `userId`, `teamId`, `createdAt` or `updatedAt` as fields. The columns must exist in the table.
- Column names are camelCase and equal to the field names, quoted in SQL (`"dueDate"`).
- The table name is `tableName`, or the slug when it is not set.
- `access.shared: false` means each user sees only their own rows within the team; `true` means the whole team sees all rows.
- `access.public: true` allows anonymous reads, and only of rows whose `status` is `published`. List `access.publicFields`, or anonymous callers receive every column (`userId`, `teamId` included).
- `access.api: false` closes `/api/v1/<slug>` to API keys and removes the MCP tools. An object such as `{ read: true }` disables the other operations for every caller (`405`).
- API keys can only be created with scopes core knows or the project declares. For a new entity add its scopes in `config/app.config.ts`:

```ts
// inside the existing api: { ... } block
scopes: {
  'projects:read': 'Read projects',
  'projects:write': 'Create and update projects',
  'projects:delete': 'Delete projects',
},
```

## Minimal example

`entities/tasks/` in a starter project is a complete one. A new entity, `entities/projects/projects.config.ts`:

```ts
import { Folder } from 'lucide-react'
import type { EntityConfig, EntityField } from '@nextsparkjs/core/lib/entities/types'

const fields: EntityField[] = [
  {
    name: 'name',
    type: 'text',
    required: true,
    display: { label: 'Name', showInList: true, showInDetail: true, showInForm: true, order: 1 },
    api: { readOnly: false, searchable: true, sortable: true },
  },
  {
    name: 'status',
    type: 'select',
    required: false,
    defaultValue: 'active',
    options: [{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }],
    display: { label: 'Status', showInList: true, showInDetail: true, showInForm: true, order: 2 },
    api: { readOnly: false, searchable: false, sortable: true },
  },
]

export const projectEntityConfig: EntityConfig = {
  slug: 'projects',
  enabled: true,
  names: { singular: 'project', plural: 'Projects' },
  icon: Folder,
  access: { public: false, api: true, metadata: false, shared: true },
  ui: {
    dashboard: { showInMenu: true, showInTopbar: true, filters: [{ field: 'status', type: 'multiSelect' }] },
    public: { hasArchivePage: false, hasSinglePage: false },
    features: { searchable: true, sortable: true, filterable: true, bulkOperations: true, importExport: false },
  },
  fields,
}
```

Then:

1. Migration: a new file `entities/projects/migrations/001_projects_table.sql` with `id`, `userId`, `teamId`, the fields, `createdAt`, `updatedAt` and row-level security (skill `nextspark-database`).
2. Permissions, in `config/permissions.config.ts` under `entities` (actions `create`, `read`, `list`, `update`, `delete`; skill `nextspark-permissions`).
3. Messages: a new file `entities/projects/messages/<locale>.json` for every locale in `i18n.supportedLocales`, with the shape of `entities/tasks/messages/en.json`.
4. `pnpm db:migrate`, then `pnpm dev`.

## Fields and relations

Common `type` values: `text`, `textarea`, `number`, `boolean`, `date`, `datetime`, `email`, `url`, `json`, `select`, `multiselect`, `tags`, `richtext`, `markdown`, `file`, `image`, `media-library`, `user`, `relation`, `relation-multi`. Options: `defaultValue`, `validation` (a Zod schema), `min`, `max`, `maxLength`.

A relation stores the other record's id:

```ts
{ name: 'projectId', type: 'relation', required: false,
  relation: { entity: 'projects', titleField: 'name' },
  display: { label: 'Project', showInList: true, showInDetail: true, showInForm: true, order: 3 },
  api: { readOnly: false, searchable: false, sortable: false } }
```

## Child entities

Records that belong to one parent record (order lines, task notes). Folder `entities/<parent>/children/<child>/` with `<child>.config.ts` and its own `migrations/`.

- Export name ends in `ChildConfig`, typed `ChildEntityDefinition`, with `table` (the folder name), `fields` (a literal array), `showInParentView`, `hasOwnRoutes` and `display: { title, mode: 'table' }`.
- The database table is `<parent>_<child>`, with `id`, `"parentId"` (foreign key, `ON DELETE CASCADE`), the fields, `"createdAt"`, `"updatedAt"`. Give its migration a higher number than the one that creates the parent's table.
- No permissions of its own: reading needs `read` on the parent; create, update and delete need `update` on the parent. API key scopes are the parent's.
- API: `/api/v1/<parent>/<id>/child/<child>` (GET, POST) and `.../<childId>` (PUT, not PATCH; DELETE).
- A `childEntities` block in the parent config is something else (child rows inside the parent's payload) and adds no routes.

## Hooks

Business rules go in the config's `hooks`, so the dashboard, API, server actions and MCP all keep them. Keys: `beforeCreate`, `afterCreate`, `beforeUpdate`, `afterUpdate`, `beforeDelete`, `afterDelete`. In `beforeUpdate`, `data` holds only the changes; in `beforeDelete`, it is the id; `afterDelete` gets no `data`. `user.id` is who acts; `user.role` is always `member` there, so do not decide permissions with it. The keys for child entities, plan limits and flags are never called.

```ts
hooks: {
  beforeCreate: [
    async ({ data }) => {
      const input = data as { name: string }
      if (!input.name.trim()) return { continue: false, error: 'Name cannot be blank' }
      return { continue: true, data: { ...input, name: input.name.trim() } }
    },
  ],
},
```

## Metadata

`access.metadata: true` adds free key-value data and needs a `<table>_metas` table (`"entityId"`, `"metaKey"`, `"metaValue"` JSONB), as in `entities/tasks/migrations/002_task_metas.sql`. Read with `?metas=all`, write with a `metas` object in the body.

## Using it

- REST: `GET`/`POST /api/v1/<slug>`, `GET`/`PATCH`/`DELETE /api/v1/<slug>/<id>`. Query: `page`, `limit`, `search`, `sortBy`, `sortOrder`, and field names as filters. Every request has a team (`x-team-id`).
- In client components use the generated client instead of `fetch`: `api` from `@nextsparkjs/registries/entity-client`, and hooks such as `useProjectsList`, `useCreateProject` from `@nextsparkjs/registries/entity-client/projects.hooks`. On the server use server actions or your own service.
- Screens are at `/dashboard/<slug>`. Replace one only if needed, with a new file under `templates/dashboard/(main)/<slug>/`.

## Check

1. `pnpm db:migrate` succeeds and `pnpm build` passes.
2. Create, edit and delete a record at `/dashboard/<slug>`.
3. Sign in as a role without a permission and confirm the action is refused.

Docs: [quick start](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/04-entities/02-quick-start.md), [configuration](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/04-entities/03-configuration-reference.md), [typed client](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/05-api/21-typed-client-and-hooks.md).
