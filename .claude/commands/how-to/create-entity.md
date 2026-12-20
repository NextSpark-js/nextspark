# /how-to:create-entity

Interactive guide to create entities with full CRUD in NextSpark.

---

## Required Skills

Before executing, these skills provide deeper context:
- `.claude/skills/entity-system/SKILL.md` - Entity configuration and registry
- `.claude/skills/database-migrations/SKILL.md` - PostgreSQL migrations with RLS
- `.claude/skills/entity-api/SKILL.md` - Dynamic API patterns

---

## Syntax

```
/how-to:create-entity
/how-to:create-entity [entity-name]
```

---

## Behavior

Guides the user through creating a complete entity with database migration, automatic CRUD API, and dashboard integration.

---

## Tutorial Structure

```
STEPS OVERVIEW (6 steps)

Step 1: Understanding the Entity System
        └── How entities work in NextSpark

Step 2: Create Entity Configuration
        └── Define entity config with fields

Step 3: Create Database Migration
        └── SQL with RLS policies

Step 4: Generate Sample Data
        └── Create realistic test data

Step 5: Add Translations
        └── i18n for labels and messages

Step 6: Test Your Entity
        └── Verify CRUD operations

Bonus: Customize the Dashboard UI
```

---

## Step 1: Understanding Entities

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📚 HOW TO: CREATE AN ENTITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

STEP 1 OF 6: Understanding the Entity System

In NextSpark, an **entity** is a data type that automatically gets:

✅ Database table with RLS policies
✅ Full CRUD API endpoints
✅ Dashboard UI (list, create, edit, delete)
✅ Form validation with Zod
✅ i18n support
✅ Permissions integration

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📂 Entity Files Structure:

entities/{entity}/
├── {entity}.config.ts  # Entity configuration (REQUIRED)
├── {entity}.fields.ts  # Field definitions
├── messages/
│   ├── en.json         # English translations
│   └── es.json         # Spanish translations
└── migrations/
    └── 001_{entity}_table.sql  # Database migration

config/permissions.config.ts  # Who can do what (entities.{entity})

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📋 What you get automatically:

• GET    /api/v1/{entity}         → List all
• GET    /api/v1/{entity}/{id}    → Get one
• POST   /api/v1/{entity}         → Create
• PATCH  /api/v1/{entity}/{id}    → Update
• DELETE /api/v1/{entity}/{id}    → Delete

(every request names the active team in the x-team-id header)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What entity would you like to create?

Example: "products", "tasks", "invoices"
```

---

## Step 2: Create Entity Configuration

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 2 OF 6: Create Entity Configuration
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

The config.ts file defines your entity's structure:
```

**📋 Entity Config Example:**

```typescript
// entities/products/products.fields.ts
import type { EntityField } from '@nextsparkjs/core/lib/entities/types'

export const productFields: EntityField[] = [
  {
    name: 'name',
    type: 'text',
    required: true,
    display: { label: 'Name', showInList: true, showInDetail: true, showInForm: true, order: 1, columnWidth: 12 },
    api: { searchable: true, sortable: true, readOnly: false },
  },
  {
    name: 'price',
    type: 'number',
    required: true,
    defaultValue: 0,
    display: { label: 'Price', showInList: true, showInDetail: true, showInForm: true, order: 2, columnWidth: 6 },
    api: { searchable: false, sortable: true, readOnly: false },
  },
]
```

```typescript
// entities/products/products.config.ts
import { ShoppingBag } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { productFields } from './products.fields'

export const productEntityConfig: EntityConfig = {
  slug: 'products',
  enabled: true,
  names: { singular: 'product', plural: 'Products' },
  icon: ShoppingBag,
  access: { public: false, api: true, metadata: true, shared: false },
  ui: {
    dashboard: { showInMenu: true, showInTopbar: true },
    public: { hasArchivePage: false, hasSinglePage: false },
    features: { searchable: true, sortable: true, filterable: true, bulkOperations: true, importExport: false },
  },
  i18n: {
    fallbackLocale: 'en',
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json'),
    },
  },
  fields: productFields,
}
```

There is no registry file to edit: `pnpm dev` (or `pnpm build`) finds `entities/*/*.config.ts` and regenerates the registries. The full walkthrough is `packages/core/docs/04-entities/02-quick-start.md`.

**📋 Field Types Available:**

- `text` - Single line text
- `textarea` - Multi-line text
- `number` - Numeric
- `boolean` - True/false toggle
- `select` - Dropdown with options
- `date` - Date picker
- `datetime` - Date and time
- `email` - Email with validation
- `url` - URL with validation
- `relation` - Reference to another entity

(all of them, with their options: `packages/core/docs/04-entities/04-field-types.md`)

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 3 (Migration)
[2] I have a question about config
[3] What field options are available?
[4] Let me create my entity config now
```

---

## Step 3: Create Database Migration

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 3 OF 6: Create Database Migration
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

The migration creates your database table with RLS:
```

**📋 Migration Example:**

```sql
-- entities/products/migrations/001_products_table.sql
CREATE TABLE IF NOT EXISTS public."products" (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,

  -- Required relations: users and teams are plural, and their ids are TEXT
  "userId"     TEXT NOT NULL REFERENCES public."users"(id) ON DELETE CASCADE,
  "teamId"     TEXT NOT NULL REFERENCES public."teams"(id) ON DELETE CASCADE,

  -- Entity fields (camelCase!)
  name         VARCHAR(255) NOT NULL,
  price        NUMERIC(10, 2) NOT NULL DEFAULT 0,

  -- System fields (in the table, never in the entity fields)
  "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS products_set_updated_at ON public."products";
CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON public."products"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_products_user_id ON public."products"("userId");
CREATE INDEX IF NOT EXISTS idx_products_team_id ON public."products"("teamId");

-- Row Level Security: team isolation (access.shared is applied by the app)
ALTER TABLE public."products" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Products team can do all" ON public."products";
CREATE POLICY "Products team can do all"
ON public."products"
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

An entity with `access.metadata: true` also needs a `products_metas` table: copy `entities/tasks/migrations/002_task_metas.sql` to `entities/products/migrations/002_products_metas.sql` and replace `tasks` with `products`.

**⚠️ CRITICAL Rules:**

- ALL column names use camelCase (not snake_case)
- TIMESTAMPTZ for dates (not TIMESTAMP)
- `users` / `teams` (plural) and `TEXT` ids, never `"user"` or `UUID`
- Always include `"teamId"`: the API filters by it
- RLS policies use `public.get_user_team_ids()`; there is no `auth.uid()`

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 4 (Sample Data)
[2] I have a question about migrations
[3] How do I add a metadata table?
[4] Let me create my migration now
```

---

## Step 4: Generate Sample Data

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 4 OF 6: Generate Sample Data
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Add sample data for development and testing:
```

**📋 Sample Data Migration:**

```sql
-- entities/products/migrations/003_products_sample_data.sql
DO $$
DECLARE
  v_team_id TEXT;
  v_user_id TEXT;
BEGIN
  -- the first team and the user that owns it
  SELECT t.id, tm."userId" INTO v_team_id, v_user_id
  FROM public."teams" t
  JOIN public."team_members" tm ON tm."teamId" = t.id
  ORDER BY t."createdAt" LIMIT 1;

  IF v_team_id IS NULL THEN RETURN; END IF;

  INSERT INTO public."products" ("userId", "teamId", name, price) VALUES
    (v_user_id, v_team_id, 'Wireless Headphones', 299.99),
    (v_user_id, v_team_id, 'Mechanical Keyboard', 149.99),
    (v_user_id, v_team_id, 'USB-C Hub', 79.99),
    (v_user_id, v_team_id, 'Webcam HD', 89.99),
    (v_user_id, v_team_id, 'Monitor Stand', 59.99),
    (v_user_id, v_team_id, 'Laptop Sleeve', 29.99),
    (v_user_id, v_team_id, 'Wireless Mouse', 49.99),
    (v_user_id, v_team_id, 'Desk Lamp', 39.99);
END $$;
```

The file name must contain `sample_data`: `pnpm db:migrate` skips such a file (so it never reaches production) and `pnpm db:seed` applies it. A name without it is a schema migration, and every `db:migrate`, production included, would insert these rows.

**📋 Sample Data Guidelines:**

- Use 8-12 varied records
- Include edge cases (inactive items)
- Use realistic values
- Reference existing users/teams
- Make data coherent (related items)

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 5 (Translations)
[2] I have a question about sample data
[3] Let me create my sample data now
```

---

## Step 5: Add Translations

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 5 OF 6: Add Translations
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Add i18n translations for your entity:
```

**📋 English Translations (en.json):**

```json
// entities/products/messages/en.json
{
  "entity": { "singular": "product", "plural": "Products" },
  "description": "Manage your products",
  "actions": { "create": "Create Product", "edit": "Edit Product", "delete": "Delete Product", "view": "View Product" },
  "fields": {
    "name": { "label": "Name", "placeholder": "Enter the product name..." },
    "price": { "label": "Price" }
  },
  "messages": {
    "created": "Product created successfully",
    "updated": "Product updated successfully",
    "deleted": "Product deleted successfully"
  }
}
```

**📋 Spanish Translations (es.json):**

```json
// entities/products/messages/es.json
{
  "entity": { "singular": "producto", "plural": "Productos" },
  "description": "Gestiona tus productos",
  "actions": { "create": "Crear Producto", "edit": "Editar Producto", "delete": "Eliminar Producto", "view": "Ver Producto" },
  "fields": {
    "name": { "label": "Nombre", "placeholder": "Ingresa el nombre del producto..." },
    "price": { "label": "Precio" }
  },
  "messages": {
    "created": "Producto creado exitosamente",
    "updated": "Producto actualizado exitosamente",
    "deleted": "Producto eliminado exitosamente"
  }
}
```

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

What would you like to do?

[1] Continue to Step 6 (Testing)
[2] What translations are required?
[3] Let me create my translations now
```

---

## Step 6: Test Your Entity

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 6 OF 6: Test Your Entity
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

**1️⃣ Run the migrations, then the sample data (development only):**

```bash
pnpm db:migrate
pnpm db:seed
```

**2️⃣ Give the roles their permissions** in `config/permissions.config.ts`, inside `entities`. Without an entry the API answers 403 to every role, and `list` is needed on top of `read`:

```typescript
products: [
  { action: 'create', roles: ['owner', 'admin', 'member'] },
  { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
  { action: 'list', roles: ['owner', 'admin', 'member', 'viewer'] },
  { action: 'update', roles: ['owner', 'admin', 'member'] },
  { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
],
```

**3️⃣ Start the dev server** (it regenerates the registries when the entity changes):

```bash
pnpm dev
```

**4️⃣ Test the API endpoints** (with a session cookie or an API key, and the active team in `x-team-id`):

```bash
# List all products
curl http://localhost:3000/api/v1/products \
  -H "x-team-id: YOUR_TEAM_ID" -H "Cookie: YOUR_SESSION_COOKIE"

# Create a product
curl -X POST http://localhost:3000/api/v1/products \
  -H "x-team-id: YOUR_TEAM_ID" -H "Cookie: YOUR_SESSION_COOKIE" \
  -H "Content-Type: application/json" \
  -d '{"name":"Test Product","price":99.99}'
```

**5️⃣ Test in the Dashboard:**

- Go to /dashboard/products (the pages are generated, there is nothing to create)
- Verify list view shows your sample data
- Test create, edit, and delete operations

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

✅ TUTORIAL STORY!

You've created a complete entity with:
• Database table with RLS
• Automatic CRUD API
• Dashboard integration
• Full i18n support

📚 Related tutorials:
   • /how-to:create-migrations - Advanced migrations
   • /how-to:create-api - Custom API endpoints
   • /how-to:set-user-roles-and-permissions - Entity permissions

🔙 Back to menu: /how-to:start
```

---

## Related Commands

| Command | Action |
|---------|--------|
| `/session:db:entity` | Create entity via session workflow |
| `/session:db:sample` | Generate sample data |
| `/how-to:create-migrations` | Advanced migration patterns |
