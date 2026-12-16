# Building Your First Feature

In this tutorial you add a **Projects** entity to a new project: a database table, the entity files, translations in English and Spanish, permissions, and sample data. You write no API route and no page: NextSpark generates `/api/v1/projects` and the dashboard screens from the entity config.

**Time:** about 20 minutes.

## Before you start

- A project created with `create-nextspark-app` (the `starter` template), with its `.env`, and a PostgreSQL database that has the project's migrations applied (`pnpm db:migrate`). See the [Setup Guide](./02-setup.md).
- A user to log in with. `pnpm db:seed` creates the ones in `devKeyring` (`config/dev.config.ts`): `superadmin@nextspark.dev` and `developer@nextspark.dev`, with the password that file lists.
- `pnpm dev` running.

Every path and command is relative to the project root. The project is root-first: your code lives in `entities/`, `config/`, `messages/` and `templates/`, and `@nextsparkjs/core` comes from npm.

## 1. Create the entity files

An entity lives in `entities/<slug>/`. The starter ships `entities/tasks/` as a reference.

```bash
mkdir -p entities/projects/messages entities/projects/migrations
```

**`entities/projects/projects.fields.ts`**

```typescript
import type { EntityField } from '@nextsparkjs/core/lib/entities/types'

export const projectFields: EntityField[] = [
  {
    name: 'name',
    type: 'text',
    required: true,
    display: { label: 'Name', placeholder: 'Project name...', showInList: true, showInDetail: true, showInForm: true, order: 1, columnWidth: 12 },
    api: { searchable: true, sortable: true, readOnly: false },
  },
  {
    name: 'description',
    type: 'textarea',
    required: false,
    display: { label: 'Description', placeholder: 'What is this project about?', showInList: false, showInDetail: true, showInForm: true, order: 2, columnWidth: 12 },
    api: { searchable: true, sortable: false, readOnly: false },
  },
  {
    name: 'status',
    type: 'select',
    required: false,
    defaultValue: 'planning',
    options: [
      { value: 'planning', label: 'Planning' },
      { value: 'active', label: 'Active' },
      { value: 'completed', label: 'Completed' },
    ],
    display: { label: 'Status', showInList: true, showInDetail: true, showInForm: true, order: 3, columnWidth: 6 },
    api: { searchable: false, sortable: true, readOnly: false },
  },
  {
    name: 'priority',
    type: 'select',
    required: false,
    defaultValue: 'medium',
    options: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
    display: { label: 'Priority', showInList: true, showInDetail: true, showInForm: true, order: 4, columnWidth: 6 },
    api: { searchable: false, sortable: true, readOnly: false },
  },
  {
    name: 'deadline',
    type: 'date',
    required: false,
    display: { label: 'Deadline', showInList: true, showInDetail: true, showInForm: true, order: 5, columnWidth: 6 },
    api: { searchable: false, sortable: true, readOnly: false },
  },
  {
    name: 'budget',
    type: 'number',
    required: false,
    display: { label: 'Budget', placeholder: '0', showInList: false, showInDetail: true, showInForm: true, order: 6, columnWidth: 6 },
    api: { searchable: false, sortable: true, readOnly: false },
  },
]
```

`createdAt` and `updatedAt` are system fields: the table has them, the `fields` array does not.

**`entities/projects/projects.config.ts`**

```typescript
import { FolderKanban } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { projectFields } from './projects.fields'

export const projectEntityConfig: EntityConfig = {
  slug: 'projects',
  enabled: true,
  names: { singular: 'project', plural: 'Projects' },
  icon: FolderKanban,
  access: {
    public: false,    // authenticated users only
    api: true,        // reachable with API keys too
    metadata: false,  // no custom metadata table for this entity
    shared: false,    // each user sees only the projects they created (true: everyone in the team sees them all)
  },
  ui: {
    dashboard: { showInMenu: true, showInTopbar: true },
    public: { hasArchivePage: false, hasSinglePage: false },
    features: { searchable: true, sortable: true, filterable: true, bulkOperations: true, importExport: false },
  },
  fields: projectFields,
}
```

**`access.shared`.** Every entity belongs to a team, and a user only reaches the teams they are a member of. Inside a team, `shared: false` adds a filter on the creator: each user lists, reads and edits only the records they created (a personal to-do list), including the other roles of the team. `shared: true` removes it: every member of the team sees every record of the team, and what each role may do is still decided by `config/permissions.config.ts` (section 4). Use `true` for data a team works on together (customers, members of a gym, products), `false` for personal data. `shared` never shows a team's records to another team. `access.public` is a different setting: with `public: true` the published records of the entity are readable by anyone, with no session (the starter's `posts` and `pages` do this); keep it `false` for private data, as in this tutorial.

**Field types.** `type` is one of: `text`, `textarea`, `number`, `boolean`, `date`, `datetime`, `email`, `url`, `json`, `select`, `multiselect`, `radio`, `buttongroup`, `tags`, `combobox`, `file`, `image`, `video`, `audio`, `media-library`, `phone`, `rating`, `range`, `doublerange`, `markdown`, `richtext`, `code`, `timezone`, `currency`, `country`, `address`, `user`, and the relation types `relation`, `relation-multi`, `relation-prop` and `relation-prop-multi` (`reference` is an alias of `relation`). Each one's options and the column it needs are in [Field types](../04-entities/04-field-types.md): the type decides the form control, and the column in your migration has to hold its value.

**One entity or two.** Keep one entity while the thing is described by a few values of the same record (a member with a plan, a status and a renewal date). Make a second, related entity when there are many of them per record and each needs its own list, permissions or history: a member has many payments, a project has many invoices. The second entity has its own folder, migration and entry in `config/permissions.config.ts`, and a `relation` field (for example `memberId`, `relation: { entity: 'members', titleField: 'fullName' }`) points to the first, with a `TEXT` column that references it in the migration. See [relationships](../04-entities/05-relationships.md); if the second one only makes sense inside the first (comments, order lines), see [child entities](../04-entities/06-child-entities.md).

The table name, the API path (`/api/v1/projects`) and the translation namespace all come from `slug`. There is no registry file to edit: the entity registry is generated from `entities/*/*.config.ts`. With `pnpm dev` running it regenerates when you save (the log says `Generated src/app ...`); without it, `pnpm build` or `pnpm exec nextspark prepare` does it.

## 2. Translations

An entity has its own messages, one file per language of the project (`config/app.config.ts`, `i18n.supportedLocales`).

**`entities/projects/messages/en.json`**

```json
{
  "entity": { "singular": "project", "plural": "Projects", "description": "Manage your projects" },
  "title": "Projects",
  "description": "Manage your projects",
  "fields": {
    "name": { "label": "Name", "placeholder": "Project name..." },
    "description": { "label": "Description", "placeholder": "What is this project about?" },
    "status": { "label": "Status", "options": { "planning": "Planning", "active": "Active", "completed": "Completed" } },
    "priority": { "label": "Priority", "options": { "low": "Low", "medium": "Medium", "high": "High" } },
    "deadline": { "label": "Deadline" },
    "budget": { "label": "Budget" }
  }
}
```

**`entities/projects/messages/es.json`**

```json
{
  "entity": { "singular": "proyecto", "plural": "Proyectos", "description": "Gestiona tus proyectos" },
  "title": "Proyectos",
  "description": "Gestiona tus proyectos",
  "fields": {
    "name": { "label": "Nombre", "placeholder": "Nombre del proyecto..." },
    "description": { "label": "Descripción", "placeholder": "¿De qué trata este proyecto?" },
    "status": { "label": "Estado", "options": { "planning": "Planificación", "active": "Activo", "completed": "Completado" } },
    "priority": { "label": "Prioridad", "options": { "low": "Baja", "medium": "Media", "high": "Alta" } },
    "deadline": { "label": "Fecha límite" },
    "budget": { "label": "Presupuesto" }
  }
}
```

A project with more languages needs one file per language.

## 3. The database table

Migrations of an entity live in its folder, and `pnpm db:migrate` runs them in name order. Four things have to match the starter's database, or the migration fails or the API answers 500:

- The tables are `users` and `teams`, and their ids are **`TEXT`**, so `"userId"` and `"teamId"` are `TEXT` too.
- An entity belongs to a team: the table needs `"teamId"`. The API filters by it and asks for the active team on every request.
- There is no Supabase `auth` schema: policies use `public.get_user_team_ids()` and `public.is_superadmin()`, never `auth.uid()`.
- `public.set_updated_at()` keeps `"updatedAt"` current.

**`entities/projects/migrations/001_projects_table.sql`**

```sql
CREATE TABLE IF NOT EXISTS public."projects" (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId"     TEXT NOT NULL REFERENCES public."users"(id) ON DELETE CASCADE,
  "teamId"     TEXT NOT NULL REFERENCES public."teams"(id) ON DELETE CASCADE,

  name         VARCHAR(255) NOT NULL,
  description  TEXT,
  status       TEXT NOT NULL DEFAULT 'planning',
  priority     TEXT NOT NULL DEFAULT 'medium',
  deadline     DATE,
  budget       NUMERIC(12, 2),

  "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT projects_status_check CHECK (status IN ('planning', 'active', 'completed')),
  CONSTRAINT projects_priority_check CHECK (priority IN ('low', 'medium', 'high'))
);

DROP TRIGGER IF EXISTS projects_set_updated_at ON public."projects";
CREATE TRIGGER projects_set_updated_at
  BEFORE UPDATE ON public."projects"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_projects_user_id ON public."projects"("userId");
CREATE INDEX IF NOT EXISTS idx_projects_team_id ON public."projects"("teamId");

-- Row Level Security: isolation by team.
-- Showing each user only their own rows (access.shared: false) is done by the application, not by RLS.
ALTER TABLE public."projects" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Projects team can do all" ON public."projects";
CREATE POLICY "Projects team can do all"
ON public."projects"
FOR ALL TO authenticated
USING (
  (SELECT public.is_superadmin())
  OR "teamId" = ANY ((SELECT public.get_user_team_ids())::text[])
)
WITH CHECK (
  (SELECT public.is_superadmin())
  OR "teamId" = ANY ((SELECT public.get_user_team_ids())::text[])
);
```

If you set `access.metadata: true`, the entity also needs a `projects_metas` table: copy the one in `entities/tasks/migrations/002_task_metas.sql`.

### Sample data

Sample rows go in their own migration, and its file name must contain `sample_data`: `pnpm db:migrate` skips it (so it never reaches production) and `pnpm db:seed` applies it. A name without it is a schema migration, and every `db:migrate`, production included, would insert the rows.

**`entities/projects/migrations/002_projects_sample_data.sql`**

```sql
DO $$
DECLARE
  v_team_id TEXT;
  v_user_id TEXT;
BEGIN
  -- the first team and a user that belongs to it
  SELECT t.id, tm."userId" INTO v_team_id, v_user_id
  FROM public."teams" t
  JOIN public."team_members" tm ON tm."teamId" = t.id
  ORDER BY t."createdAt", tm."createdAt" LIMIT 1;

  IF v_team_id IS NULL THEN RETURN; END IF;

  INSERT INTO public."projects" ("userId", "teamId", name, status, priority, deadline, budget) VALUES
    (v_user_id, v_team_id, 'Website redesign', 'active', 'high', CURRENT_DATE + 30, 12000),
    (v_user_id, v_team_id, 'Mobile app', 'planning', 'medium', CURRENT_DATE + 90, 45000),
    (v_user_id, v_team_id, 'Onboarding emails', 'completed', 'low', CURRENT_DATE - 10, 1500);
END $$;
```

## 4. Permissions

Permissions of an entity live only in `config/permissions.config.ts`. An entity without an entry there cannot be used: the API answers `403` to every role (`Permission denied: insufficient permissions for projects.list`), even though the menu lists it. Add `projects` inside `entities`, with `list` (the list screen needs it besides `read`):

```typescript
// config/permissions.config.ts
export const PERMISSIONS_CONFIG_OVERRIDES: ThemePermissionsConfig = {
  entities: {
    // ...patterns, tasks...
    projects: [
      { action: 'create', roles: ['owner', 'admin', 'member'] },
      { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
      { action: 'list', roles: ['owner', 'admin', 'member', 'viewer'] },
      { action: 'update', roles: ['owner', 'admin', 'member'] },
      { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    ],
  },
}
```

The roles are the ones in `teams.availableTeamRoles` of `config/app.config.ts`. See [Roles and Permissions](../04-entities/09-permissions.md) for the full model.

## 5. Run it

```bash
pnpm db:migrate     # creates the table
pnpm db:seed        # applies the sample data (development only)
```

The migration runner prints one line per file. Leave `pnpm dev` running: the entity registry and the permissions regenerate on save.

**In the browser**

1. Open `http://localhost:3000/login` and log in with `superadmin@nextspark.dev` (the sample projects belong to the first user of the first team, which is this one; with `access.shared: false` another user sees only their own projects).
2. The sidebar lists **Projects**. `/dashboard/projects` shows the three sample projects.
3. **Add project** opens the form. Create one and go back to the list.

The screens the core generates are:

| Route | Screen |
|-------|--------|
| `/dashboard/projects` | list |
| `/dashboard/projects/create` | create |
| `/dashboard/projects/[id]` | detail |
| `/dashboard/projects/[id]/edit` | edit |

Write a file in `templates/dashboard/(main)/projects/` only to replace one of them with your own screen.

**With the API**

The entity's API is `/api/v1/projects`, authenticated with the session cookie or an API key with the `projects:*` scopes, and the active team in the `x-team-id` header (without it the API answers `400 TEAM_CONTEXT_REQUIRED`):

```bash
curl -H "x-team-id: <team id>" -H "Cookie: <session cookie>" "http://localhost:3000/api/v1/projects?search=website&sortBy=deadline&sortOrder=asc"
```

`GET` lists, `POST` creates, and `GET | PATCH | DELETE /api/v1/projects/{id}` read, update and delete one project.

## 6. Check it

- The menu shows Projects, and the list shows the sample rows (`pnpm db:seed` ran).
- Create, edit and delete work from the screens.
- Search finds a project by name, and sorting by deadline orders the list.
- A `viewer` sees the list and cannot create; a `member` creates and edits but cannot delete.
- With the user's language set to Spanish (profile settings), the list shows the Spanish labels.

## Troubleshooting

- **`relation "users" does not exist` or `foreign key constraint ... cannot be implemented`**: the tables are `users` and `teams` and their ids are `TEXT` (section 3).
- **`schema "auth" does not exist`**: `auth.uid()` belongs to Supabase; use `public.get_user_team_ids()` in policies.
- **`GET /api/v1/projects` answers 500 with `column ... "teamId" does not exist`**: the table has no `"teamId"`.
- **403 `Permission denied ... projects.list`**: `projects` is missing from `config/permissions.config.ts`, or it has no `list`.
- **Projects is not in the menu**: check `ui.dashboard.showInMenu: true`, and that `pnpm dev` regenerated the registry (see its log) or run `pnpm exec nextspark prepare`.
- **`db:seed` inserted nothing**: the file name must contain `sample_data`.

## Next steps

- [Quick Start: your first entity in 15 minutes](../04-entities/02-quick-start.md): the same flow with a `products` entity, plus the metadata table.
- [Field types](../04-entities/04-field-types.md) and [relationships](../04-entities/05-relationships.md).
- [Configuration reference](../04-entities/03-configuration-reference.md): list filters (`ui.dashboard.filters`), page size and the rest of the config.
- [Custom API endpoints](../05-api/04-custom-endpoints.md): a route of your own when `/api/v1/projects` is not enough.
- Tests: [unit tests with Jest](../12-testing/02-unit-testing-jest.md) and [E2E tests with Cypress](../12-testing/03-e2e-testing-cypress.md).
- [Deployment](./08-deployment.md): `pnpm db:migrate` applies your entity migrations, never the sample data.
