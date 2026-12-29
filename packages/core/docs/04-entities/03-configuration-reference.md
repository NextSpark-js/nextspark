# Configuration Reference: EntityConfig

This is the complete reference of every property available in `EntityConfig`. The configuration file is the heart of the entity system and fully defines an entity's behavior.

## General Structure

```typescript
interface EntityConfig {
  // 1. BASIC IDENTIFICATION
  slug: string
  enabled: boolean
  names: { singular: string; plural: string }
  icon: EntityIcon                // a lucide-react icon, or another icon component
  tableName?: string
  table?: { softDelete?: boolean }

  // 2. ACCESS AND SCOPE CONFIGURATION
  access: {
    public: boolean
    api: boolean | { read?: boolean; create?: boolean; update?: boolean; delete?: boolean }
    metadata: boolean
    shared: boolean
    basePath?: string
    publicFields?: string[]
    fieldVisibility?: { roles: string[]; hideFields: string[] }[]
    ownershipFilter?: { roles: string[]; field: string; linkedBy?: {...}; fieldGuards?: {...}[] }
  }

  // 3. UI/UX FEATURES
  ui: {
    dashboard: { showInMenu: boolean; showInTopbar: boolean; filters?: EntityFilterConfig[]; pageSize?: number }
    public: { hasArchivePage: boolean; hasSinglePage: boolean }
    features: { searchable: boolean; sortable: boolean; filterable: boolean; bulkOperations: boolean; importExport: boolean }
  }

  // 4. PERMISSIONS SYSTEM (centralized in permissions.config.ts)
  // Note: Permissions are NO LONGER defined in entity config files.
  // See: permissions.config.ts → entities.{entitySlug}

  // 5. INTERNATIONALIZATION
  i18n?: { fallbackLocale: SupportedLocale; loaders: Record<SupportedLocale, TranslationLoader> }

  // FIELDS
  fields: EntityField[]

  // OPTIONAL
  childEntities?: ChildEntityConfig
  idStrategy?: { type: 'uuid' | 'serial'; autoGenerate?: boolean }
  builder?: BuilderConfig
  taxonomies?: TaxonomiesConfig
  hooks?: EntityHooks
  isCore?: boolean
  source?: 'core' | 'project' | 'theme' | 'plugin'
}

// Filter configuration type
interface EntityFilterConfig {
  field: string                              // Field name (must have options)
  type: 'multiSelect' | 'singleSelect'       // Filter UI type
  label?: string                             // Label override
  urlParam?: string                          // URL param override
}
```

The full types are in `packages/core/src/lib/entities/types.ts`. `builder`, `taxonomies` and `hooks` have their own guides ([Page Builder](../18-page-builder/01-introduction.md), [Hooks and Lifecycle](./08-hooks-and-lifecycle.md)).

---

## 1. Basic Identification

### `slug` (required)

The slug is the **single source of truth** and defines every automatically derived name.

**Type:** `string`

**Used for:**
- URLs: `/dashboard/{slug}`
- API endpoints: `/api/v1/{slug}`
- Database table: `{slug}`
- Metadata table: `{slug}_metas`
- i18n namespace: `{slug}`

**Conventions:**
- Use lower case
- Plural (e.g. `tasks`, `products`, `users`)
- Separate words with hyphens if needed (e.g. `blog-posts`); an underscore is also valid (`campaign_members`): the slug starts with a lower-case letter and uses `a-z`, `0-9`, `-` and `_`
- The slug must equal the name of the entity's directory; `a_b` and `a-b` export the same contract names, so they cannot coexist
- If the slug changes (for example `campaign_members` to `campaign-members` with `nextspark migrate --rename-entity-slugs`), the table is kept through `tableName`, and the i18n namespace, the permission keys, the API key scopes and the `/api/v1/{slug}` URL change

```typescript
{
  slug: 'tasks'
  // Automatically derives:
  // - tableName: 'tasks'
  // - metaTableName: 'tasks_metas'
  // - apiPath: '/api/v1/tasks'
  // - i18nNamespace: 'tasks'
}
```

### `enabled` (required)

Controls whether the entity is active in the system.

**Type:** `boolean`

**Effect:**
- `true`: working entity, it appears in the navigation and its APIs are available
- `false`: disabled entity, it does not appear, and its API operations answer `405` (see [`access.api`](#accessapi))

```typescript
{
  enabled: true  // Active entity
}
```

### `names` (required)

Readable names shown in the UI.

**Type:** `{ singular: string; plural: string }`

**Used for:**
- `singular`: form and detail titles ("Edit Task", "New Product")
- `plural`: lists and navigation ("Tasks", "All Products")

```typescript
{
  names: {
    singular: 'task',      // "Create task", "Edit task"
    plural: 'Tasks'        // "All Tasks", "Tasks List"
  }
}
```

### `icon` (required)

Icon component for the UI (a Lucide React icon, or another icon library's component).

**Type:** `EntityIcon`

**Used in:**
- The navigation menu
- Breadcrumbs
- Page headers
- The quick-create dropdown

```typescript
import { CheckSquare, ShoppingBag, Users, Package } from 'lucide-react'

{
  icon: CheckSquare  // Check icon for tasks
}
```

**Recommended icons by type:**
- Tasks/Todos: `CheckSquare`, `ListTodo`
- Products: `ShoppingBag`, `Package`
- Users/Clients: `Users`, `UserCircle`
- Projects: `Folder`, `Briefcase`
- Documents: `FileText`, `File`

### `tableName` and `table` (optional)

`tableName` is the database table of the entity; unset, it is the `slug`. Set it when the table already exists under another name (for example after renaming a slug). `table.softDelete: true` makes deletes set `deletedAt` / `deletedBy` instead of removing the row (default `false`); the table needs those columns.

```typescript
{
  slug: 'campaign-members',
  tableName: 'campaign_members',  // the table keeps its name
  table: { softDelete: false }
}
```

---

## 2. Access and Scope Control

### `access` (required)

Defines the scope and availability of the entity.

**Type:** `{ public: boolean; api: boolean | {...}; metadata: boolean; shared: boolean; ... }`

### `access.public`

Is it accessible without authentication?

**Type:** `boolean`

**Behavior:**
- `true`: anonymous users can read (requires appropriate RLS)
- `false`: authenticated users only
- On an entity with `builder.enabled` and `access.basePath`, only `true` generates the public item and archive routes; with `false` or no value, `nextspark prepare` does not write them and reports it (`NS_HOST_ENTITY_NOT_PUBLIC`)

```typescript
{
  access: {
    public: false  // Authenticated users only
  }
}
```

**An entity with a `status` field lists only the rows whose status is `published`.** Anonymous reads of a public entity (its public list and archive page, and `GET /api/v1/<entity>` without a session or an API key) add `status = 'published'` in SQL, so drafts stay private by default. An entity whose `status` select has no `published` option (the starter's `tasks` has `todo`, `in-progress`, `review`, `done` and `blocked`) lists nothing publicly, whatever the table holds. Add a `published` option to the field to publish rows, or keep the entity private. `nextspark prepare` warns (`NS_HOST_ENTITY_STATUS_NO_PUBLISHED`) about a public entity whose `status` select, read from its config file and its `<entity>.fields.ts`, has no `published` option; the filter itself does not change.

**Note:** with `public: true`, public/unauthenticated reads enter with
`userId = null` → **service connection (RLS bypass)** and are filtered in SQL in the handler
(e.g. `status = 'published'`). They do **not** depend on the `anon` role: `TO anon` policies
only apply if you expose Supabase's Data API / PostgREST directly (see
[RLS → Enforcement Layer](../10-backend/03-rls-policies.md#enforcement-layer-beta167)).

### `access.api`

Does it have an external API with API keys?

**Type:** `boolean | { read?: boolean; create?: boolean; update?: boolean; delete?: boolean }`

**Behavior:**
- `true`: endpoints available with API key or session authentication
- `false`: closes external access only. API key requests to `/api/v1/<slug>` (every method and the child entity routes) answer `404 Entity not found`, like a slug that does not exist. The MCP server exposes no tools for that entity. Session requests (the dashboard) keep working
- `enabled: false` turns the entity off for both kinds of authentication: the operations of the entity and of its child routes answer `405`
- For an API key, a `relation` / `relation-multi` field to a closed entity (`access.api: false`, `enabled: false` or an `access.api` object without `read`) always answers `400 INVALID_REFERENCE`, whether or not the id exists, and does not query that table: the answer does not say whether the id exists. With a session it is validated against what the user sees, as always
- `GET /api/v1/patterns/<id>/usages` with an API key shows the usages of a closed entity only with `entityType` and `entityId` (no title, name, email, slug or status); with a session it returns every field
- An MCP connection made by browser sign-in (`features.mcpOAuth`, opt-in) counts as an API key for all of these rules: inside the server it is a principal of type `'api-key'` with an `oauth` field, so `access.api`, the scopes (`<entity>:read|write|delete`) and the external-caller rules apply to it alike. The tools the MCP server generates for the entity are the same with either credential. See [MCP server](../05-api/20-mcp-server.md)

```typescript
{
  access: {
    api: true  // External API available
  }
}
```

#### Access by operation

An object serves only the generic API operations it enables, the same for session and API key. **A missing key is `false`** (fail-closed: whoever uses the object is narrowing access) and an unknown key is a configuration error that fails `nextspark prepare` and the entity's registration.

| Method | Operation |
|---|---|
| `GET` (list, detail, search, filters, `distinct`, `ids`, metadata, `?children=`) | `read` |
| `POST` | `create` |
| `PATCH` | `update` |
| `DELETE` | `delete` |
| child routes: `GET` | `read` |
| child routes: `POST` / `PUT` / `DELETE` | `update` (changing a child is updating the parent) |

A disabled operation answers `405` with an `Allow` header listing the methods enabled on that route, before authenticating, reading the body or touching the database. The OpenAPI document, the devtools API explorer and the MCP server's tools list only the enabled operations. `true` and `false` mean what they always did.

**Scope:** the object also closes the operations of the dashboard and of the generic server actions: the writes (`createEntity`, `updateEntity`, `deleteEntity`, `deleteEntities`) and, without `read`, the reads (`getEntity`, `listEntities`, `entityExists`, `countEntities`). They all answer `Operation not supported for this entity`. The buttons for those actions are hidden with role permissions or pointed at your own route.

**When to close the generic writes:** when every write has to go through rules the generic CRUD does not know, such as a state machine, fields that are immutable from a given state, or effects that must run in the same request. Leave the generic reads (lists, detail, relation selectors) and send the writes through a route of your own:

```typescript
// entities/orders/orders.config.ts
{
  slug: 'orders',
  access: {
    api: { read: true }  // generic GET; POST, PATCH and DELETE answer 405
  }
}

// app/api/orders/[id]/ship/route.ts: your own route applies the state and the effects
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // authenticate, validate the "paid" -> "shipped" transition, write and trigger the effects
}
```

### `access.metadata`

Does it support the metadata system?

**Type:** `boolean`

**Behavior:**
- `true`: the entity uses a `{slug}_metas` table, which your migrations create (see [Quick Start, Step 8](./02-quick-start.md#step-8-create-the-table-in-the-database))
- `false`: no metadata support

```typescript
{
  access: {
    metadata: true  // tasks_metas table available
  }
}
```

**Benefits:**
- Dynamic fields without a migration
- Data extensible per user
- Flexible schema

### `access.shared`

Is it shared between users?

**Type:** `boolean`

**Behavior:**
- `false`: each user sees only their own records (`userId` filter)
- `true`: every user sees every record (no `userId` filter)

```typescript
{
  access: {
    shared: false  // CASE 1: only my tasks (default)
  }
}

{
  access: {
    shared: true   // CASE 2: all the workspace's tasks
  }
}
```

**Use cases:**
- `shared: false` → personal tasks, a user's products
- `shared: true` → global categories, system settings

### `access.publicFields`

The fields a request without a session gets from a public entity (`access.public: true`).

**Type:** `string[] | undefined`

**Behavior:**
- A response to a request without a session carries only these fields (list and read). Signed-in requests get every field
- The same list decides what a request without a session can use: it can filter, sort, search and project (`fields`, `distinct`, `dateField`) only by a field on the list. A field that is not on it is treated as a field that does not exist (`INVALID_FILTER`, `INVALID_SORT_FIELD`, `INVALID_SEARCH_FIELD`, `INVALID_FIELD`), and the default `search` leaves it out of the fields it matches. The taxonomy fields and `parentId` count as fields that are not on the list unless you name them, and `teamId` and `userId` cannot be used to sort unless you name them
- `categoryId`, `taxonomyId` and `taxonomyType` filter only by the taxonomies whose field is on the list; with none on it they answer `INVALID_FILTER`
- `status` can always be sent as a filter: a request without a session already gets only `published` items. `id`, `createdAt` and `updatedAt` can always be used to sort (the public archive pages order by `createdAt`), and only to sort
- The public archive page offers as sortable only the fields on the list and the two dates, and shows its search form only when one of the default search fields (`name`, `title`, `slug`, `content`) is on it
- An `x-team-id` header still narrows an anonymous list to that team's published items
- A read hook that adds a field of the entity that is not on the list does not reach a request without a session: add it to the list
- Without the option (or with an empty list) every field is returned and usable, as before

```typescript
{
  access: {
    public: true,
    publicFields: ['title', 'slug', 'excerpt', 'publishedAt']
  }
}
```

### `access.fieldVisibility`

Fields that a team role does not receive from the entity's API.

**Type:** `Array<{ roles: string[]; hideFields: string[] }> | undefined`

**Behavior:**
- The `hideFields` fields do not appear in the list, read, create and update responses, whether through REST, MCP or server actions (`GenericEntityService`)
- They cannot be sent either: a `POST` or `PATCH` with a field hidden from the role answers `403 FIELD_MODIFICATION_DENIED` and writes nothing (the server actions throw the same message)
- They are no use for filtering, sorting, searching or asking for distinct values (`distinct`) either: for that role they are treated as fields that do not exist (`INVALID_FILTER`, `INVALID_SORT_FIELD`, `INVALID_SEARCH_FIELD`, `INVALID_FIELD`)
- It only applies to authenticated requests with a role in the team: a public request is governed by [`access.publicFields`](#accesspublicfields), and the administrator bypass sees every field. If a field is in `publicFields` and in `hideFields`, a public request receives it and a member with that role does not
- Roles that are not listed see every field; without the option, nothing changes

```typescript
{
  access: {
    fieldVisibility: [
      { roles: ['member', 'viewer'], hideFields: ['commissionRate', 'internalNotes'] }
    ]
  }
}
```

In the server actions, a `list` without a team applies this for every role the user has in any team, and trims each row with the role they have in that row's team.

Limit: a guessed value in a hidden field with a unique constraint can reveal that it exists through the conflict that creating or updating returns.

It does not cover the data other parts add to the response, such as the children requested with `child` and the metadata.

### `access.ownershipFilter.fieldGuards`

Fields that a team role cannot send when **creating** (`POST`) or **updating** (`PATCH`) a record.

**Type:** `Array<{ roles: string[]; denyFields: string[] }> | undefined`

**Behavior:**
- If the body carries any of the `denyFields` for that role, the API answers `403 FIELD_MODIFICATION_DENIED` and writes nothing (the server actions throw the same message)
- It applies the same to a session and to an API key, according to the user's real role in the team
- It is declared inside `ownershipFilter`, but it is evaluated even if the role is not in `ownershipFilter.roles`

```typescript
{
  access: {
    ownershipFilter: {
      roles: ['member'],
      field: 'ownerId',
      fieldGuards: [{ roles: ['member'], denyFields: ['commissionRate'] }]
    }
  }
}
```

### `access.basePath`

Defines the base URL for public entities with the Page Builder enabled.

**Type:** `string | undefined`

**Behavior:**
- It only applies to entities with `builder.enabled: true`
- The system uses **longest-match-first** to resolve URLs
- Public URLs are generated as `{basePath}/{slug}`

```typescript
// Pages - renders at /[slug]
{
  access: {
    public: true,
    basePath: '/'  // /about, /contact, /pricing
  }
}

// Posts - renders at /blog/[slug]
{
  access: {
    public: true,
    basePath: '/blog'  // /blog/hello-world, /blog/my-post
  }
}

// Tutorials - renders at /tutorials/[slug]
{
  access: {
    public: true,
    basePath: '/tutorials'  // /tutorials/getting-started
  }
}
```

**Rules:**
- It must start with `/`
- It only applies to builder-enabled entities
- Longer paths take priority (longest-match-first)

**URL resolution:**

| Entity | basePath | Public URLs |
|--------|----------|-------------|
| Pages | `/` | `/about`, `/contact`, `/pricing` |
| Posts | `/blog` | `/blog/hello-world`, `/blog/my-post` |
| Docs | `/docs` | `/docs/getting-started`, `/docs/api-reference` |

**Archive Pages:**

When the URL matches the basePath exactly (e.g. `/blog`), an archive page with all the published items is shown. It requires `ui.public.hasArchivePage: true`.

---

## 3. UI/UX Features

### `ui` (required)

Controls how the entity is shown and behaves in the interface.

**Type:** `{ dashboard: {...}; public: {...}; features: {...} }`

### `ui.dashboard`

Configuration for the dashboard area.

**Type:** `{ showInMenu: boolean; showInTopbar: boolean; filters?: EntityFilterConfig[]; pageSize?: number }`

```typescript
{
  ui: {
    dashboard: {
      showInMenu: true,      // Appears in the sidebar menu
      showInTopbar: true,    // Appears in the quick-create dropdown
      pageSize: 25,          // Rows per page in the list (optional, 10 by default, at most 100)
      filters: [             // List filters (optional)
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect' }
      ]
    }
  }
}
```

**`showInMenu`:**
- `true`: item visible in the main navigation
- `false`: no menu entry (useful for internal entities)

**`showInTopbar`:**
- `true`: quick create button in the header
- `false`: no quick-create

**`pageSize`:** (optional)
- Rows the dashboard list asks for per page (10 by default, between 1 and 100). The list asks the server for one page at a time, with search, filters and sorting applied on the server
- Columns with `api.sortable: true` sort when you click their header

**`filters`:** (optional)
- Array of filter configurations for the list view
- Filters sync with the URL automatically (shareable, back/forward works)
- The options are derived automatically from `field.options`
- It requires `ui.features.filterable: true` to be active

**EntityFilterConfig:**

| Property | Type | Required | Description |
|-----------|------|-----------|-------------|
| `field` | string | ✅ | Field name (must exist in fields[] and have options) |
| `type` | 'multiSelect' \| 'singleSelect' | ✅ | Filter UI type |
| `label` | string | ❌ | Custom label (default: field.display.label) |
| `urlParam` | string | ❌ | Custom URL parameter (default: field.name) |

The type also accepts `'dateRange'` and `'numberRange'`, but the list does not apply them yet: use `multiSelect` or `singleSelect`.

**Example with filters:**

```typescript
{
  ui: {
    dashboard: {
      showInMenu: true,
      showInTopbar: true,
      filters: [
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect', label: 'Priority' },
        { field: 'categoryId', type: 'multiSelect', label: 'Category' }
      ]
    },
    features: {
      filterable: true  // ⚠️ Required to activate filters
    }
  }
}
```

**Resulting URL:** `/dashboard/tasks?status=todo,in-progress&priority=high`

### `ui.public`

Configuration for public pages.

**Type:** `{ hasArchivePage: boolean; hasSinglePage: boolean }`

```typescript
{
  ui: {
    public: {
      hasArchivePage: true,   // /blog/posts page
      hasSinglePage: true     // /blog/posts/[slug] page
    }
  }
}
```

**`hasArchivePage`:**
- `true`: generates a public list
- `false`: no list page

**`hasSinglePage`:**
- `true`: generates a public detail page
- `false`: no detail page

**Use cases:**
- Blog posts: both `true`
- Private tasks: both `false`
- Portfolio projects: `hasArchivePage: true`, `hasSinglePage: true`

### `ui.features`

Functional features of the entity.

**Type:**
```typescript
{
  searchable: boolean
  sortable: boolean
  filterable: boolean
  bulkOperations: boolean
  importExport: boolean
}
```

```typescript
{
  ui: {
    features: {
      searchable: true,       // Included in global search
      sortable: true,         // Not read: columns sort by api.sortable
      filterable: true,       // Filters show when ui.dashboard.filters is set
      bulkOperations: true,   // Row selection and bulk delete
      importExport: false     // Not read by core: there is no CSV import/export
    }
  }
}
```

**`searchable`:**
- Includes the entity in the dashboard's global search
- Searches the fields with `api.searchable: true`

**`sortable`:**
- No code reads it. A column sorts when its field has `api.sortable: true`
- Keep it `true` for an entity that has sortable fields, so the file says what the list does

**`filterable`:**
- Switches the list's filters on, but they only appear when `ui.dashboard.filters` has at least one entry (`EntityListWrapper` asks for both)
- It does not generate filters from the field types: you list each one in `ui.dashboard.filters`

**`bulkOperations`:**
- Shows the row-selection checkboxes and the bulk delete action of the list

**`importExport`:**
- Required by the type, but no code in core reads it: there are no CSV import/export buttons. Set it to `false`

---

## 4. Permissions System

> **Important:** entity permissions are defined **exclusively** in `permissions.config.ts`. Defining permissions directly in `entity.config.ts` is **no longer supported**.

**Location:** `config/permissions.config.ts`

```typescript
// permissions.config.ts - THE ONLY PLACE TO DEFINE PERMISSIONS
export const PERMISSIONS_CONFIG_OVERRIDES: ThemePermissionsConfig = {
  entities: {
    tasks: [
      { action: 'create', roles: ['owner', 'admin', 'member'] },
      { action: 'read', roles: ['owner', 'admin', 'member'] },
      { action: 'list', roles: ['owner', 'admin', 'member'] },
      { action: 'update', roles: ['owner', 'admin', 'member'] },
      { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    ],
  },
}
```

**Available team roles:**

| Role | Level | Description |
|-----|-------|-------------|
| `owner` | 100 | Team owner, full control |
| `admin` | 50 | Administrator, most permissions |
| `member` | 10 | Standard member |
| `viewer` | 1 | Read only |
| `editor`* | Custom | Custom role defined by the project |

*Custom roles are defined in `permissions.config.ts → roles`

**Validation:**
- Applied automatically in the entity APIs through `checkPermission()`
- Checked in UI components through `usePermission()`
- Integrated with RLS in the database

**Examples by scenario:**

```typescript
// Private entity (each user sees only their own records)
entities: {
  tasks: [
    { action: 'create', roles: ['owner', 'admin', 'member'] },
    { action: 'read', roles: ['owner', 'admin', 'member'] },
    { action: 'update', roles: ['owner', 'admin', 'member'] },
    { action: 'delete', roles: ['owner', 'admin', 'member'] },
  ],
}

// Shared entity with differentiated access
entities: {
  projects: [
    { action: 'create', roles: ['owner', 'admin'] },
    { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
    { action: 'update', roles: ['owner', 'admin'] },
    { action: 'delete', roles: ['owner'], dangerous: true },
  ],
}

// Admin-only entity
entities: {
  settings: [
    { action: 'read', roles: ['owner', 'admin'] },
    { action: 'update', roles: ['owner'] },
  ],
}
```

The examples above leave out `list` for brevity; an entity that shows a list screen needs it too (see [Quick Start, Step 9](./02-quick-start.md#step-9-give-the-roles-their-permissions)).

See **[Permissions](./09-permissions.md)** for the complete documentation of the permissions system

---

## 5. Internationalization

### `i18n` (optional, recommended)

Multi-language translation configuration. Without it the entity shows the texts of its config (`names`, `display.label`, ...).

**Type:**
```typescript
{
  fallbackLocale: SupportedLocale
  loaders: Record<SupportedLocale, TranslationLoader>
}
```

**SupportedLocale:** `'en' | 'es'`

```typescript
{
  i18n: {
    fallbackLocale: 'en',
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json')
    }
  }
}
```

**`fallbackLocale`:**
- Default language if the translation does not exist
- Usually `'en'`

**`loaders`:**
- Dynamic functions that load JSON files
- Lazy loading for performance
- One loader per supported language

**Structure of the translation files:**

The entity's catalog (`messages/<locale>.json`) is loaded under the `{slug}` namespace. The dashboard reads from it the
name of the entity and the texts of each field (list, form, detail, filters, navigation, search and quick
create):

```json
{
  "entity": {
    "singular": "tarea",
    "plural": "Tareas"
  },
  "fields": {
    "title": {
      "label": "Título",
      "placeholder": "Ingresa el título de la tarea...",
      "description": "El título de la tarea"
    },
    "status": {
      "label": "Estado",
      "options": {
        "todo": "Por hacer",
        "in-progress": "En progreso"
      }
    }
  },
  "actions": { "...": "texts of the entity itself" }
}
```

(This is a Spanish catalog, `messages/es.json`: its values are Spanish on purpose.)

| Key | Replaces in the config |
|-------|------------------------|
| `entity.singular`, `entity.plural` | `names.singular`, `names.plural` |
| `fields.<field>.label` | `display.label` (a declared `display.labelKey` wins) |
| `fields.<field>.placeholder` | `display.placeholder` |
| `fields.<field>.description` | `display.description` |
| `fields.<field>.options.<value>` | the `label` of the option with that `value` |

**The config is the source and the fallback:** if the active language's catalog lacks a key, the config's text is
shown, with no errors or raw keys. An entity without a catalog looks the same as before. The singular follows the config's
convention: lower case, because it appears inside sentences ("Add task"); in German it is capitalized, like every
noun, and it is shown that way inside sentences too.

The title of the detail and edit pages is the record's own: its `title` or `name`, otherwise the first text field
of the list, and the entity's name only when the record has none.

In code, `localizeEntityConfig(config, t)` (`@nextsparkjs/core/lib/entities/entity-text`) returns the config with those
texts in the language of `t`, a translator rooted at the catalog (`useTranslations()` or `getTranslations()`); in a client
component, `useLocalizedEntityConfig(config)` (`@nextsparkjs/core/hooks/useEntityText`). `useEntityConfig`,
`useEnabledEntities` and the dashboard navigation already apply it.

---

## 6. Fields

### `fields` (required)

Array of the entity's field definitions.

**Type:** `EntityField[]`

> **⚠️ System Fields**: the `id`, `createdAt`, `updatedAt`, `userId` and `teamId` fields are **implicit** and must NOT be declared in this array. The system handles them automatically. See [System Fields](./04-field-types.md#system-fields-implicit) for details.

See [Field Types](./04-field-types.md) for the complete documentation of field types.

```typescript
{
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
      display: {
        label: 'Title',
        description: 'Task title',
        placeholder: 'Enter title...',
        showInList: true,
        showInDetail: true,
        showInForm: true,
        order: 1,
        columnWidth: 12
      },
      api: {
        searchable: true,
        sortable: true,
        readOnly: false
      }
    }
    // ... more fields
  ]
}
```

**EntityField properties:**

| Property | Type | Required | Description |
|-----------|------|-----------|-------------|
| `name` | string | ✅ | Field name (database column) |
| `type` | EntityFieldType | ✅ | Data type |
| `required` | boolean | ✅ | Mandatory field |
| `defaultValue` | any | ❌ | Default value |
| `validation` | ZodSchema | ❌ | Zod validation schema |
| `display` | FieldDisplay | ✅ | UI configuration |
| `api` | FieldAPI | ✅ | API configuration |
| `options` | FieldOption[] | ❌ | Options (for select/multiselect) |
| `relation` | RelationConfig | ❌ | Relation configuration |

---

## 7. Optional Properties

### `childEntities`

Child rows inside the body of a create or an update of this entity, for the API contracts. It adds no routes and no section to the detail page: those come from a folder, `entities/<parent>/children/<child>/`. See [Child Entities](./06-child-entities.md).

**Type:** `ChildEntityConfig | undefined`

```typescript
{
  childEntities: {
    'comments': {
      table: 'task_comments',
      fields: [...],
      showInParentView: true,
      hasOwnRoutes: false,
      display: {...}
    }
  }
}
```

### `idStrategy`

ID generation strategy.

**Type:** `{ type: 'uuid' | 'serial'; autoGenerate?: boolean } | undefined`

```typescript
{
  idStrategy: {
    type: 'uuid',           // UUID (default) or serial
    autoGenerate: true      // Auto-generate (default: true)
  }
}
```

**Options:**
- `uuid`: random UUID v4 (recommended)
- `serial`: auto-incrementing integer

**Use cases:**
- `uuid`: for distributed data, public APIs, security
- `serial`: for readable sequential IDs (e.g. Order #1234)

### `isCore`

Marks a core system entity.

**Type:** `boolean | undefined`

```typescript
{
  isCore: true  // Fundamental system entity
}
```

**Effect:**
- None at runtime: no code reads `isCore`; it only labels the entity
- A project can still override a core entity (`patterns`, for example) by declaring one with the same slug. What the build refuses is a *new* entity named like a core API namespace (`cron`, `auth`, `billing`)

### `source`

Origin of the entity.

**Type:** `'core' | 'project' | 'theme' | 'plugin' | undefined`

```typescript
{
  source: 'project'  // Defined in this project
}
```

**Values:**
- `core`: the base system
- `project`: the project itself
- `theme`: the active theme
- `plugin`: a specific plugin

---

## Automatic Slug Derivations

The system automatically derives several names from the `slug`:

```typescript
slug: 'tasks'

// Derives:
// ↓
tableName: 'tasks'
metaTableName: 'tasks_metas'
apiPath: '/api/v1/tasks'
i18nNamespace: 'tasks'
foreignKey: 'entityId' (generic for every entity in metadata)
```

**You do not need to configure:**
- Table names
- API routes
- Translation namespaces
- Foreign keys in metadata

---

## Complete Commented Example

```typescript
import { CheckSquare } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { taskFields } from './tasks.fields'

export const taskEntityConfig: EntityConfig = {
  // 1. BASIC IDENTIFICATION
  slug: 'tasks',           // → Derives tableName, apiPath, etc.
  enabled: true,           // Active entity
  names: {
    singular: 'task',      // UI singular
    plural: 'Tasks'        // UI plural
  },
  icon: CheckSquare,       // Lucide icon

  // 2. ACCESS CONTROL
  access: {
    public: false,         // Authenticated only
    api: true,             // External API available
    metadata: true,        // Supports metadata
    shared: false          // Each user sees their own tasks
  },

  // 3. UI/UX
  ui: {
    dashboard: {
      showInMenu: true,    // In the sidebar menu
      showInTopbar: true,  // Quick-create
      filters: [           // URL-synced filters
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect' }
      ]
    },
    public: {
      hasArchivePage: false,  // No public list
      hasSinglePage: false    // No public detail
    },
    features: {
      searchable: true,    // In global search
      sortable: true,      // Sorting allowed
      filterable: true,    // Filtering allowed (⚠️ required for ui.dashboard.filters)
      bulkOperations: true, // Bulk operations
      importExport: false  // Not read by core
    }
  },

  // 4. PERMISSIONS (defined centrally)
  // This entity's permissions are defined in:
  // config/permissions.config.ts → entities.tasks

  // 5. I18N
  i18n: {
    fallbackLocale: 'en',
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json')
    }
  },

  // FIELDS (imported)
  fields: taskFields,

  // OPTIONAL
  idStrategy: {
    type: 'uuid',
    autoGenerate: true
  },
  source: 'theme'
}
```

---

## Quick Reference: Properties by Use Case

### Private Entity (e.g. personal Tasks)

```typescript
// entity.config.ts
{
  access: { public: false, shared: false },
  ui: { public: { hasArchivePage: false, hasSinglePage: false } },
}
// permissions.config.ts → entities.tasks
```

### Shared Entity (e.g. Team Wiki)

```typescript
// entity.config.ts
{
  access: { public: false, shared: true },
  ui: { public: { hasArchivePage: false, hasSinglePage: false } },
}
// permissions.config.ts → entities.wiki with roles: ['owner', 'admin', 'member', 'viewer']
```

### Public Entity (e.g. Blog Posts)

```typescript
// entity.config.ts
{
  access: { public: true, shared: true },
  ui: { public: { hasArchivePage: true, hasSinglePage: true } },
}
// permissions.config.ts → entities.posts
```

### Admin-Only Entity (e.g. System Settings)

```typescript
// entity.config.ts
{
  access: { public: false, shared: true },
  ui: { dashboard: { showInMenu: false }, public: { ... } },
}
// permissions.config.ts → entities.settings with roles: ['owner', 'admin'] only
```

---

## Next Steps

1. **[Field Types](./04-field-types.md)** - Available field types
2. **[Relationships](./05-relationships.md)** - Connect entities
3. **[Child Entities](./06-child-entities.md)** - Parent-child relationships
4. **[Permissions](./09-permissions.md)** - The permissions system in detail

---

> 💡 **Tip**: use the `tasks` configuration in `entities/tasks/tasks.config.ts` as a reference for a complete implementation.
