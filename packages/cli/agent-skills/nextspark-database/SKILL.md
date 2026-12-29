---
name: nextspark-database
description: "Covers NextSpark database work: SQL migrations, team columns, row-level security, queryWithRLS, the runtime role and sample data. Use when asked to create or alter a table, add a column, write SQL or a query, fix an RLS or permission-denied error, seed data, or run db:migrate."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark database

PostgreSQL with hand-written SQL migrations. There is no ORM and no schema file. Core already owns users, teams, members, API keys, billing, media and scheduled actions: do not create or alter those tables.

## Rules

- Never edit a migration that has been applied. Migrations are recorded by file name: an edit is not re-run (the runner warns, and `--strict` stops), and a renamed file stops the run. Write a new file.
- Run them with `pnpm db:migrate`, never by piping files into `psql`.
- The user and team tables are `users` and `teams`, and their ids are `TEXT`. Every foreign key to them is `TEXT`, not `UUID`.
- Columns are camelCase in double quotes: `"teamId"`, `"createdAt"`.
- There is no Supabase `auth` schema: no `auth.uid()`.
- RLS isolates by team, not by user, and is not applied at all while the app connects as the table owner. Your queries must filter by `"teamId"` (and `"userId"` for private data) themselves.
- A `query`, or a `queryWithRLS` without `userId`, runs on the service connection and bypasses RLS.

## Where migrations live

| Location | For |
| --- | --- |
| `entities/<slug>/migrations/<NNN>_<name>.sql` | an entity's tables |
| `entities/<parent>/children/<child>/migrations/` | a child entity's table |
| `migrations/<NNN>_<name>.sql` | project tables that are not an entity |

Order in one run: core, then the project's `migrations/`, then all entity migrations, then sample data. So a file in `migrations/` cannot reference an entity table on a new database. Within a group, files run by their leading number, then by name, **across all entities**: a table that references another entity's table needs a higher number (for example `101_` after `001_`). Each file runs in a transaction.

## An entity table

```sql
CREATE TABLE IF NOT EXISTS public."projects" (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId"    TEXT NOT NULL REFERENCES public."users"(id) ON DELETE CASCADE,
  "teamId"    TEXT NOT NULL REFERENCES public."teams"(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_projects_team ON public."projects"("teamId");

DROP TRIGGER IF EXISTS projects_set_updated_at ON public."projects";
CREATE TRIGGER projects_set_updated_at BEFORE UPDATE ON public."projects"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public."projects" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Projects team access" ON public."projects";
CREATE POLICY "Projects team access" ON public."projects"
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

- Keep the helper calls wrapped in `(SELECT ...)`: bare calls run once per row.
- A table without its own `"teamId"` (child, metadata) checks the parent with `EXISTS (SELECT 1 FROM public."<parent>" p WHERE p.id = "parentId")`.
- Grants to the runtime role are automatic for tables the migration role creates.
- Starter migrations begin with `DROP TABLE IF EXISTS`; do not copy that line, it deletes data.

## Querying

```ts
import { mutateWithRLS, queryWithRLS } from '@nextsparkjs/core/lib/db'

export async function listProjects(teamId: string, userId: string) {
  return queryWithRLS<{ id: string; name: string }>(
    'SELECT id, name FROM "projects" WHERE "teamId" = $1 ORDER BY "createdAt" DESC',
    [teamId],
    userId
  )
}

export async function archiveProject(id: string, teamId: string, userId: string) {
  const { rowCount } = await mutateWithRLS(
    `UPDATE "projects" SET status = 'archived' WHERE id = $1 AND "teamId" = $2`,
    [id, teamId],
    userId
  )
  return rowCount === 1
}
```

- Same module: `queryOneWithRLS`, `getTransactionClient(userId)` (`query`, `commit`, `rollback`), and, for system work with no user, `query`, `queryRows`, `queryOne`, `withServiceTransaction`.
- Always pass values as `$n` parameters; put column names for `ORDER BY` through an allow list.
- `queryWithRLS` returns the rows; `mutateWithRLS` returns `{ rows, rowCount }`.
- Plain CRUD needs none of this: the entity API does it.

## Connections

| Variable | Use |
| --- | --- |
| `DATABASE_URL` | user requests. RLS applies when it is the non-owner role `nextspark_app` |
| `DATABASE_SERVICE_URL` | system work that bypasses RLS. Required once `DATABASE_URL` is `nextspark_app`, or sign-in and API keys answer `401` |
| `MIGRATE_DATABASE_URL` | owner connection for migrations; falls back to `DATABASE_URL` |

In production the server does not start while `DATABASE_URL` connects as a role that skips RLS (`security.requireRls` in `config/app.config.ts`). Setting up `nextspark_app` is in the RLS doc below.

## Sample data

A migration whose file name contains `sample_data`, or that has the line `-- nextspark:sample-data`, is applied only by `pnpm db:seed` (development users and data) and never when `NODE_ENV` is production. Put demo `INSERT`s there, not in schema files. Example user-facing values are in English.

## Check

1. `nextspark db:migrate --dry-run` lists what would run; then `pnpm db:migrate`.
2. Also run it once on an empty database: it is the only way to catch ordering mistakes.
3. `nextspark doctor` reports RLS and role problems.

Docs: [migrations](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/10-backend/02-migrations.md), [row-level security](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/10-backend/03-rls-policies.md).
