# Metadata System

The metadata system allows adding dynamic fields to entities without modifying the database schema. It's perfect for custom fields, user-specific configurations, or extensible data.

## What is Metadata?

Metadata are key-value pairs stored in a separate table (`{entity}_metas`) that links to the main table via `entityId`. It allows adding unlimited fields without database migrations.

## Enabling

### In EntityConfig

```typescript
{
  access: {
    metadata: true  // Enables the metadata system
  }
}
```

With it, the API reads and writes metadata for the entity. The table is yours to create.

## The Table

The table is named `<table>_metas`, after the entity's table, and its migration goes with the entity's. The starter has a complete one to copy, with its trigger, indexes and row level security policy: `entities/tasks/migrations/002_task_metas.sql`.

```sql
CREATE TABLE IF NOT EXISTS public."tasks_metas" (
  id             TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "entityId"     TEXT NOT NULL REFERENCES public."tasks"(id) ON DELETE CASCADE,
  "metaKey"      TEXT NOT NULL,
  "metaValue"    JSONB NOT NULL DEFAULT '{}'::jsonb,
  "dataType"     TEXT DEFAULT 'json',
  "isPublic"     BOOLEAN NOT NULL DEFAULT false,
  "isSearchable" BOOLEAN NOT NULL DEFAULT false,
  "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tasks_metas_unique_key UNIQUE ("entityId", "metaKey")
);
```

`"entityId"` has the type of the entity's `id`, which is `TEXT` in the tables of NextSpark. The unique constraint is required: each write is an upsert on it. The policy checks the parent record, so metadata is visible to whoever can see the record.

## Usage in the API

### Reading

Metadata is not in a response unless you ask for it, in a list or in one record:

```bash
GET /api/v1/tasks/<id>?metas=all
GET /api/v1/tasks?metas=external_id,reminder
```

```json
{
  "success": true,
  "data": {
    "id": "...",
    "title": "My task",
    "metas": {
      "external_id": "EXT-123",
      "reminder": { "enabled": true, "days": 2 }
    }
  }
}
```

### Writing

Send a `metas` object with the record, or alone in a `PATCH`:

```bash
PATCH /api/v1/tasks/<id>
{ "metas": { "reminder": { "days": 5 } } }
```

- Only the keys you send change.
- When the stored value and the new one are both objects they are merged one level deep: above, `enabled` stays. Any other value, arrays included, is replaced.
- A key sent as `null` is ignored, not deleted.
- A text that reads as a number is stored as that number: `"85"` comes back as `85`.
- A key has 100 characters at most, and a value 1 MB. One over the limit is left out: the server logs it and the request still succeeds.
- Values are not validated against a schema, and the entity's hooks do not receive them. Check them where you read them.

## Querying from SQL

`"metaValue"` is JSONB, so `#>> '{}'` gives its text and `@>` compares objects:

```sql
SELECT t.*
FROM "tasks" t
JOIN "tasks_metas" m ON m."entityId" = t.id
WHERE m."metaKey" = 'external_id' AND m."metaValue" #>> '{}' = 'EXT-123';
```

The list endpoint of the API does not filter by metadata.

## Metadata or a Field

| | Field | Metadata |
|---|---|---|
| **Schema** | A column and a migration | None: any key |
| **Validation** | From the entity config | Yours |
| **Form and list** | Yes | No |
| **Filter and sort in the API** | Yes | No |

Use metadata for identifiers of external systems, optional settings and data that only some records have. Use a field for anything people fill in, filter by or relate to another entity.

## Moving a Key to a Field

Add the field to the config, and a new migration with the column and its values:

```sql
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "externalId" TEXT;

UPDATE "tasks" t
SET "externalId" = m."metaValue" #>> '{}'
FROM "tasks_metas" m
WHERE m."entityId" = t.id AND m."metaKey" = 'external_id';

DELETE FROM "tasks_metas" WHERE "metaKey" = 'external_id';
```

## Next Steps

1. **[Hooks and Lifecycle](./08-hooks-and-lifecycle.md)** - Validation and side effects
2. **[Permissions](./09-permissions.md)** - Who can read and write the record
