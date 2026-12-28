# Row-Level Security (RLS)

## Introduction

Row-Level Security (RLS) is PostgreSQL's built-in feature for implementing multi-tenancy and data isolation at the database level. RLS automatically filters database queries to ensure users can only access their own data, providing an additional security layer beyond application-level checks.

## What is Row-Level Security?

### Core Concept

RLS policies act as automatic WHERE clauses on every database query:

```sql
-- Without RLS (application must filter)
SELECT * FROM tasks WHERE userId = 'current_user';

-- With RLS (database filters automatically)
SELECT * FROM tasks; -- Only returns current user's tasks
```

**Key Benefits:**
- **Automatic Filtering**: Database enforces data isolation
- **Defense in Depth**: Security at database level, not just application
- **Developer Safety**: Impossible to accidentally expose other users' data
- **Performance**: Leverages database indexes for efficient filtering

---

## Security Architecture

### Multi-Layer Security

```text
┌─────────────────────────────────────────┐
│ Layer 4: Entity System Permissions     │
│ ├─ User flags from metadata            │
│ ├─ Plan limits                         │
│ └─ Role-based permissions              │
├─────────────────────────────────────────┤
│ Layer 3: Database RLS                  │
│ ├─ user_metas policies                 │
│ ├─ Entity-specific policies            │
│ └─ Core app policies                   │
├─────────────────────────────────────────┤
│ Layer 2: API Route Authorization       │
│ ├─ Dual authentication (session/key)   │
│ └─ Route-specific validation           │
├─────────────────────────────────────────┤
│ Layer 1: Middleware Authentication     │
│ ├─ JWT session validation              │
│ └─ User context injection              │
└─────────────────────────────────────────┘
```

### Request Flow

```mermaid
graph TD
    A[Client Request] --> B[Next.js Middleware]
    B --> |Verifies JWT| C[Authenticated Request]
    C --> |Sets user context| D[API Route Handler]
    D --> |userId| E[queryWithRLS Function]
    E --> |SET LOCAL app.user_id| F[PostgreSQL Transaction]
    F --> |RLS Policies Applied| G[Filtered Results]
    G --> H[Response to Client]

    I[RLS Policies] --> F
    J[get_auth_user_id Function] --> I
```

**Flow Explanation:**
1. Middleware validates JWT and extracts userId
2. userId passed to API route via header
3. `queryWithRLS()` sets database context
4. RLS policies filter rows automatically
5. Only authorized data returned

---

## RLS Implementation

### 1. User Context Function

The foundation of RLS is the context function that retrieves the current user:

```sql
CREATE OR REPLACE FUNCTION public.get_auth_user_id()
RETURNS TEXT AS $$
BEGIN
  RETURN current_setting('app.user_id', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

**How it works:**
- PostgreSQL allows storing variables in transaction context
- `current_setting('app.user_id')` reads the variable set by application
- Returns the authenticated user's ID for policy evaluation

### 2. Setting User Context

Application code sets the user context in each transaction:

```typescript
// core/lib/db.ts
export async function queryWithRLS<T = any>(
  query: string,
  params: any[] = [],
  userId?: string | null
): Promise<T[]> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Set RLS context for this transaction
    if (userId) {
      await client.query(`SET LOCAL app.user_id = '${userId.replace(/'/g, "''")}'`);
    }

    // Execute query with RLS applied
    const result = await client.query(query, params);

    await client.query('COMMIT');
    return result.rows;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
```

**Key Points:**
- Uses `SET LOCAL` to scope variable to current transaction
- Escapes userId to prevent SQL injection
- Commits transaction to apply RLS policies
- Automatically releases connection back to pool

### 3. Enabling RLS on Tables

RLS must be explicitly enabled on each table:

```sql
-- Enable RLS (blocks all access by default)
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;

-- Create policies to allow specific access
CREATE POLICY "users_can_view_own_tasks" ON "tasks"
  FOR SELECT
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));
```

**Important:** Enabling RLS without policies blocks ALL access to the table.

---

## RLS Policy Types

### Auth / identity tables (hardened — `users`, `account`, `session`, `verification`)

> ⚠️ **Changed in beta.167.** These tables used to ship `USING (true) WITH CHECK (true)`
> (fully permissive). Under real RLS that was a **PII leak**: any authenticated user
> could read every row of `users` (names/emails), `account` (Better Auth
> credentials/providers) and `session` (other users' sessions/tokens). The core now
> ships **per-user / staff / service-only** policies in `migrations/002_auth_tables.sql`.
> Do **not** reintroduce `USING (true)` on these tables.

```sql
-- users: a user sees ITSELF + the staff of teams it shares, plus bypass roles.
-- (auth_user_can_see_user / can_bypass_rls are defined in migration 001.)
CREATE POLICY "Users self and staff read" ON "users"
  FOR SELECT TO authenticated
  USING (
    (SELECT public.can_bypass_rls())
    OR id = (SELECT public.get_auth_user_id())
    OR public.auth_user_can_see_user(id)
  );
-- writes: identity is managed by the auth service; a user may edit ITS OWN row.
CREATE POLICY "Users service insert" ON "users"
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.can_bypass_rls()));
CREATE POLICY "Users self update" ON "users"
  FOR UPDATE TO authenticated
  USING ((SELECT public.can_bypass_rls()) OR id = (SELECT public.get_auth_user_id()))
  WITH CHECK ((SELECT public.can_bypass_rls()) OR id = (SELECT public.get_auth_user_id()));

-- account / session: only the owner reads its own rows; writes are service-only.
CREATE POLICY "Account self read" ON "account"
  FOR SELECT TO authenticated
  USING ((SELECT public.can_bypass_rls()) OR "userId" = (SELECT public.get_auth_user_id()));
CREATE POLICY "Account service write" ON "account"
  FOR ALL TO authenticated USING ((SELECT public.can_bypass_rls())) WITH CHECK ((SELECT public.can_bypass_rls()));

-- verification (no userId — email/reset tokens): service-only.
CREATE POLICY "Verification service all" ON "verification"
  FOR ALL TO authenticated USING ((SELECT public.can_bypass_rls())) WITH CHECK ((SELECT public.can_bypass_rls()));
```

**How does login still work if these are locked down?** Better Auth reads/writes
these tables **without a user GUC** during login/verification (the user isn't
authenticated yet), so it runs on the **service connection** (`DATABASE_SERVICE_URL`,
RLS-bypass) — see [Enforcement Layer (beta.167+)](#enforcement-layer-beta167). With it,
login works **and** the hardened policies stay active for normal user requests.

### Restrictive Policies (Application Tables)

Application tables use strict user-scoped policies:

#### User Metadata Table

```sql
ALTER TABLE "user_metas" ENABLE ROW LEVEL SECURITY;

-- Owner or admin can do everything
CREATE POLICY "users_metas_owner_or_admin_all" ON "user_metas"
  FOR ALL
  TO authenticated
  USING (
    "userId" = (SELECT public.get_auth_user_id())
    OR EXISTS (
      SELECT 1 FROM "user"
      WHERE id = (SELECT public.get_auth_user_id())
        AND role IN ('admin', 'superadmin')
    )
  )
  WITH CHECK (
    "userId" = (SELECT public.get_auth_user_id())
    OR EXISTS (
      SELECT 1 FROM "user"
      WHERE id = (SELECT public.get_auth_user_id())
        AND role IN ('admin', 'superadmin')
    )
  );

-- Public read for public metadata
CREATE POLICY "users_metas_public_read" ON "user_metas"
  FOR SELECT
  TO anon
  USING ("isPublic" = TRUE);
```

#### Entity Tables (Standard Pattern)

```sql
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;

-- Users can view their own tasks
CREATE POLICY "users_can_view_own_tasks" ON "tasks"
  FOR SELECT
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));

-- Users can create tasks for themselves
CREATE POLICY "users_can_create_own_tasks" ON "tasks"
  FOR INSERT
  TO authenticated
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));

-- Users can update their own tasks
CREATE POLICY "users_can_update_own_tasks" ON "tasks"
  FOR UPDATE
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()))
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));

-- Users can delete their own tasks
CREATE POLICY "users_can_delete_own_tasks" ON "tasks"
  FOR DELETE
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));
```

### Call the helpers as `(SELECT ...)`

Write the helper functions in a policy wrapped in a sub-select: `(SELECT public.get_auth_user_id())`, `(SELECT public.is_superadmin())`, `(SELECT public.can_bypass_rls())`. The call has no reference to the row, so Postgres evaluates it once per statement (an `InitPlan`) and reuses the result; called bare, it can be evaluated for every row the policy checks. The result is the same either way, and on a 100,000-row table with a team policy a full scan went from about 1.7 s to about 15 ms.

`get_user_team_ids()` returns an array, and `ANY ((SELECT ...))` would read the sub-select as a set of rows, so cast the array:

```sql
USING (
  (SELECT public.is_superadmin())
  OR "teamId" = ANY ((SELECT public.get_user_team_ids())::text[])
)
```

The entity templates and core's policies use this form. Migration `043_rls_helpers_select_wrapper.sql` rewrites, in the database, every policy of the `public` schema that still calls a helper without it, including the entity tables you created from the earlier templates and your own policies, keeping each policy's name, command and roles. `pnpm db:migrate` applies it. A policy it cannot rewrite safely stays as it was: one with a quoted string that contains a helper call, or one Postgres rejects after the rewrite. Wrap those by hand. The file prints a warning naming such a policy, `⚠️  <policy> on <table> left unchanged: ...`, only when it runs as a migration, which is once per database and sees the policies that exist at that moment. The step that `pnpm db:migrate` runs after the entity migrations (below) leaves such a policy as it is and prints nothing about it, on a new database and on an upgraded one, and does not list it in a dry run.

The migration changes the database, not your `.sql` files. A project's own entity migration files are applied after core's on a fresh database, in CI and by a new developer, and `pnpm db:migrate` applies the same rewrite again after them (see [A new database and an upgraded one](#a-new-database-and-an-upgraded-one)), so the policies end wrapped either way. Wrap the calls in your files too, so that applying them by hand gives the same result: wrap each helper call in a `CREATE POLICY` (`public.get_auth_user_id()` becomes `(SELECT public.get_auth_user_id())`, and `= ANY (public.get_user_team_ids())` becomes `= ANY ((SELECT public.get_user_team_ids())::text[])`; the same cast goes after `ALL`). The same goes for a migration of yours that drops and recreates a policy. To run the rewrite on a database without `pnpm db:migrate`, apply the file; it is idempotent:

```bash
psql "$DATABASE_URL" -f node_modules/@nextsparkjs/core/migrations/043_rls_helpers_select_wrapper.sql
```

The rewrite only touches policy expressions. The bodies of functions and triggers keep calling the helpers directly, which is correct there.

To list the policies that still have a bare call:

```sql
SELECT tablename, policyname
FROM pg_policies
WHERE schemaname = 'public'
  AND (coalesce(qual, '') || ' ' || coalesce(with_check, ''))
      ~ '(?<!SELECT )(?<![.\w])(?<!get_user_team_ids\()(get_user_team_ids|is_superadmin|can_bypass_rls|get_auth_user_id)\(\)';
```

`ALTER POLICY` takes an `ACCESS EXCLUSIVE` lock on each table, and the migration keeps the locks it has taken until its transaction ends, while it waits for the next table. On a quiet database that is milliseconds. Behind a long-running transaction on one of the tables, reads of the tables it already holds queue until that transaction ends, and a transaction that touches those tables in a different order can deadlock with it. Run it in a quiet window, or set a limit first: with `SET lock_timeout = '5s'` (or a deadlock, or a role without the privilege to alter the policies) the file fails as a whole, nothing changes, it is not recorded as run, and the next `pnpm db:migrate` starts it over.

### A new database and an upgraded one

Core's migrations run before the project's entity migrations, and `033`, `035` and `043` change policies on tables the entity migrations create. On a database where those tables exist they do. On a new database they do not exist yet, and the entity migrations of an earlier template create the policies that template declared. So that both end the same, `pnpm db:migrate` finishes its schema phase, after the migrations of the project and its plugins and before the sample data, with a step that is not recorded as run. It changes only what still needs it:

- `entity_taxonomy_relations` (the three `authenticated` policies `Entity taxonomy relations authenticated read`, `insert` and `delete`), `pages_metas` (`pages_metas_auth_all`) and `posts_metas` (`posts_metas_auth_all`): a policy that is still the earlier template's, with the same name, command and role and `true` as its expression, is replaced by the statement of `033` or `035`. After `pnpm db:migrate` the rows of these tables are read and written on the `nextspark_app` connection only for entities that belong to the caller's teams.
- `cleanup_entity_taxonomy_relations()` is `SECURITY DEFINER` with `search_path = public` when it was the earlier template's function.
- The rewrite of `043` is applied again, so a policy created by an entity migration has its helper calls wrapped.

A policy with the same name and another expression, role or command is the project's own and stays as it is. A policy you wrote on purpose as `USING (true)` with one of these names, as a permissive policy for `authenticated` and the same command, cannot be told apart from the template's and is replaced on every run: give it another name or another expression (`1 = 1` is kept).

The step runs in two transactions, each starting with the same advisory lock, so two `pnpm db:migrate` at once wait for each other. The first replaces the policies above and the function; the second wraps the helper calls of every policy that still has them bare, with the rule of `043` (the step reads the patterns and replacements from that file). When there is nothing to change the step only reads: it prints nothing and takes no lock that blocks a read or a write of a table. Otherwise it prints one line per policy it changes. `pnpm db:migrate --dry-run` reads the same way and lists what a real run would change in the database as it is now, so a database with migrations still pending shows only what it has today. For the policies of `033` and `035` it says "would try to replace": it does not try the statement, so on a schema whose column types do not fit it (below) the real run warns instead.

- **A table owned by another role.** The role that runs `db:migrate` must be able to act as the owner of a table to change its policies. For the tables of the first transaction a different owner stops the run with a message naming the policy, the table and the owner. For a policy that only needs its helper calls wrapped it is a warning with the same three names, printed on each run, and the run goes on: the policies of the tables the role does own are wrapped in that run. Run `pnpm db:migrate` as the owning role to wrap it.
- **A schema the statement does not fit.** If the statement of `033` or `035` cannot be applied because of the column types (for example a `uuid` `"teamId"`), the policy stays as it is, with a warning that names it and is printed again at the end of the run. Write a policy of your own for it that limits the rows to the caller's teams, as the statement of `033` or `035` does; the rest of the step goes on.
- **A failure.** A timeout (`MIGRATION_TIMEOUT_SECONDS`), a deadlock or a lost connection rolls back the transaction it happened in, names the policy and the table, and the next `pnpm db:migrate` starts again. The step waits for a lock on a table it has to change, as `033`, `035` and `043` do: run it in a quiet window or with `MIGRATION_TIMEOUT_SECONDS`.
- **A policy `043` leaves alone**, because its expression has a quoted string that contains a helper call or Postgres rejects it after the rewrite, is not a change and is not listed.

To see the result on a database:

```sql
SELECT tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE tablename IN ('entity_taxonomy_relations', 'pages_metas', 'posts_metas')
ORDER BY tablename, policyname;
```

### Your own helper functions

Migration 043 rewrites only the calls to core's four helpers. A function of your project that a policy calls, for example one that returns the ids the user can read, keeps its bare call and can be evaluated for every row the policy checks. 043 does not make such a policy slower: it only takes core's calls out of the per-row work. Measured on PostgreSQL 15 as `nextspark_app`, a `count(*)` over a 50,000-row table guarded by `is_superadmin() OR "teamId" = ANY (get_user_team_ids()) OR id = ANY (project_accessible_ids())` took about 3.5 s, about 2.2 s after 043, and about 0.22 s with the project's call wrapped too. The plan was a sequential scan at all three stages, and the same rows were visible.

Wrap your own calls the same way, whenever their arguments do not read the row (no arguments, constants, or core's helpers), with the same cast in front of an array:

```sql
USING (
  (SELECT public.is_superadmin())
  OR id = ANY ((SELECT public.project_accessible_ids())::text[])
  OR id = ANY ((SELECT public.project_ids_for((SELECT public.get_auth_user_id())))::text[])
)
```

A function that takes a column of the row (`public.can_read(id)`) cannot be wrapped: its answer depends on the row. Make it return the whole set once instead, and compare the column with that set, as above.

Inside the function, a comparison with `public.get_auth_user_id()` uses an index since migration `046_rls_auth_helpers_stable.sql`, which declares `get_auth_user_id()` and `get_auth_user_email()` `STABLE`. Before it, `get_auth_user_id()` was `VOLATILE`: a bare call in a `WHERE` was evaluated for every row of the table the function read, and no index on that column could be used. Measured as `nextspark_app` on PostgreSQL 15, with a helper that reads a 20,300-row table of grants with the bare call: one call took about 26 ms before 046 and about 0.05 ms after it, and a `count(*)` over 1,000 rows whose policy calls that helper bare for every row went from about 52 s to about 0.05 s (the same 142 rows visible). `STABLE` holds within one statement: a statement still sees an `app.user_id` set by an earlier statement of the same transaction. On a database without 046, write `(SELECT public.get_auth_user_id())` inside the function too. Wrapping the policy's own call is still worth it: with 046 the helper is fast, but a bare call is still made once per row.

```sql
CREATE OR REPLACE FUNCTION public.project_accessible_ids()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg("itemId"), ARRAY[]::text[])
  FROM public."item_grants"
  WHERE "userId" = (SELECT public.get_auth_user_id())
$$;
```

A call with no arguments never depends on the row, so every bare one in a policy can be wrapped. To list them (a call inside a sub-select already runs once, and `get_user_team_ids(get_auth_user_id())` is left out for that reason):

```sql
SELECT tablename, policyname, regexp_matches(coalesce(qual, '') || ' ' || coalesce(with_check, ''),
       '(?<!SELECT )(?<![.\w])(?<!get_user_team_ids\()\m(\w+)\(\)', 'g') AS bare_call
FROM pg_policies
WHERE schemaname = 'public';
```

Run it with `public` on the `search_path` (the default), so the policies print their calls without the schema.

---

## RLS Policy Operations

### Policy Types

**FOR SELECT** - Controls read access
```sql
CREATE POLICY "policy_name" ON "table"
  FOR SELECT
  TO authenticated
  USING (condition);
```

**FOR INSERT** - Controls create access
```sql
CREATE POLICY "policy_name" ON "table"
  FOR INSERT
  TO authenticated
  WITH CHECK (condition);
```

**FOR UPDATE** - Controls update access
```sql
CREATE POLICY "policy_name" ON "table"
  FOR UPDATE
  TO authenticated
  USING (condition)      -- Which rows can be selected for update
  WITH CHECK (condition); -- What values can be set
```

**FOR DELETE** - Controls delete access
```sql
CREATE POLICY "policy_name" ON "table"
  FOR DELETE
  TO authenticated
  USING (condition);
```

**FOR ALL** - Controls all operations
```sql
CREATE POLICY "policy_name" ON "table"
  FOR ALL
  TO authenticated
  USING (condition)
  WITH CHECK (condition);
```

### Policy Targets

**TO authenticated** - Applies to authenticated users
```sql
CREATE POLICY "policy" ON "table"
  FOR SELECT
  TO authenticated
  USING (...);
```

**TO anon** - Applies to the PostgreSQL `anon` role
```sql
CREATE POLICY "policy" ON "table"
  FOR SELECT
  TO anon
  USING (...);
```
> ⚠️ **The NextSpark app does NOT use the `anon` role.** Public/unauthenticated reads
> enter the app with `userId = null`, which routes to the **service connection
> (RLS-bypass)** and is filtered in SQL by the handler (e.g. `status = 'published'`) —
> not by an `anon` RLS policy. `TO anon` policies only matter if you expose the
> **Supabase PostgREST / Data API** directly. Migration `022` deliberately **revokes**
> `anon` as defense-in-depth for that surface. See
> [Enforcement Layer (beta.167+)](#enforcement-layer-beta167).

**TO public** - Applies to all users (authenticated + anonymous)
```sql
CREATE POLICY "policy" ON "table"
  FOR SELECT
  TO public
  USING (...);
```

---

## Common RLS Patterns

### Pattern 1: Owner-Only Access

Users can only access their own records:

```sql
-- Read own records
CREATE POLICY "users_can_view_own" ON "entity"
  FOR SELECT
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));

-- Create records for themselves
CREATE POLICY "users_can_create_own" ON "entity"
  FOR INSERT
  TO authenticated
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));

-- Update own records
CREATE POLICY "users_can_update_own" ON "entity"
  FOR UPDATE
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()))
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));

-- Delete own records
CREATE POLICY "users_can_delete_own" ON "entity"
  FOR DELETE
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()));
```

### Pattern 2: Owner or Admin Access

Owner can access their records, admin can access all:

```sql
CREATE POLICY "owner_or_admin_access" ON "tasks"
  FOR ALL
  TO authenticated
  USING (
    "userId" = (SELECT public.get_auth_user_id())
    OR EXISTS (
      SELECT 1 FROM "user"
      WHERE id = (SELECT public.get_auth_user_id())
        AND role IN ('admin', 'superadmin')
    )
  )
  WITH CHECK (
    "userId" = (SELECT public.get_auth_user_id())
    OR EXISTS (
      SELECT 1 FROM "user"
      WHERE id = (SELECT public.get_auth_user_id())
        AND role IN ('admin', 'superadmin')
    )
  );
```

### Pattern 3: Public Read, Owner Write

Anyone can read, only owner can modify:

```sql
-- Public read
CREATE POLICY "public_read" ON "blog_posts"
  FOR SELECT
  TO public
  USING ("published" = true);

-- Owner write
CREATE POLICY "owner_write" ON "blog_posts"
  FOR ALL
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()))
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));
```

### Pattern 4: Shared Resources

All authenticated users can access:

```sql
CREATE POLICY "shared_read" ON "shared_resources"
  FOR SELECT
  TO authenticated
  USING (true);

-- But only owner can modify
CREATE POLICY "owner_modify" ON "shared_resources"
  FOR ALL
  TO authenticated
  USING ("userId" = (SELECT public.get_auth_user_id()))
  WITH CHECK ("userId" = (SELECT public.get_auth_user_id()));
```

### Pattern 5: Team-Based Access

Users can access records for their team:

```sql
CREATE POLICY "team_access" ON "projects"
  FOR ALL
  TO authenticated
  USING (
    "teamId" IN (
      SELECT "teamId" FROM "team_members"
      WHERE "userId" = (SELECT public.get_auth_user_id())
    )
  );
```

---

## Using RLS in Application Code

### Query Functions

**For Better Auth Tables (No RLS):**
```typescript
import { query, queryOne, queryRows } from '@nextsparkjs/core/lib/db'

// Direct queries (Better Auth tables)
const user = await queryOne(
  'SELECT * FROM "user" WHERE id = $1',
  [userId]
)

const sessions = await queryRows(
  'SELECT * FROM "session" WHERE "userId" = $1',
  [userId]
)
```

**For Application Tables (With RLS):**
```typescript
import { queryWithRLS, queryOneWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db'

// Query with RLS context
const tasks = await queryWithRLS(
  'SELECT * FROM tasks WHERE status = $1 ORDER BY "createdAt" DESC',
  ['in_progress'],
  userId // Sets RLS context
)

// Get single record with RLS
const task = await queryOneWithRLS(
  'SELECT * FROM tasks WHERE id = $1',
  [taskId],
  userId
)

// Mutation with RLS
await mutateWithRLS(
  'INSERT INTO tasks (title, "userId") VALUES ($1, $2)',
  ['New task', userId],
  userId
)
```

### API Route Example

```typescript
// api/tasks/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { queryWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'

export async function GET(request: NextRequest) {
  // Authenticate request — declares the scope it needs; a key without it
  // is rejected here, before RLS is ever consulted (fails closed, #93)
  const authResult = await authenticateRequest(request, { requiredScope: 'tasks:read' })
  if (!authResult.success) {
    return createAuthFailureResponse(authResult)
  }

  // Query with RLS - automatically filtered by userId
  const tasks = await queryWithRLS(
    'SELECT * FROM tasks ORDER BY "createdAt" DESC',
    [],
    authResult.user.id
  )

  return NextResponse.json({ success: true, data: tasks })
}

export async function POST(request: NextRequest) {
  const authResult = await authenticateRequest(request, { requiredScope: 'tasks:write' })
  if (!authResult.success) {
    return createAuthFailureResponse(authResult)
  }

  const { title, description } = await request.json()

  // RLS verifies userId matches context
  const result = await mutateWithRLS(
    `INSERT INTO tasks (id, "userId", title, description)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [crypto.randomUUID(), authResult.user.id, title, description],
    authResult.user.id
  )

  return NextResponse.json({ success: true, data: result.rows[0] })
}
```

### Transaction with RLS

```typescript
import { getTransactionClient } from '@nextsparkjs/core/lib/db'

export async function updateTaskWithHistory(taskId: string, updates: any, userId: string) {
  const client = await getTransactionClient(userId)

  try {
    await client.query('BEGIN')

    // Update task (RLS ensures user owns it)
    await client.query(
      'UPDATE tasks SET title = $1 WHERE id = $2',
      [updates.title, taskId]
    )

    // Create history record (same RLS context)
    await client.query(
      'INSERT INTO task_history (taskId, userId, action) VALUES ($1, $2, $3)',
      [taskId, userId, 'updated']
    )

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
```

---

## Security Benefits

### 1. Data Isolation

**Problem:** Application code might accidentally expose other users' data.

```typescript
// ❌ Without RLS - Vulnerable
const tasks = await db.query('SELECT * FROM tasks');
// Returns ALL tasks from ALL users
```

**Solution:** RLS automatically filters by user.

```typescript
// ✅ With RLS - Secure
const tasks = await queryWithRLS('SELECT * FROM tasks', [], userId);
// Returns ONLY current user's tasks
```

### 2. Prevention of Developer Errors

**Problem:** Developer forgets to add WHERE clause.

```typescript
// ❌ Developer error - missing filter
const result = await db.query('SELECT * FROM tasks');
```

**Solution:** RLS applies filter automatically.

```typescript
// ✅ RLS applies filter even if developer forgets
const result = await queryWithRLS('SELECT * FROM tasks', [], userId);
// Database automatically adds: WHERE userId = 'current_user'
```

### 3. Defense Against SQL Injection

**Problem:** Malicious attempt to access other users' data.

```typescript
// Attacker tries: taskId = "1' OR '1'='1"
const task = await db.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
```

**Solution:** RLS limits access even if injection succeeds.

```typescript
// Even if injection bypasses WHERE clause, RLS still applies
const task = await queryWithRLS(
  'SELECT * FROM tasks WHERE id = $1',
  [taskId],
  userId
);
// Database enforces: AND userId = 'current_user'
```

### 4. Audit and Compliance

**Benefits:**
- All queries automatically user-scoped
- Complete audit trail via PostgreSQL logs
- Simplified compliance (GDPR, CCPA, etc.)
- Evidence of data protection measures

### 5. Protection Against Application Bugs

**Scenario:** Application has a bug that exposes wrong data.

```typescript
// Bug in application code
const wrongUserId = 'user-123'; // Should be current user
const tasks = await queryWithRLS('SELECT * FROM tasks', [], wrongUserId);
// RLS still protects: only returns tasks for wrongUserId, not all users
```

---

## Testing RLS Policies

### Manual Testing

**1. Test as Different Users:**
```typescript
// Create test data for multiple users
const user1Tasks = await queryWithRLS(
  'SELECT * FROM tasks',
  [],
  'user-1'
);

const user2Tasks = await queryWithRLS(
  'SELECT * FROM tasks',
  [],
  'user-2'
);

// Verify isolation
assert(user1Tasks.every(t => t.userId === 'user-1'));
assert(user2Tasks.every(t => t.userId === 'user-2'));
```

**2. Test Policy Enforcement:**
```typescript
// Try to insert task for another user
const result = await mutateWithRLS(
  'INSERT INTO tasks ("userId", title) VALUES ($1, $2)',
  ['other-user', 'Malicious task'],
  'current-user' // RLS context
);
// Should fail or return 0 rows affected
```

**3. Test Admin Override:**
```typescript
// Test admin can access all records
const adminUserId = 'admin-user-id';
const allTasks = await queryWithRLS(
  'SELECT * FROM tasks',
  [],
  adminUserId
);
// Should return tasks from all users if policy allows
```

### Automated Tests

```typescript
// test/integration/rls.test.ts
import { queryWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db';

describe('RLS Policies', () => {
  it('isolates user data', async () => {
    const user1 = 'user-1';
    const user2 = 'user-2';

    // Create task for user1
    await mutateWithRLS(
      'INSERT INTO tasks (id, "userId", title) VALUES ($1, $2, $3)',
      ['task-1', user1, 'User 1 Task'],
      user1
    );

    // User 2 should not see user 1's tasks
    const user2Tasks = await queryWithRLS(
      'SELECT * FROM tasks',
      [],
      user2
    );

    expect(user2Tasks).not.toContainEqual(
      expect.objectContaining({ id: 'task-1' })
    );
  });

  it('prevents unauthorized updates', async () => {
    // Try to update another user's task
    const result = await mutateWithRLS(
      'UPDATE tasks SET title = $1 WHERE id = $2',
      ['Hacked', 'other-user-task'],
      'current-user'
    );

    expect(result.rowCount).toBe(0);
  });
});
```

### Database-Level Testing

```sql
-- Test RLS policies directly in database

-- Set user context
SET LOCAL app.user_id = 'user-123';

-- Query should only return user's data
SELECT * FROM tasks;
-- Verify results are filtered

-- Try to access another user's data
SELECT * FROM tasks WHERE "userId" = 'other-user';
-- Should return empty set

-- Reset context
RESET app.user_id;
```

---

## Troubleshooting

### No Rows Returned

**Problem:** Query returns empty set unexpectedly.

**Possible Causes:**
1. RLS context not set correctly
2. User doesn't own any records
3. Policy too restrictive

**Solution:**
```typescript
// Check if userId is set
console.log('Query userId:', userId);

// Verify user owns records
const allRecords = await query('SELECT * FROM tasks WHERE "userId" = $1', [userId]);
console.log('User owns records:', allRecords.length);

// Check RLS is setting context
// In database: SELECT current_setting('app.user_id', true);
```

### RLS Not Filtering

**Problem:** User sees other users' data.

**Possible Causes:**
1. RLS not enabled on table
2. Permissive policy exists
3. Using direct query instead of queryWithRLS

**Solution:**
```sql
-- Verify RLS is enabled
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public' AND tablename = 'tasks';
-- rowsecurity should be true

-- Check policies
SELECT policyname, cmd, qual
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'tasks';
```

### Performance Issues

**Problem:** Queries slow with RLS.

**Solution:**
1. Add index on `userId` column
2. Optimize policy conditions
3. Use materialized views for complex policies

```sql
-- Add index for RLS filtering
CREATE INDEX idx_tasks_user_id ON tasks("userId");

-- Analyze query performance
EXPLAIN ANALYZE SELECT * FROM tasks;
```

---

## Best Practices

### Do's ✅

**1. Always Enable RLS on Application Tables**
```sql
ALTER TABLE "entity" ENABLE ROW LEVEL SECURITY;
```

**2. Use queryWithRLS for Application Data**
```typescript
// ✅ CORRECT
const data = await queryWithRLS(query, params, userId);
```

**3. Create Comprehensive Policies**
```sql
-- Cover all operations (SELECT, INSERT, UPDATE, DELETE)
CREATE POLICY "users_can_view" ON "entity" FOR SELECT ...;
CREATE POLICY "users_can_create" ON "entity" FOR INSERT ...;
CREATE POLICY "users_can_update" ON "entity" FOR UPDATE ...;
CREATE POLICY "users_can_delete" ON "entity" FOR DELETE ...;
```

**4. Test Policies Thoroughly**
```typescript
// Test as different users
// Test edge cases
// Test admin access
```

**5. Index RLS Columns**
```sql
CREATE INDEX idx_entity_user_id ON "entity"("userId");
```

### Don'ts ❌

**1. Never Bypass RLS in Application**
```typescript
// ❌ BAD - Bypasses RLS
const data = await query('SELECT * FROM tasks');

// ✅ GOOD - Uses RLS
const data = await queryWithRLS('SELECT * FROM tasks', [], userId);
```

**2. Never Disable RLS in Production**
```sql
-- ❌ BAD - Disables protection
ALTER TABLE "tasks" DISABLE ROW LEVEL SECURITY;
```

**3. Never Use Overly Permissive Policies**
```sql
-- ❌ BAD - Allows everything
CREATE POLICY "allow_all" ON "tasks"
  FOR ALL USING (true);
```

**4. Never Hardcode User IDs in Policies**
```sql
-- ❌ BAD - Hardcoded user
USING ("userId" = 'user-123')

-- ✅ GOOD - Dynamic user
USING ("userId" = (SELECT public.get_auth_user_id()))
```

---

## Enforcement Layer (beta.167+)

RLS is only *evaluated* when the app connects to Postgres as a **non-owner** role
(the table owner bypasses RLS unless `FORCE`). beta.167 ships the machinery to run
RLS for real. **It is backward-compatible and opt-in**: an install that keeps
connecting as the owner behaves exactly as before; the "cutover" is enabled via env.

### Two connection pools (`src/lib/db.ts`)

| Pool | Env var | Used for | RLS |
|---|---|---|---|
| **app** | `DATABASE_URL` | user requests (carry a `userId`) | evaluated (`SET LOCAL app.user_id`) |
| **service** | `DATABASE_SERVICE_URL` (falls back to `DATABASE_URL` only while that is the owner; required after the cutover) | system ops without a user | **bypass** |

Routing is by **presence of `userId`**:

- `queryWithRLS / queryOneWithRLS / mutateWithRLS / getTransactionClient` **with** a
  `userId` → app pool + GUC (RLS applies). **Without** a `userId` → service pool (bypass).
- The no-context family **`query` / `queryOne` / `queryRows` ALWAYS routes to the
  service pool (bypass)** — they are system operations by definition. Never use them
  for a user-scoped read that must be RLS-filtered.
- Force the service pool even when a `userId` is present with
  `mutateWithRLS(sql, params, userId, { service: true })` or `getServiceTransactionClient()`.

### When you MUST force the service pool

Privileged **bootstrap** writes that create the **first** membership/subscription of a
team can't satisfy the membership-based RLS insert policies under the user's own GUC
(the user isn't a member yet). These run on the service pool: `TeamService.create`,
`teams/actions.ts:createTeam`, `addUserToGlobalTeam`, `TeamMemberService.add`.
Authorization for them is enforced at the API/action layer, not by RLS.

**System reads the acting user cannot make.** A check that asks something about the team, not about the user, reads
on the service pool too, when the policy would hide the row from the user it runs for. The plan checks are the case:
`SubscriptionService.hasFeature` and `checkQuota` read the team's subscription, and the subscriptions policy shows it
to the owners and admins of the team only. Read as a member, it came back empty and every create the plan limits was
refused as over quota. Pass no `userId` to such a read, and decide who may ask before it: `canPerformAction` checks
the membership first.

### Runtime role + cutover

- Migration `022_rls_runtime_roles.sql` creates `nextspark_app` (non-owner, member of
  `authenticated`, **no** `BYPASSRLS`) + grants + an `anon` lockdown.
- **Migrations run as the OWNER**; the runtime runs as `nextspark_app`. Provide the
  owner credential via **`MIGRATE_DATABASE_URL`** (falls back to `DATABASE_URL`).
- **Gotcha:** post-cutover `DATABASE_URL` is a non-owner role — any operation that
  assumed owner (e.g. raw DDL, seeds) behaves differently. Keep those on the
  migrate/service connection.

**Cutover runbook (opt-in).** A project in development does not need it: the owner's URL in `DATABASE_URL` is enough, and `nextspark doctor` warns that row-level security is not applied. Do it before production, and to try the policies locally. A project created with 0.1.0-beta.213 or later does not start in production without it: see [below](#a-production-server-that-does-not-start).

1. Run migrations (creates `nextspark_app`): `pnpm db:migrate` against a fresh database (in-place migration edits
   require a fresh DB — the runner tracks by filename, not content hash).
2. Set `DATABASE_SERVICE_URL` (Supabase: the `service_role` string, which has
   `BYPASSRLS`; self-hosted: the owner or a dedicated bypass role). **Required before step 3**:
   without it, sign-in and API-key lookups fall back to `DATABASE_URL`, see no rows under RLS
   and answer 401. A `BYPASSRLS` role that does not own the tables also needs grants on them
   (without them the queries fail with `permission denied`, a 500, not a 401); Supabase's
   `service_role` already has them.
3. Give `nextspark_app` a way to log in, then point `DATABASE_URL` at it. Migration 022 creates the role without `LOGIN` and without a password, so a connection as `nextspark_app` is refused until you do this once. Run it in `psql` as a superuser, or as the owner when the owner has `CREATEROLE` (on PostgreSQL 16 and later also `ADMIN OPTION` on the role); a plain owner gets `permission denied`. The role and its password belong to the whole cluster, not to one database. Set the password with `\password`, which sends only a hash, so the password does not end in the psql history or the server log (an `ALTER ROLE ... PASSWORD '...'` typed in clear does):

   ```sql
   ALTER ROLE nextspark_app LOGIN;
   \password nextspark_app
   ```

   Then put the URLs in the **environment of the host** that runs the application (in `.env` for a local try; a password with characters that are special in a URL goes percent-encoded):

   ```bash
   DATABASE_URL="postgresql://nextspark_app:<password>@<host>:5432/<database>"
   DATABASE_SERVICE_URL="postgresql://<owner>:<owner password>@<host>:5432/<database>"   # step 2
   MIGRATE_DATABASE_URL="postgresql://<owner>:<owner password>@<host>:5432/<database>"  # step 4
   ```

   A managed host (Supabase and the like) may create or manage this role itself: use its own way of setting the role's password.
4. Set `MIGRATE_DATABASE_URL` to the owner connection for future migrations.
5. Verify: `pnpm exec nextspark doctor` reports "Row-level security applies"; login works (Better Auth via service); a plain member's LIST/READ is
   team-scoped; cross-tenant access is denied.

**Where the default comes from.** Migrations run as the owner, and `DATABASE_URL` is the
only connection a fresh project has, so the application connects as the owner too. An
owner, a superuser and a role with `BYPASSRLS` skip every policy, and
`DATABASE_SERVICE_URL` falls back to `DATABASE_URL` (a fallback that stops working after the cutover). Before the cutover nothing
changes, and RLS filters nothing. Application checks that
rely on it (for example, which related records a user can see) let everything through.

**Checking which role you have.** `nextspark doctor` runs the "Row-level security"
check against `DATABASE_URL`: it prints the role, `superuser`, `bypassrls` and how many
tables with RLS the role owns, and warns when RLS is not applied. It also warns when RLS
applies and `DATABASE_SERVICE_URL` is not set (in the environment, `.env.local` or `.env`):
sign-in fails with 401 `User not found`. The same query runs
once when a production server starts (not in development, not during `next build`) and
logs one `[rls]` error if the role skips RLS or, when RLS applies, one warning if `DATABASE_SERVICE_URL` is
not set, nothing otherwise. The message names the variable, never a URL, and it is silent when the
database is unreachable or the role cannot read `pg_roles`. By hand:

```sql
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;
SELECT count(*) FROM pg_class
 WHERE relkind IN ('r','p') AND relrowsecurity
   AND relnamespace = to_regnamespace(current_schema())
   AND pg_has_role(current_user, relowner, 'USAGE')  -- owned directly or through an inherited role
   AND NOT relforcerowsecurity;  -- tables the role owns and RLS skips
```

RLS applies when `rolsuper` and `rolbypassrls` are false and the count is 0. After the
cutover, the doctor passes and the start logs nothing as long as `DATABASE_SERVICE_URL` is set
(without it the doctor warns and the start logs the warning above).

#### A production server that does not start

With `security: { requireRls: true }` in `config/app.config.ts`, a production server (`NODE_ENV=production`, a Vercel preview included) stops at start when the role of `DATABASE_URL` skips RLS. A project created with 0.1.0-beta.213 or later has it. An older project starts and logs the error; add the line to turn it on, after the cutover.

- **To fix it:** follow the cutover runbook above.
- **To accept it in one environment:** set `NEXTSPARK_ALLOW_RLS_BYPASS=true` there, for example to try `pnpm build` and `pnpm start` on your computer. The checks of the application still apply; the policies of the database do not.

The start waits up to three seconds for the answer. If the database cannot be read, the server starts: the check does not stop a server because of a database that is down.

`nextspark doctor` reports the bypass as a failure (exit code 1) when `NODE_ENV` is `production`, in the environment or in the project's `.env` files, and as a warning otherwise or with `NEXTSPARK_ALLOW_RLS_BYPASS=true`.

**`USER_NOT_FOUND`, empty lists or 42501 after the cutover.** The policies are written `TO authenticated`, so `nextspark_app` has to be a member of `authenticated` that inherits it. Migration 022 does that `GRANT`, but when the migration role has no `CREATEROLE` and `nextspark_app` already exists (a shared cluster, a managed host) it prints a warning and goes on; `pnpm db:migrate` repeats it at the end under "Needs a superuser, by hand". Until the grant is made, `GET /api/v1/users/me` answers 404 `USER_NOT_FOUND`, `GET /api/v1/teams` returns an empty list and writes to `api_audit_log` fail with 42501. `nextspark doctor` reports it as `NS_APP_ROLE_NOT_AUTHENTICATED` with the statement; as a superuser:

```sql
GRANT authenticated TO nextspark_app WITH INHERIT TRUE;  -- PostgreSQL 16 and later
GRANT authenticated TO nextspark_app; ALTER ROLE nextspark_app INHERIT;  -- PostgreSQL 15 and before
```

### Fail-closed permission enforcement (`generic-handler.ts`)

- LIST and READ check the entity permission of the authenticated identity (previously only
  create/update/delete), for a session and for an API key alike. A member without
  `entity.list` / `entity.read` gets **403** with either credential; for an API key this is in
  addition to its scope check. `ownershipFilter` and field guards apply to both as well. Only the
  admin-bypass path is skipped.
- A **thrown error** during the permission check returns **`500 PERMISSION_CHECK_FAILED`**
  (fail-closed) — never "allow". Themes must declare `list`/`read` permissions per
  entity (the starter convention already follows).

### `ownershipFilter` (entity access config)

`ownershipFilter.linkedBy` is **optional**: omit it for **direct-field** ownership (the
entity row already carries the owner id — filtered against the current user). When
present, `linkedBy.softDelete` makes the `deletedAt IS NULL` clause conditional (set
`false` for tables without a `deletedAt` column).

### Extending core RLS from a theme

`team_role` is **`TEXT`** (not an ENUM) — themes add roles via config
(`availableTeamRoles` + `permissions.config.ts`), never `ALTER TYPE`. A theme that needs
a different tier on a **core** table (e.g. `users`/`subscriptions`) ships a phase-2
override migration that **drops the core policy by name and re-creates its own** — and
it must drop **both** the legacy and current core policy names, or the policies coexist
(RLS combines them with OR, loosening the restriction).

> **For agents:** the `rls-enforcement` skill is the operational companion to this page.

---

## Summary

**Key Concepts:**
- RLS provides database-level data isolation
- Policies automatically filter queries
- Multi-layer security (middleware + API + RLS)
- Protection against developer errors

**Policy Types:**
- Hardened per-user (auth/identity tables — `users`/`account`/`session`/`verification`)
- Restrictive (Application tables)
- Role-based (Admin access)
- Public/Private hybrid

**Implementation:**
- Enable RLS on tables
- Create policies for each operation
- Set user context in transactions
- Use queryWithRLS in application code

**Benefits:**
- Automatic data isolation
- Defense against bugs and attacks
- Simplified compliance
- Performance optimization

**Next:** [Query Optimization](./04-query-optimization.md)

---

**Last Updated**: 2026-06-12 (beta.167 — RLS Enforcement Layer)
**Version**: 1.1.0
**Status**: Complete
