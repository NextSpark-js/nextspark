# Quick Start: Your First Entity in 15 Minutes

This guide takes you step by step through creating your first fully working entity with the config-driven system.

## Prerequisites

- A project created with `create-nextspark-app` (`starter` template), with its `.env` and the database migrated (`pnpm db:migrate`)
- A running PostgreSQL (local or remote) and `pnpm dev` working
- Basic TypeScript knowledge

Every command and path in this guide is relative to the project root.

## Step 1: Create the Directory Structure

Entities live in `entities/<slug>/` at the project root (the starter ships `entities/tasks/` as an example):

```bash
# Create the directory for your entity (example: products)
mkdir -p entities/products
mkdir -p entities/products/messages
```

Your structure should look like this:

```text
entities/
└── products/
    ├── products.config.ts      # Main configuration
    ├── products.fields.ts      # Field definitions
    ├── products.types.ts       # Entity-specific TypeScript types
    ├── products.service.ts     # Data access service
    └── messages/
        ├── en.json             # English translations
        └── es.json             # Spanish translations
```

## Step 2: Define the Entity Fields

Create `products.fields.ts`:

```typescript
// entities/products/products.fields.ts

import type { EntityField } from '@nextsparkjs/core/lib/entities/types'

export const productFields: EntityField[] = [
  {
    name: 'name',
    type: 'text',
    required: true,
    display: {
      label: 'Product Name',
      description: 'The name of the product',
      placeholder: 'Enter product name...',
      showInList: true,
      showInDetail: true,
      showInForm: true,
      order: 1,
      columnWidth: 12,
    },
    api: {
      searchable: true,
      sortable: true,
      readOnly: false,
    },
  },
  {
    name: 'description',
    type: 'textarea',
    required: false,
    display: {
      label: 'Description',
      description: 'Detailed product description',
      placeholder: 'Describe the product...',
      showInList: false,
      showInDetail: true,
      showInForm: true,
      order: 2,
      columnWidth: 12,
    },
    api: {
      searchable: true,
      sortable: false,
      readOnly: false,
    },
  },
  {
    name: 'price',
    type: 'number',
    required: true,
    defaultValue: 0,
    display: {
      label: 'Price',
      description: 'Product price in USD',
      placeholder: '0.00',
      showInList: true,
      showInDetail: true,
      showInForm: true,
      order: 3,
      columnWidth: 6,
    },
    api: {
      searchable: false,
      sortable: true,
      readOnly: false,
    },
  },
  {
    name: 'status',
    type: 'select',
    required: false,
    defaultValue: 'draft',
    options: [
      { value: 'draft', label: 'Draft' },
      { value: 'published', label: 'Published' },
      { value: 'archived', label: 'Archived' },
    ],
    display: {
      label: 'Status',
      description: 'Publication status',
      placeholder: 'Select status...',
      showInList: true,
      showInDetail: true,
      showInForm: true,
      order: 4,
      columnWidth: 6,
    },
    api: {
      searchable: false,
      sortable: true,
      readOnly: false,
    },
  },
]
```

## Step 3: Create the Main Configuration

Create `products.config.ts`:

```typescript
// entities/products/products.config.ts

import { ShoppingBag } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { productFields } from './products.fields'

export const productEntityConfig: EntityConfig = {
  // ==========================================
  // 1. BASIC IDENTIFICATION
  // ==========================================
  slug: 'products',
  enabled: true,
  names: {
    singular: 'product',
    plural: 'Products'
  },
  icon: ShoppingBag,
  
  // ==========================================
  // 2. ACCESS AND SCOPE CONFIGURATION
  // ==========================================
  access: {
    public: false,      // Authenticated users only
    api: true,          // External API available with API keys
    metadata: true,     // Supports dynamic metadata fields
    shared: false       // Each user sees only their own products
  },
  
  // ==========================================
  // 3. UI/UX FEATURES
  // ==========================================
  ui: {
    dashboard: {
      showInMenu: true,     // Appears in the sidebar menu
      showInTopbar: true    // Appears in the quick-create dropdown
    },
    public: {
      hasArchivePage: false,  // No public list page
      hasSinglePage: false    // No public detail page
    },
    features: {
      searchable: true,       // Included in global search
      sortable: true,         // Sorting allowed
      filterable: true,       // Filtering allowed
      bulkOperations: true,   // Bulk operations
      importExport: false     // No import/export
    }
  },
  
  // ==========================================
  // 4. PERMISSIONS SYSTEM (centralized)
  // ==========================================
  // Permissions are defined in config/permissions.config.ts
  // See: permissions.config.ts → entities.products
  
  // ==========================================
  // 5. INTERNATIONALIZATION
  // ==========================================
  i18n: {
    fallbackLocale: 'en',
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json')
    }
  },
  
  // ==========================================
  // FIELDS
  // ==========================================
  fields: productFields,
}
```

## Step 4: Create the TypeScript Types

Create `products.types.ts`:

```typescript
// entities/products/products.types.ts

/**
 * Product Service Types
 */

export type ProductStatus = 'draft' | 'published' | 'archived'

export interface Product {
  id: string
  name: string
  description?: string
  price: number
  status: ProductStatus
  createdAt?: string
  updatedAt?: string
}

export interface ProductListOptions {
  limit?: number
  offset?: number
  status?: ProductStatus
  orderBy?: 'name' | 'price' | 'createdAt'
  orderDir?: 'asc' | 'desc'
}

export interface ProductListResult {
  products: Product[]
  total: number
}
```

## Step 5: Create the Service (optional)

The API (`/api/v1/products`) and the dashboard screens do not use this file: core generates them from the configuration. The service is for your own code (custom routes, server actions, jobs). If you do not need it, skip it.

Create `products.service.ts`:

```typescript
// entities/products/products.service.ts

import { queryOneWithRLS, queryWithRLS } from '@nextsparkjs/core/lib/db'
import type { Product, ProductListOptions, ProductListResult } from './products.types'

export class ProductsService {
  /**
   * Get product by ID (authenticated)
   */
  static async getById(id: string, userId: string): Promise<Product | null> {
    try {
      if (!id || !userId) {
        throw new Error('Product ID and User ID are required')
      }

      return await queryOneWithRLS<Product>(
        `SELECT id, name, description, price, status, "createdAt", "updatedAt"
         FROM products WHERE id = $1`,
        [id],
        userId
      )
    } catch (error) {
      console.error('ProductsService.getById error:', error)
      throw new Error(error instanceof Error ? error.message : 'Failed to fetch product')
    }
  }

  /**
   * List products with pagination
   */
  static async list(userId: string, options: ProductListOptions = {}): Promise<ProductListResult> {
    try {
      const { limit = 10, offset = 0, status, orderBy = 'createdAt', orderDir = 'desc' } = options

      const conditions: string[] = []
      const params: unknown[] = []
      let paramIndex = 1

      if (status) {
        conditions.push(`status = $${paramIndex++}`)
        params.push(status)
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

      // Count total
      const countResult = await queryWithRLS<{ count: string }>(
        `SELECT COUNT(*)::text as count FROM products ${whereClause}`,
        params,
        userId
      )
      const total = parseInt(countResult[0]?.count || '0', 10)

      // Get products
      params.push(limit, offset)
      const products = await queryWithRLS<Product>(
        `SELECT id, name, description, price, status, "createdAt", "updatedAt"
         FROM products ${whereClause}
         ORDER BY "${orderBy}" ${orderDir === 'asc' ? 'ASC' : 'DESC'}
         LIMIT $${paramIndex++} OFFSET $${paramIndex}`,
        params,
        userId
      )

      return { products, total }
    } catch (error) {
      console.error('ProductsService.list error:', error)
      throw new Error(error instanceof Error ? error.message : 'Failed to list products')
    }
  }
}
```

> 💡 **Tip**: Services use `queryWithRLS` for authenticated queries and `query` for public ones. See [Service Layer](../10-backend/05-service-layer.md) for details.

## Step 6: Create the Translation Files

Create `messages/en.json`:

```json
{
  "entity": {
    "singular": "product",
    "plural": "Products"
  },
  "description": "Manage your products",
  "actions": {
    "create": "Create Product",
    "edit": "Edit Product",
    "delete": "Delete Product",
    "view": "View Product"
  },
  "fields": {
    "name": { "label": "Product Name", "placeholder": "Enter the product name..." },
    "description": { "label": "Description" },
    "price": { "label": "Price" },
    "status": { "label": "Status", "options": { "draft": "Draft", "published": "Published", "archived": "Archived" } }
  },
  "messages": {
    "created": "Product created successfully",
    "updated": "Product updated successfully",
    "deleted": "Product deleted successfully"
  }
}
```

Create `messages/es.json`:

```json
{
  "entity": {
    "singular": "producto",
    "plural": "Productos"
  },
  "description": "Gestiona tus productos",
  "actions": {
    "create": "Crear Producto",
    "edit": "Editar Producto",
    "delete": "Eliminar Producto",
    "view": "Ver Producto"
  },
  "fields": {
    "name": { "label": "Nombre del producto", "placeholder": "Ingresa el nombre del producto..." },
    "description": { "label": "Descripción" },
    "price": { "label": "Precio" },
    "status": { "label": "Estado", "options": { "draft": "Borrador", "published": "Publicado", "archived": "Archivado" } }
  },
  "messages": {
    "created": "Producto creado exitosamente",
    "updated": "Producto actualizado exitosamente",
    "deleted": "Producto eliminado exitosamente"
  }
}
```

## Step 7: Register the Entity

There is nothing to edit: there is no `entities/index.ts` file and no list of entities. The registry is generated from `entities/*/*.config.ts`:

- with `pnpm dev` running, saving `products.config.ts` regenerates `src/app` and the registries (you see it in the log: `Generated src/app ...`);
- without `pnpm dev`, `pnpm build` and `pnpm exec nextspark prepare` do it.

## Step 8: Create the Table in the Database

An entity's migrations live in its folder, `entities/products/migrations/`, and `pnpm db:migrate` runs them in name order. Create `entities/products/migrations/001_products_table.sql`.

Four things have to match the starter's database, or the migration fails or the API answers 500:

- the Better Auth tables are named `users` and `teams` (plural) and their `id` is **`TEXT`**, not `UUID`: the foreign keys (`userId`, `teamId`) are `TEXT`;
- a starter entity belongs to a team: the table needs `"teamId"` (the API filters by it and requires the active team on every request);
- the database has no Supabase `auth` schema: the RLS policies use NextSpark's functions (`public.get_user_team_ids()`, `public.is_superadmin()`), not `auth.uid()`;
- `updatedAt` is kept by the `public.set_updated_at()` trigger.

> **Note on System Fields**: `createdAt` and `updatedAt` are **implicit system fields**. They must exist in the database table but must **NOT** be declared in the `fields` array of your configuration. The system handles them automatically. See [System Fields](./04-field-types.md#system-fields-implicit) for details.

```sql
-- entities/products/migrations/001_products_table.sql

CREATE TABLE IF NOT EXISTS public."products" (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,

  -- Required relations
  "userId"     TEXT NOT NULL REFERENCES public."users"(id) ON DELETE CASCADE,
  "teamId"     TEXT NOT NULL REFERENCES public."teams"(id) ON DELETE CASCADE,

  -- The entity's fields (the same as products.fields.ts)
  name         VARCHAR(255) NOT NULL,
  description  TEXT,
  price        NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'draft',

  -- System fields (always in the database, never in fields)
  "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT products_status_check CHECK (status IN ('draft', 'published', 'archived'))
);

DROP TRIGGER IF EXISTS products_set_updated_at ON public."products";
CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON public."products"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_products_user_id ON public."products"("userId");
CREATE INDEX IF NOT EXISTS idx_products_team_id ON public."products"("teamId");
CREATE INDEX IF NOT EXISTS idx_products_status  ON public."products"(status);

-- Row Level Security: isolation by team.
-- Each user seeing only their own rows (access.shared: false) is done by the application, not by RLS.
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

Since the entity declares `access.metadata: true`, it also needs its metadata table. Create `entities/products/migrations/002_products_metas.sql`:

```sql
-- entities/products/migrations/002_products_metas.sql

CREATE TABLE IF NOT EXISTS public."products_metas" (
  id             TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "entityId"     TEXT NOT NULL REFERENCES public."products"(id) ON DELETE CASCADE,
  "metaKey"      TEXT NOT NULL,
  "metaValue"    JSONB NOT NULL DEFAULT '{}'::jsonb,
  "dataType"     TEXT DEFAULT 'json',
  "isPublic"     BOOLEAN NOT NULL DEFAULT false,
  "isSearchable" BOOLEAN NOT NULL DEFAULT false,
  "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT products_metas_unique_key UNIQUE ("entityId", "metaKey")
);

DROP TRIGGER IF EXISTS products_metas_set_updated_at ON public."products_metas";
CREATE TRIGGER products_metas_set_updated_at
  BEFORE UPDATE ON public."products_metas"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_products_metas_entity_id ON public."products_metas"("entityId");
CREATE INDEX IF NOT EXISTS idx_products_metas_key       ON public."products_metas"("metaKey");

ALTER TABLE public."products_metas" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Products metas team can do all" ON public."products_metas";
CREATE POLICY "Products metas team can do all"
ON public."products_metas"
FOR ALL TO authenticated
USING (
  (SELECT public.is_superadmin())
  OR EXISTS (
    SELECT 1 FROM public."products" p
    WHERE p.id = "entityId"
      AND p."teamId" = ANY ((SELECT public.get_user_team_ids())::text[])
  )
)
WITH CHECK (
  (SELECT public.is_superadmin())
  OR EXISTS (
    SELECT 1 FROM public."products" p
    WHERE p.id = "entityId"
      AND p."teamId" = ANY ((SELECT public.get_user_team_ids())::text[])
  )
);
```

Run the migrations:

```bash
pnpm db:migrate
```

## Step 9: Give the Roles Their Permissions

An entity's permissions live only in `config/permissions.config.ts`. An entity with no entries there **cannot be used**: the API answers `403` to every role (`Permission denied: insufficient permissions for products.list`) even if the menu shows it. Add `products` inside `entities`, with the five actions, including `list` (the list screen needs it as well as `read`):

```typescript
// config/permissions.config.ts
export const PERMISSIONS_CONFIG_OVERRIDES: ThemePermissionsConfig = {
  entities: {
    // ...patterns, tasks...
    products: [
      { action: 'create', roles: ['owner', 'admin', 'member'] },
      { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
      { action: 'list', roles: ['owner', 'admin', 'member', 'viewer'] },
      { action: 'update', roles: ['owner', 'admin', 'member'] },
      { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    ],
  },
}
```

The roles are those of `teams.availableTeamRoles` in `config/app.config.ts`. With `pnpm dev` running, the change applies when you save.

## Step 10: The Screens Already Exist

You do not create pages. Core generates the dashboard routes for every entity:

| Route | Screen |
|-------|--------|
| `/dashboard/products` | list |
| `/dashboard/products/create` | create |
| `/dashboard/products/[id]` | detail |
| `/dashboard/products/[id]/edit` | edit |

Only if you need a screen of your own, create the file in `templates/dashboard/(main)/products/` (it takes priority over the generated one). A file that repeats what core already generates adds nothing and, if it is a client component that exports `generateMetadata`, breaks development (`Route "/dashboard/products": Next.js encountered runtime data in generateMetadata()`).

## Step 11: Check That Everything Works

### 1. The UI

1. Start the development server: `pnpm dev`
2. Open `http://localhost:3000/login` and sign in with a user from the database (after `pnpm db:seed`, the ones in `devKeyring` of `config/dev.config.ts`)
3. "Products" appears in the sidebar menu; open `/dashboard/products`: the table is empty
4. "Create Product" opens the form; create one and go back to the list

### 2. The API

Your entity already has automatic endpoints. Call them with the session and the active team in the `x-team-id` header. To use an API key instead, first declare the scopes `products:read`, `products:write` and `products:delete` in `api.scopes` of `config/app.config.ts`: a key cannot be created with a scope nobody declares.

```bash
# List products
curl -H "x-team-id: <team id>" -H "Cookie: <session cookie>" http://localhost:3000/api/v1/products

# Create a product
POST /api/v1/products

# Get / update / delete
GET | PATCH | DELETE /api/v1/products/{id}
```

Without `x-team-id` the API answers `400 TEAM_CONTEXT_REQUIRED`.

### 3. What to Check

- ✅ **Navigation**: the menu shows "Products"
- ✅ **List**: `/dashboard/products` shows the empty table
- ✅ **Creation**: working form with validation
- ✅ **Editing**: edit existing products
- ✅ **Detail**: see the full product information
- ✅ **Deletion**: delete products with confirmation
- ✅ **Search**: search in the "name" field
- ✅ **Permissions**: a `viewer` sees the list and cannot create; a `member` creates and edits but does not delete
- ✅ **Isolation**: each team sees only its own products

## Final File Structure

```text
entities/products/
├── products.config.ts              # ✅ Main configuration
├── products.fields.ts              # ✅ Field definitions
├── products.types.ts               # ✅ TypeScript types
├── products.service.ts             # ✅ Data service
└── messages/
    ├── en.json                     # ✅ English translations
    └── es.json                     # ✅ Spanish translations

entities/products/migrations/
├── 001_products_table.sql          # ✅ Table, trigger, indexes and RLS
└── 002_products_metas.sql          # ✅ Metadata table

config/permissions.config.ts        # ✅ entities.products
```

## What You Got Automatically

Without writing any extra business logic, you now have:

- ✅ **Full CRUD**: create, read, update and delete products
- ✅ **REST APIs**: 5 automatic endpoints with authentication
- ✅ **Validation**: fields validated on the client and the server
- ✅ **Complete UI**: list, forms and detail with a consistent design
- ✅ **Permissions**: RLS by team in the database + control by role in `config/permissions.config.ts`
- ✅ **Search**: filtering on searchable fields
- ✅ **Sorting**: by the `sortable` fields, in the API (`?sortBy=price&sortOrder=asc`)
- ✅ **Multi-language**: Spanish and English support
- ✅ **Metadata**: extensible system of additional fields
- ✅ **Navigation**: integrated automatically in the dashboard

## Quick Customization

### Add more fields

Edit `products.fields.ts` and add new fields:

```typescript
{
  name: 'category',
  type: 'select',
  required: true,
  options: [
    { value: 'electronics', label: 'Electronics' },
    { value: 'clothing', label: 'Clothing' },
    { value: 'food', label: 'Food' },
  ],
  // ... rest of the configuration
}
```

### Change permissions

Edit `config/permissions.config.ts` (not the entity's file), the `entities.products` entry of Step 9: for example, so that only `owner` and `admin` create and edit, leave those two roles in `create` and `update`. Every role that has to see the screen needs `list` and `read`.

### Add relations

Add a relation field in `products.fields.ts`:

```typescript
{
  name: 'categoryId',
  type: 'relation',
  required: false,
  relation: {
    entity: 'categories',
    titleField: 'name',
    userFiltered: true
  },
  // ... rest of the configuration
}
```

## Troubleshooting

### Error: "Entity not found"

- Check that the file is named `entities/products/products.config.ts` and exports an `EntityConfig` with `slug: 'products'` and `enabled: true`
- With `pnpm dev` the registry regenerates by itself; without it, run `pnpm exec nextspark prepare`

### Error: `relation "users" does not exist`, `relation "user" does not exist` or `foreign key constraint ... cannot be implemented`

- The tables are `users` and `teams`, and their `id` is `TEXT` (Step 8); a `UUID` foreign key or one to `"user"` does not work

### Error: `schema "auth" does not exist`

- `auth.uid()` belongs to Supabase and does not exist here; use `public.get_user_team_ids()` in the policies (Step 8)

### `GET /api/v1/products` answers 500 with `column ... "teamId" does not exist`

- The table has no `"teamId"` (Step 8)

### API returns 403 (`Permission denied: insufficient permissions for products.list`)

- `products` is missing from `config/permissions.config.ts`, or it has no `list` action (Step 9)

### API returns 400 `TEAM_CONTEXT_REQUIRED`

- Send the active team in the `x-team-id` header

### It does not appear in the menu

- Check `ui.dashboard.showInMenu: true` in the config
- Check that `pnpm dev` regenerated the registry (look at the log) or run `pnpm exec nextspark prepare`

## Next Steps

1. **[Configuration Reference](./03-configuration-reference.md)** - Explore every configuration option
2. **[Field Types](./04-field-types.md)** - Discover all the available field types
3. **[Relationships](./05-relationships.md)** - Learn to connect entities
4. **[Examples](./12-examples.md)** - See more complex examples

---

> 💡 **Tip**: Look at the `tasks` entity in `entities/tasks/` for a complete example with more advanced features.
