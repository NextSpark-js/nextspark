# Database Migrations

## Introduction

The application uses a robust migration system to manage database schema changes. The system supports core migrations (system-level), theme migrations, plugin migrations, and entity-specific migrations, providing a WordPress-like architecture for extensibility.

## Migration System Architecture

### Three-Tier Migration System

```text
┌─────────────────────────────────────────┐
│ Tier 1: Core Migrations                │
│ Location: /core/migrations/             │
│ Purpose: System-level schema            │
│ Tracking: _migrations table             │
├─────────────────────────────────────────┤
│ Tier 2: Content Migrations              │
│ Location:       │
│          plugins/[plugin]/     │
│ Purpose: Theme/Plugin schema            │
│ Tracking: _content_migrations table     │
├─────────────────────────────────────────┤
│ Tier 3: Entity Migrations               │
│ Location: */entities/[entity]/migrations│
│ Purpose: Entity-specific schema         │
│ Tracking: _entity_migrations table      │
└─────────────────────────────────────────┘
```

**Execution Order:**
1. Core migrations (system tables, functions)
2. Theme-level migrations (theme-specific schema)
3. Plugin-level migrations (plugin-specific schema)
4. Entity migrations (project and enabled local-plugin entity tables)

---

## Migration Files

### Location and Structure

**Core Migrations:**
```text
/core/migrations/
├── 001_better_auth_and_functions.sql  # Better Auth tables + helper functions
├── 002_auth_tables.sql                 # Additional auth tables
├── 003_user_metas.sql                  # Metadata system
├── 004_api_key.sql                     # API keys table
├── 005_api_audit_log.sql               # Audit logging
├── ...
├── 052_oauth_provider.sql              # MCP browser sign-in: OAuth tables and triggers
└── 090_sample_data.sql                 # Sample data (dev only)
```

The listing is an excerpt: core ships migrations `001` to `052`, and the sample data as `090` and `091`.

**Theme Migrations:**
```text

└── migrations/
    └── 001_theme_specific.sql
```

**Plugin Migrations:**
```text
plugins/[plugin-name]/
└── migrations/
    └── 001_plugin_specific.sql
```

**Entity Migrations:**
```text
entities/[entity]/
└── migrations/
    └── 001_create_table.sql

plugins/[plugin]/entities/[entity]/
└── migrations/
    └── 001_create_table.sql
```

### Naming Convention

Migrations follow a strict naming pattern:

```text
[number]_[description].sql
```

**Examples:**
- `001_better_auth_and_functions.sql`
- `002_auth_tables.sql`
- `003_user_metas.sql`

**Rules:**
- Always use sequential numbers with leading zeros (001, 002, 003...)
- Use descriptive snake_case names
- Never change filenames after execution (or update their records in the ledger when you do, see [Editing or renaming an applied migration](#editing-or-renaming-an-applied-migration))
- Never delete executed migration files

### Order of Execution

`db:migrate` runs the migrations of all entities and folders together, ordered by the **number the file name starts with**, then by file name. The number is read as a number, not as text: `151_x.sql` runs before `1001_x.sql`. Text order would put `1001_` first. A file whose name does not start with digits runs after the numbered ones. The order never depends on which entity or folder the file is in, so a migration that needs a table from another entity needs a higher number than the migration that creates it.

After the schema migrations of the project and its plugins, and before the sample data, `db:migrate` runs one more step that is not recorded as run: it brings the policies of `entity_taxonomy_relations`, `pages_metas` and `posts_metas`, and the cleanup function of the taxonomy relations, to what core's `033` and `035` give them when the tables came from an earlier template, and wraps the helper calls of the policies that still have them bare, as `043` does. A new database and an upgraded one end with the same policies, whatever the order the files ran in; see [A new database and an upgraded one](./03-rls-policies.md#a-new-database-and-an-upgraded-one). `--dry-run` lists what it would change in the database as it is now.

**Numbering a project migration:** list the numbers already used in `migrations/` and in every `entities/*/migrations/` (and in the plugins you enable), and take the next one up. The width does not matter (`151`, `0152` and `1001` order as 151, 152 and 1001), but keep one width within a project so file listings stay readable. Core and the project templates use three digits.

The ledgers record an applied migration by file name, never by position, so a file added with a number lower than one already applied still runs (once, on the next `db:migrate`) and an applied one is never run again. Because they record the name, renaming an applied file needs its record renamed too: see [Editing or renaming an applied migration](#editing-or-renaming-an-applied-migration). Give a new migration a number above the highest applied one, because a migration that depends on later schema changes would run against the database as it is, not as the number implies.

---

## Migration File Format

### Standard Structure

```sql
-- Migration: [number]_[description].sql
-- Description: Brief description of what this migration does
-- Date: YYYY-MM-DD

-- ============================================
-- TABLES
-- ============================================
CREATE TABLE IF NOT EXISTS "table_name" (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  -- Custom fields
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================
-- INDEXES
-- ============================================
CREATE INDEX IF NOT EXISTS idx_table_name_user_id
  ON "table_name"("userId");

CREATE INDEX IF NOT EXISTS idx_table_name_created_at
  ON "table_name"("createdAt");

-- ============================================
-- RLS (Row-Level Security)
-- ============================================
ALTER TABLE "table_name" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_can_view_own" ON "table_name"
  FOR SELECT
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));

CREATE POLICY "users_can_create_own" ON "table_name"
  FOR INSERT
  TO authenticated
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));

CREATE POLICY "users_can_update_own" ON "table_name"
  FOR UPDATE
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()))
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));

CREATE POLICY "users_can_delete_own" ON "table_name"
  FOR DELETE
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));

-- ============================================
-- TRIGGERS
-- ============================================
DROP TRIGGER IF EXISTS table_name_set_updated_at ON "table_name";
CREATE TRIGGER table_name_set_updated_at
  BEFORE UPDATE ON "table_name"
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();
```

### Example: User Metadata Migration

```sql
-- Migration: 003_user_metas.sql
-- Description: User metadata table + indexes + RLS
-- Date: 2025-01-19

-- ============================================
-- TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS "users_metas" (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES public."users"(id) ON DELETE CASCADE,
  "metaKey" TEXT NOT NULL,
  "metaValue" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "dataType" TEXT,
  "isPublic" BOOLEAN NOT NULL DEFAULT FALSE,
  "isSearchable" BOOLEAN NOT NULL DEFAULT FALSE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_metas_unique_key UNIQUE ("userId", "metaKey")
);

-- ============================================
-- INDEXES
-- ============================================
CREATE INDEX IF NOT EXISTS idx_users_metas_user_id
  ON "users_metas"("userId");

CREATE INDEX IF NOT EXISTS idx_users_metas_key
  ON "users_metas"("metaKey");

CREATE INDEX IF NOT EXISTS idx_users_metas_composite
  ON "users_metas"("userId", "metaKey", "isPublic");

CREATE INDEX IF NOT EXISTS idx_users_metas_searchable
  ON "users_metas"("isSearchable")
  WHERE "isSearchable" = true;

CREATE INDEX IF NOT EXISTS idx_users_metas_value_gin
  ON "users_metas" USING GIN ("metaValue");

-- ============================================
-- RLS
-- ============================================
ALTER TABLE "users_metas" ENABLE ROW LEVEL SECURITY;

-- Owner or admin can do everything
CREATE POLICY "users_metas_owner_or_admin_all" ON "users_metas"
  FOR ALL
  TO authenticated
  USING (
    "userId" = (SELECT public.get_auth_user_id())
    OR EXISTS (
      SELECT 1 FROM "user"
      WHERE id = (SELECT public.get_auth_user_id())
        AND role IN ('admin', 'superadmin')
    )
  );

-- Public read for public metadata.
-- NOTE: `TO anon` only matters if you expose the Supabase Data API / PostgREST.
-- The app serves public reads via the service connection (userId=null), not `anon`.
CREATE POLICY users_metas_public_read ON "users_metas"
  FOR SELECT
  TO anon
  USING ("isPublic" = TRUE);

-- ============================================
-- TRIGGER
-- ============================================
DROP TRIGGER IF EXISTS users_metas_set_updated_at ON "users_metas";
CREATE TRIGGER users_metas_set_updated_at
  BEFORE UPDATE ON "users_metas"
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();
```

---

## Running Migrations

### Prerequisites

**Environment Variables:**
```bash
# .env
DATABASE_URL=postgresql://user:pass@host:5432/database
```

**Which source wins.** An exported variable beats the project `.env`: `DATABASE_URL`, `MIGRATE_DATABASE_URL` and `MIGRATION_TIMEOUT_SECONDS` set in the shell or in CI are used as they are, and the `.env` only fills the ones the environment leaves unset. With only a `.env`, nothing changes. `MIGRATE_DATABASE_URL` is preferred over `DATABASE_URL` for the migration connection. `pnpm db:migrate --no-env-file` (and `pnpm db:seed --no-env-file`) skips the `.env` altogether, so the run uses only the environment. Before it runs anything, `db:migrate` prints the destination it resolved, host and database name only (`Migrating host db.example.com, database app`); it never prints the user, the password or the URL, and an error message from the server is printed with them replaced by `***`. `nextspark doctor` and `db:verify-tables` read `DATABASE_URL` with the same precedence. A database a 0.x project used may need `--legacy-theme <theme>` once: see [The database of a 0.x project](../17-updates/06-upgrade-0x-projects.md#the-database-of-a-0x-project).

**Required:**
- PostgreSQL connection string
- project configured
- Node.js installed

### Dry run and expected target

`db:migrate` (and `db:seed`) name the target and start applying right away, so a connection string that came from an unexpected place shows itself as migrations applied to the wrong database. Two options put a check in front of that:

```bash
# Connect, print the target and the pending files in run order, write nothing
pnpm db:migrate --dry-run

# Stop before the first statement unless the target is the one you expect
pnpm db:migrate --expect-database app --expect-host db.example.com
```

`--dry-run` connects with the same connection a real run would use and prints `Dry run against host H, database D`, then the migrations it would apply, numbered in run order and tagged with where each comes from: core, then the project and plugin files, then the entities, and last the sample data when the run would apply it (`db:seed --dry-run`):

```text
Pending migrations, in the order a real run applies them (3):
    1. [core] 045_new_core_table.sql
    2. [project app] 012_add_status.sql
    3. [entity tasks, project app] 003_task_index.sql
```

It writes nothing: the ledger tables are not created, the `content_hash` column is not added, a row with no hash does not get one, and the session it reads on is read-only, so the server refuses any write. It reports an edited or renamed migration the same way a real run does, and exits 1 where a real run would stop there. An old database whose `"_theme_migrations"` table has not been moved yet is flagged: a real run moves its rows first, so some project or plugin file listed may be already applied.

`--expect-database <name>` and `--expect-host <host>` compare the target the connection string resolved to (`MIGRATE_DATABASE_URL`, else `DATABASE_URL`, with the exported variable ahead of the `.env`) with what you wrote, case-insensitively for the host. When they differ, the run exits with a non-zero code before it connects, naming both, for example `--expect-database app: the connection points at database app_staging (expected app). Nothing was run.` They work with `--dry-run` and on `db:seed`. The message shows the host and database name only, never the user, the password or the URL. Use both in a production runbook: a dry run first, then the run with the same expected target ([Database Migrations in Production](../14-deployment/05-database-migrations-production.md)).

### Execute Migrations

**Run All Migrations:**
```bash
pnpm db:migrate
# or
node core/scripts/db/run-migrations.mjs
```

**Migration Process:**
```text
🚀 Starting migration process...

📋 PHASE 1: Core migrations
✅ Connected to database

Found 7 migration file(s)

🔄 Running 001_better_auth_and_functions.sql...
✅ Successfully executed 001_better_auth_and_functions.sql

⏭️  Skipping 002_auth_tables.sql (already executed)
⏭️  Skipping 003_user_metas.sql (already executed)

📋 PHASE 2: Entity migrations
📌 project: starter

🎨 Theme migrations: starter
  🔄 001_theme_setup.sql...
  ✅ 001_theme_setup.sql executed successfully

🎨 Theme entities: starter
  📁 tasks (2 migration(s))
    🔄 001_create_tasks.sql...
    ✅ 001_create_tasks.sql executed successfully

🔌 Active plugins: ai, billing

📦 Active plugins:

🔌 Plugin entities: ai
  📁 completions (1 migration(s))
    🔄 001_create_completions.sql...
    ✅ 001_create_completions.sql executed successfully

✅ Content & Entity migrations completed!
   - Content migrations (theme/plugin): 1
   - Entity migrations: 3 (across 2 entities)

🎉 All migrations completed successfully!
```

### Migration Tracking

The system maintains three tracking tables. They are for the migration role, which owns them: each has row-level security enabled with no policy (and no `FORCE`, so the owner is not subject to it), and `nextspark_app`, `authenticated` and `anon` have no privilege on them or on their `id` sequences, whatever the grants of migration 022 or the defaults of the host say. Migration `045_migration_ledgers_row_level_security.sql` does this to the tables a database already has, and `db:migrate` creates the others (`_content_migrations` and `_entity_migrations` come after the core migrations) the same way. Run `db:migrate` with `MIGRATE_DATABASE_URL` set to the migration role's connection after the runtime cutover: the `DATABASE_URL` of the application cannot read them, and neither can `nextspark doctor` through it (it reads `MIGRATE_DATABASE_URL` first).

#### 1. Core Migrations (`_migrations`)
```sql
CREATE TABLE "_migrations" (
  id SERIAL PRIMARY KEY,
  filename TEXT UNIQUE NOT NULL,
  executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  content_hash TEXT               -- SHA-256 of the file as it ran
);
```

#### 2. Content Migrations (`_content_migrations`)
```sql
CREATE TABLE "_content_migrations" (
  id SERIAL PRIMARY KEY,
  source_type TEXT NOT NULL,      -- 'theme' or 'plugin'
  source_name TEXT NOT NULL,      -- Theme/plugin name
  filename TEXT NOT NULL,
  executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  content_hash TEXT,
  UNIQUE(source_type, source_name, filename)
);
```

#### 3. Entity Migrations (`_entity_migrations`)
```sql
CREATE TABLE "_entity_migrations" (
  id SERIAL PRIMARY KEY,
  entity_name TEXT NOT NULL,
  source_type TEXT NOT NULL,      -- 'theme' or 'plugin'
  source_name TEXT NOT NULL,      -- Theme/plugin name
  filename TEXT NOT NULL,
  executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  content_hash TEXT,
  UNIQUE(entity_name, filename)
);
```

`content_hash` is added to a ledger that lacks it the first time `db:migrate` runs, and is the reason the next two sections can tell an edit from a rename. See [Editing or renaming an applied migration](#editing-or-renaming-an-applied-migration).

### One Transaction per File

`db:migrate` runs each file and records it in one transaction: `BEGIN`, the file, the `INSERT` into its tracking table, `COMMIT`. A run that stops anywhere before the `COMMIT` (a failing statement, `MIGRATION_TIMEOUT_SECONDS`, `Ctrl-C`, a killed process, a lost connection, a database restart) leaves neither the file's changes nor its record, and the next run starts the file over. Once the `COMMIT` is through, both are there and the next run skips it. A file is never applied twice, so a file that begins with `DROP TABLE IF EXISTS … CASCADE`, as the generated `001_*_table.sql` files do, cannot drop rows written after it ran.

Limits:

- Effects that are not transactional are not undone: a sequence advanced with `nextval` or set with `setval` keeps its value after a rollback.
- A file must not open or end transactions itself. A `BEGIN`, `START TRANSACTION`, `COMMIT`, `END`, `ROLLBACK`, `ABORT` or `PREPARE TRANSACTION` statement in the file (not inside a function body or `DO` block) makes `db:migrate` stop before running it: take those statements out, since the file already runs in a transaction. A `DO` block or a procedure (`CALL`) that commits inside its body fails in that transaction (`2D000`) and leaves nothing behind: start such a file with `-- nextspark:no-transaction`.
- A file that has to manage its own transactions, or run a statement Postgres refuses inside a transaction block (`CREATE INDEX CONCURRENTLY`, `VACUUM`), starts with this line, among the comments before its first statement:

  ```sql
  -- nextspark:no-transaction
  CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_status ON "tasks" (status);
  ```

  Such a file runs as it is and is recorded only after it has run, so a run stopped in between starts it over: it has to be safe to run again (`IF NOT EXISTS`, no `DROP … CASCADE` of tables that hold data).
- Atomic is per file, not per run: files that ran before a failure stay applied and recorded.
- Nothing undoes a migration that ran to the end. Take a backup before `db:migrate` when you need to be able to return to the data as it was before it (see [Rollback Strategies](#rollback-strategies)).

### Editing or renaming an applied migration

The ledgers record a file by name, so a file that already ran is never run again. Editing it (a new `ALTER`, a new constraint) changes the databases created from then on and none that ran the earlier version: the environments drift apart silently, and the first symptom is often a later migration that depends on the edit failing only on the older databases. `db:migrate` stores the SHA-256 of each file in `content_hash` when it applies it (line endings do not count), and compares it on every run, before anything is applied.

**An edited file warns.** `db:migrate` lists each file whose content differs from the one that ran, with the database it checked, and goes on: everything pending is still applied correctly, and an edit is often a comment or formatting that a database does not see, so stopping every run over it would only teach people to skip the check. The warning is printed again as the last thing of the output, and `nextspark doctor` reports it too (`NS_MIGRATION_EDITED`). To make it fail instead, run `pnpm db:migrate --strict`: an edited file then stops the run before it applies anything. Use it in the pipeline that deploys, where nobody reads the output.

What to do about an edited file:

- Put the change in a **new** migration (the next number), and restore the old file to what ran.
- If the edit changes nothing a database sees, accept the file as it is now with the statement the warning prints, run by a person on that database, for example `UPDATE "_migrations" SET content_hash = NULL WHERE filename IN ('017_x.sql');`. The next `db:migrate` records the hash of the file as it is.

A ledger written before `content_hash` existed, or a row with no hash, is not compared: the first run fills the hash in from the files as they are, trusting them to be what ran. Only an edit made after that run is noticed. A ledger table the migration role cannot alter (it does not own it) is skipped with a warning, and its migrations are not checked.

**A renamed file stops the run.** A recorded file name that is no longer on disk, next to a file with the same content and no record, is a rename, and `db:migrate` would apply that file a second time: it fails halfway on `CREATE TABLE`, or repeats the inserts of a sample-data file. It stops before running anything, names both files and prints the `UPDATE` that records the new name:

```sql
UPDATE "_content_migrations" SET filename = '001_schema.sql'
  WHERE source_type = 'project' AND source_name = 'app' AND filename = '999_schema.sql';
```

Run it as a person, on that database, and run `db:migrate` again. If the new file is meant to run again as a new migration, delete the old record instead. `doctor` reports it as `NS_MIGRATION_RENAMED`. A file renamed **and** edited has no match, so it is not found.

**Why this comes up with the order.** Files run in numeric order (see [Order of Execution](#order-of-execution)), which differs from the order of their names as text. A project that numbered its files for the old order can find a file, usually the initial schema, running after migrations that need it on a **new** database, and fixes that by renaming it to the number it needs. The ledger of an existing database still holds the old name, so without the `UPDATE` above the runner would apply the schema again: this is the rename the check finds. Renaming a file is the one change to an applied migration that is safe, as long as its record changes with it.

### One file while a feature is unpublished, a new file afterwards

The rule above has a counterpart for work in progress:

- **While a feature is unpublished**, keep its schema in **one** migration file and edit that file as the feature
  changes. No database but the developers' own has run it, so they recreate theirs. A branch that piles up
  `050_fix`, `051_fix_again` for a table nobody has yet ships its own false starts to every project.
- **Once the file is published** (part of a released version, or applied to a database other people use), it is
  **never edited**. A change is a new migration with the next number.

MCP browser sign-in (#541) followed it: the whole feature is `052_oauth_provider.sql`. The work added no other
migration and changed no existing one, although the file was rewritten several times while the feature was being
built. From the release that carries it, a change to those tables or triggers is a new migration.

### Migration 052: MCP browser sign-in

`052_oauth_provider.sql` creates what the OAuth 2.1 authorization server of the MCP endpoint needs (see
[MCP server](../05-api/20-mcp-server.md)). It runs on every project, with the feature on or off; while it is off
the app neither reads nor writes these tables (its three triggers on `account`, `users` and `team_members` run
all the same, and write at most one row of `oauthRevocation` per user).

| What | Detail |
| --- | --- |
| Tables | `jwks`, `oauthClient`, `oauthResource`, `oauthClientResource`, `oauthRefreshToken`, `oauthAccessToken`, `oauthConsent`, `oauthClientAssertion`, `oauthTeamSelection`, `oauthRevocation`. Names and column types are the ones Better Auth 1.7.27 expects. |
| RLS | Every table is service-only: one policy `TO authenticated USING (can_bypass_rls())`. The authorization server reads and writes them on the service connection, like the other auth tables: discovery, token and refresh calls carry no user. `jwks` holds the private half of the signing keys. |
| Unique index | `uq_oauth_consent_connection` on `oauthConsent("userId", "clientId", "referenceId")`: a connection (a client acting for a user in one team) has one consent. |
| Existing tables | None is altered. Three triggers are added to existing tables: `account`, `users` and `team_members`. |
| Functions | Ten: the nine the triggers use, and `revoke_oauth_scope(text)`, which the operator calls through `nextspark mcp:revoke-scope` to take a scope away from every consent that holds it (a connection left with no entity permission is ended). It is not `SECURITY DEFINER`: for a role that RLS applies to it changes nothing. |
| Applying it again | Changes nothing (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP TRIGGER IF EXISTS` before each `CREATE TRIGGER`). |

The rules it keeps in the database are triggers, because Better Auth changes these rows from several endpoints
and in separate statements, so no single function in the application could hold them:

| Trigger | On | Rule |
| --- | --- | --- |
| `oauth_refresh_token_requires_consent` | `BEFORE INSERT` on `oauthRefreshToken` | A refresh token with a team is written only while the consent of its connection exists (the trigger takes `FOR SHARE` on the consent row; otherwise the insert fails with `oauth connection ended`), and holding no more than the consent: wider scopes are cut down with `oauth_scopes_within`. |
| `oauth_consent_narrowed` | `AFTER UPDATE OF scopes` on `oauthConsent` | A consent that loses a scope records a revocation and cuts the connection's live refresh tokens down to it. |
| `oauth_consent_removed` | `AFTER DELETE` on `oauthConsent` | Removing a consent, by whatever means, records a revocation and removes the connection's refresh tokens. |
| `oauth_refresh_token_revoked`, `oauth_refresh_token_deleted` | `AFTER UPDATE OF revoked`, `AFTER DELETE` on `oauthRefreshToken` | A live refresh token that is revoked or deleted records a revocation of that connection. A rotation is not one. |
| `oauth_revoke_on_password_change` | `AFTER UPDATE OF password` on `account` | Ends every connection of the user. |
| `oauth_revoke_on_suspension` | `AFTER UPDATE OF role` on `users`, when the role becomes `suspended` | Ends every connection of the user. |
| `oauth_end_on_member_removed` | `AFTER DELETE` on `team_members` | A member who leaves or is removed loses the connections to that team. Deleting a team removes its members, so its connections end the same way. |
| `oauth_consent_requires_membership` | `BEFORE INSERT`, and `UPDATE` of the user or the team, on `oauthConsent` | A consent is written only for a member of its team, with the membership row locked (`FOR KEY SHARE`), so a removal and a consent being written at the same moment are ordered. |

`oauthRevocation` is how an ended connection is refused at once on every instance. An access token is a signed
JWT that lives ten minutes. It carries, in its `rev` claim, the number of the user's newest revocation when it was
issued, and `/api/mcp` refuses it once a newer row covers its client and team, or all of the user's connections
(`src/lib/mcp/oauth/revocation.ts`). No clock is compared.

A change to any of this needs a new migration and a case in `tests/node/oauth-connections-pg.test.ts`, which
applies the migrations to an empty PostgreSQL and checks these rules with two connections: see
[Integration Testing](../12-testing/07-integration-testing.md#mcp-browser-sign-in-oauth-connections-pgtestts).
The Jest suites mock the queries, so they run no trigger.

---

## Creating New Migrations

### Core Migration

**1. Create Migration File:**
```bash
# In /core/migrations/ directory
# Next number in sequence
touch core/migrations/008_my_new_feature.sql
```

**2. Write Migration:**
```sql
-- Migration: 008_my_new_feature.sql
-- Description: Add new feature table
-- Date: 2025-01-19

CREATE TABLE IF NOT EXISTS "my_feature" (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Add indexes, RLS, triggers as needed
```

**3. Run Migrations:**
```bash
pnpm db:migrate
```

### Theme Migration

**1. Create Theme Migrations Directory:**
```bash
mkdir -p migrations
```

**2. Create Migration File:**
```bash
touch migrations/001_theme_feature.sql
```

**3. Write Migration:**
```sql
-- Theme-specific migration
-- Runs when theme is active

CREATE TABLE IF NOT EXISTS "theme_specific_table" (
  -- Schema
);
```

**Columns on the auth tables.** A column a project or theme adds to `users`, `session`, `account` or `verification` is nullable or has a default. Better Auth (1.7.3 and later) checks these tables when it starts and refuses every auth call, sign-in and `getSession` included, when one has a NOT NULL column without a default that it never writes. `pnpm db:migrate` checks for such a column after the migrations and stops with its name; `nextspark doctor` runs the same check.

### Entity Migration

**1. Create Entity Migrations Directory:**
```bash
mkdir -p entities/tasks/migrations
```

**2. Create Migration File:**
```bash
touch entities/tasks/migrations/001_create_tasks.sql
```

**3. Write Migration:**
```sql
-- Migration: 001_create_tasks.sql
-- Entity: tasks

CREATE TABLE IF NOT EXISTS "tasks" (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT DEFAULT 'todo',
  "dueDate" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Standard indexes
CREATE INDEX IF NOT EXISTS idx_tasks_user_id
  ON "tasks"("userId");

CREATE INDEX IF NOT EXISTS idx_tasks_status
  ON "tasks"(status);

-- RLS policies
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_can_view_own_tasks" ON "tasks"
  FOR SELECT
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));

-- Triggers
DROP TRIGGER IF EXISTS tasks_set_updated_at ON "tasks";
CREATE TRIGGER tasks_set_updated_at
  BEFORE UPDATE ON "tasks"
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();
```

---

## Migration Best Practices

### Do's ✅

**1. Always Use Idempotent Operations**
```sql
-- ✅ GOOD - Won't fail if table exists
CREATE TABLE IF NOT EXISTS "my_table" (...);

-- ✅ GOOD - Won't fail if index exists
CREATE INDEX IF NOT EXISTS idx_name ON "table"(column);

-- ✅ GOOD - Safe trigger creation
DROP TRIGGER IF EXISTS trigger_name ON "table";
CREATE TRIGGER trigger_name ...;
```

**2. Include All Required Elements**
- Table creation
- Indexes for performance
- RLS policies for security
- Triggers for automation
- Foreign key constraints

**3. Use Proper Data Types**
```sql
-- ✅ GOOD
"createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
"userId" TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
"metaValue" JSONB DEFAULT '{}'::jsonb
```

**4. Document Your Migrations**
```sql
-- Clear header
-- Migration: 008_feature_name.sql
-- Description: What this migration does
-- Date: YYYY-MM-DD

-- Section comments
-- ============================================
-- TABLES
-- ============================================
```

**5. Test Before Production**
```bash
# Test locally first
pnpm db:migrate

# Inspect the affected schema with your database client

# Check application works
pnpm dev
```

The repository's `verify-tables.mjs` diagnostic only inspects Better Auth
tables, so it is not a general migration verifier.

### Don'ts ❌

**1. Never Modify Executed Migrations**
```sql
-- ❌ BAD - Don't change executed migrations
-- Create a new migration instead
```

**2. Never Use Non-Idempotent Operations**
```sql
-- ❌ BAD - Will fail on re-run
CREATE TABLE "my_table" (...);

-- ✅ GOOD - Safe for re-runs
CREATE TABLE IF NOT EXISTS "my_table" (...);
```

**3. Never Delete Migration Files**
```bash
# ❌ BAD - Don't delete
rm core/migrations/001_old_migration.sql

# ✅ GOOD - Keep all migration history
```

**4. Never Skip Sequence Numbers**
```bash
# ❌ BAD
core/migrations/
├── 001_first.sql
├── 002_second.sql
└── 005_third.sql  # Skipped 003, 004

# ✅ GOOD
core/migrations/
├── 001_first.sql
├── 002_second.sql
└── 003_third.sql
```

**5. Never Hardcode User IDs or Data**
```sql
-- ❌ BAD - Hardcoded data
INSERT INTO "tasks" ("userId", title)
VALUES ('user-123', 'Hardcoded task');

-- ✅ GOOD - Sample data migrations only in dev
-- Use separate migration file: XXX_sample_data.sql
```

---

## Rollback Strategies

### Manual Rollback

PostgreSQL doesn't support automatic migration rollbacks. Use these strategies:

**1. Create Rollback Migration**
```sql
-- Migration: 009_add_column.sql
ALTER TABLE "tasks" ADD COLUMN priority TEXT;

-- Rollback: 010_remove_column.sql (if needed)
ALTER TABLE "tasks" DROP COLUMN IF EXISTS priority;
```

**2. Database Backup Before Migration**

An interrupted `db:migrate` needs no backup: the file it stopped in is neither applied nor recorded (see [One Transaction per File](#one-transaction-per-file)). A backup is what takes the data back to before a migration that ran to the end.

```bash
# Before running migrations
pg_dump $DATABASE_URL > backup_before_migration.sql

# If migration fails, restore
psql $DATABASE_URL < backup_before_migration.sql
```

**3. Point-in-Time Recovery (Supabase Pro)**
- Restore to any point before migration
- Granularity: 2 minutes
- Available for last 7 days

### Emergency Rollback Process

**Step 1: Stop Application**
```bash
# Stop accepting new requests
```

**Step 2: Restore Database**
```bash
# Option A: From backup
psql $DATABASE_URL < backup_before_migration.sql

# Option B: Supabase PITR
# Use Supabase Dashboard to restore
```

**Step 3: Remove Migration Record**
```sql
-- Remove failed migration from tracking
DELETE FROM "_migrations"
WHERE filename = '008_failed_migration.sql';
```

**Step 4: Fix and Re-run**
```bash
# Fix the migration file
# Re-run migrations
pnpm db:migrate
```

---

## Common Migration Patterns

### Pattern 1: Adding New Table

```sql
-- Create table with standard structure
CREATE TABLE IF NOT EXISTS "new_entity" (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  -- Custom fields
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Standard indexes
CREATE INDEX IF NOT EXISTS idx_new_entity_user_id
  ON "new_entity"("userId");

-- RLS policies
ALTER TABLE "new_entity" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_can_view_own" ON "new_entity"
  FOR SELECT TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));

-- Trigger
DROP TRIGGER IF EXISTS new_entity_set_updated_at ON "new_entity";
CREATE TRIGGER new_entity_set_updated_at
  BEFORE UPDATE ON "new_entity"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
```

### Pattern 2: Adding Column

```sql
-- Add new column (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'tasks' AND column_name = 'priority'
  ) THEN
    ALTER TABLE "tasks" ADD COLUMN priority TEXT DEFAULT 'medium';
  END IF;
END $$;

-- Add index for new column
CREATE INDEX IF NOT EXISTS idx_tasks_priority
  ON "tasks"(priority);
```

### Pattern 3: Creating Function

```sql
-- Create or replace function
CREATE OR REPLACE FUNCTION public.my_function()
RETURNS TRIGGER AS $$
BEGIN
  -- Function logic
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

### Pattern 4: Complex RLS Policy

```sql
-- Admin or owner can access
CREATE POLICY "admin_or_owner_access" ON "tasks"
  FOR ALL
  TO authenticated
  USING (
    "userId" = (SELECT public.get_auth_user_id())
    OR EXISTS (
      SELECT 1 FROM "user"
      WHERE id = (SELECT public.get_auth_user_id())
        AND role IN ('admin', 'superadmin')
    )
  );
```

---

## Troubleshooting

### Migration Fails to Execute

**Error:** Migration syntax error

**Solution:**
1. Check SQL syntax locally
2. Test in Supabase SQL editor
3. Verify table/column names match database

**Error:** Table already exists

**Solution:**
```sql
-- Use IF NOT EXISTS
CREATE TABLE IF NOT EXISTS "table_name" (...);
```

**Error:** Foreign key constraint violation

**Solution:**
1. Ensure referenced table exists
2. Run migrations in correct order
3. Check core migrations run before entity migrations

### Migration Marked as Executed but Failed

A file and its record are committed together, so this happens only to a file that starts with `-- nextspark:no-transaction` and failed partway, or to a record written by hand.

**Solution:**
```sql
-- Remove from tracking table
DELETE FROM "_migrations"
WHERE filename = 'failed_migration.sql';

-- Fix migration file
-- Re-run
pnpm db:migrate
```

### An Applied Migration Was Edited

`db:migrate` printed `N migration file(s) changed after they were applied`. The edit did not reach this database. See [Editing or renaming an applied migration](#editing-or-renaming-an-applied-migration) for the two ways out.

### Entity Migrations Not Running

**Solution:**
1. Run from the directory containing `nextspark.config.ts`
2. Check the plugin is listed in that file
3. Verify migrations folder exists: `entities/[entity]/migrations/`
4. Check file naming: `001_migration_name.sql`

---

## Migration Checklist

Before creating a migration:

- [ ] Migration follows naming convention
- [ ] Uses idempotent operations (`IF NOT EXISTS`)
- [ ] Includes proper documentation header
- [ ] Standard fields included (`id`, `userId`, `createdAt`, `updatedAt`)
- [ ] Foreign keys have `ON DELETE CASCADE`
- [ ] Indexes created for commonly queried columns
- [ ] RLS enabled and policies created
- [ ] Trigger for `updatedAt` added
- [ ] Tested locally before production
- [ ] Backup created before running

---

## Summary

**Key Concepts:**
- Three-tier migration system (Core → Content → Entity)
- Sequential execution with tracking tables
- WordPress-like architecture for extensibility
- Idempotent operations for safety
- Theme and plugin isolation

**Migration Types:**
- Core migrations (system-level)
- Theme migrations (theme-specific)
- Plugin migrations (plugin-specific)
- Entity migrations (entity tables)

**Best Practices:**
- Always use `IF NOT EXISTS`
- Never modify executed migrations
- Keep migration history complete
- Test before production
- Document all changes

**Execution:**
```bash
pnpm db:migrate
```

**Next:** [RLS Policies](./03-rls-policies.md)

---

**Last Updated**: 2025-01-19
**Version**: 1.0.0
**Status**: Complete
