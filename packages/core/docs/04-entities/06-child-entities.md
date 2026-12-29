# Child Entities

A child entity holds records that belong to one record of another entity: the items of an order, the notes of a task. A child has no life of its own: it is read and changed through its parent, with the parent's permissions, and it is deleted with it.

Use a [relation field](./04-field-types.md) instead when the other record exists on its own.

## Declare the child

A child is a folder inside its parent: `entities/<parent>/children/<child>/`. `nextspark prepare` finds it there; nothing else registers it. This adds notes to the `tasks` entity:

```text
entities/tasks/
├── tasks.config.ts
└── children/
    └── notes/
        ├── notes.config.ts
        └── migrations/
            └── 010_tasks_notes.sql
```

```typescript
// entities/tasks/children/notes/notes.config.ts
import type { ChildEntityDefinition } from '@nextsparkjs/core/lib/entities/types'

export const notesChildConfig: ChildEntityDefinition = {
  table: 'notes',
  showInParentView: true,
  hasOwnRoutes: false,
  fields: [
    {
      name: 'content',
      type: 'text',
      required: true,
      display: { label: 'Content', showInList: true, showInDetail: true, showInForm: true, order: 1 },
    },
  ],
  display: { title: 'Notes', description: 'Notes of the task', mode: 'table' },
}
```

- The name of the export has to end in `ChildConfig`.
- `table` is the name of the child: use the name of its folder. It is the last part of the URL, and the database table is `<parent>_<table>`, here `tasks_notes`.
- Write `fields` as a literal array, so that the [typed client](../05-api/21-typed-client-and-hooks.md#child-entities) can describe them.

> **A `childEntities` block in the parent's config is not this.** It describes child rows inside the body of a create or an update of the parent. It adds no routes and no section to the detail page.

## Create the table

`pnpm db:migrate` runs the migrations of the child's folder. It orders the files of all the entities by number and then by name, so give this one a higher number than the migration that creates the parent's table.

```sql
-- entities/tasks/children/notes/migrations/010_tasks_notes.sql
CREATE TABLE IF NOT EXISTS public."tasks_notes" (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "parentId"   TEXT NOT NULL REFERENCES public."tasks"(id) ON DELETE CASCADE,
  content      TEXT NOT NULL,
  "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_notes_parent_id ON public."tasks_notes"("parentId");

ALTER TABLE public."tasks_notes" ENABLE ROW LEVEL SECURITY;

-- Whoever can see the task can see its notes: the policies of "tasks" apply inside the subquery
DROP POLICY IF EXISTS "Task notes follow their task" ON public."tasks_notes";
CREATE POLICY "Task notes follow their task"
ON public."tasks_notes"
FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public."tasks" t WHERE t.id = "parentId"))
WITH CHECK (EXISTS (SELECT 1 FROM public."tasks" t WHERE t.id = "parentId"));
```

`parentId`, `createdAt` and `updatedAt` are required: the API writes them. `ON DELETE CASCADE` is what deletes the children with the parent.

## Permissions

**A child has no permissions of its own. The parent's apply:**

| On the child | Permission it needs |
|---|---|
| Read | `read` on the parent |
| Create, update and **delete** | `update` on the parent |

So a role that can edit a task can also delete its notes, even if it cannot delete the task. An entry for `notes` or `tasks_notes` in `permissions.config.ts` changes nothing. If the children need rules of their own, make them an entity with a relation field to the other one.

An API key needs the parent's scope: `tasks:read` or `tasks:write`.

## API

| Method | URL | |
|---|---|---|
| `GET` | `/api/v1/tasks/<taskId>/child/notes` | The notes of the task, newest first |
| `POST` | `/api/v1/tasks/<taskId>/child/notes` | Create one |
| `PUT` | `/api/v1/tasks/<taskId>/child/notes/<noteId>` | Update the fields sent |
| `DELETE` | `/api/v1/tasks/<taskId>/child/notes/<noteId>` | Delete one |

There is no route for reading a single child. The body holds the child's fields; `id`, `parentId`, `createdAt` and `updatedAt` are ignored if they are sent. A parent the caller cannot see answers `404`.

`GET /api/v1/tasks/<taskId>?child=all` returns the task with its children.

## Detail page

The dashboard's detail page of the parent shows a section per child, with the buttons to add, edit and delete to a role with `update` on the parent. There is nothing to write.

A page of your own can show it with `EntityDetailWrapper`:

```typescript
'use client'

import { use } from 'react'
import { EntityDetailWrapper } from '@nextsparkjs/core/components/entities/wrappers'

export default function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params) // Client Component: unwrap the Promise with use()
  return <EntityDetailWrapper entityType="tasks" id={id} childEntityNames={['notes']} />
}
```

The section is always a table: `showInParentView`, `hasOwnRoutes` and `display.mode` are part of the type, and this page does not read them.

## Next Steps

1. **[Metadata System](./07-metadata-system.md)** - Dynamic fields system
2. **[Permissions](./09-permissions.md)** - Permissions of an entity
3. **[Typed client](../05-api/21-typed-client-and-hooks.md#child-entities)** - Functions and hooks for the child records
