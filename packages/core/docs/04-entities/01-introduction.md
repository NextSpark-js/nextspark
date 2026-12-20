# Introduction to the Entity System

## What Is the Entity System?

The entity system is a **config-driven** architecture, inspired by WordPress, that lets you create, manage and maintain complete data models through configuration files. Instead of writing boilerplate code for every new feature, you define the structure and behavior of your entities in TypeScript files, and the system generates all the necessary infrastructure automatically.

## Philosophy: Configuration over Code

### The Traditional Problem

In traditional web development, creating a new data entity requires repetitive work across several layers:

```typescript
// ❌ Traditional approach: ~10 hours of development

// 1. Define the TypeScript model (30 min)
interface Product {
  id: string
  name: string
  price: number
  // ... more fields
}

// 2. Create API endpoints (2-3 hours)
// api/products/route.ts
// api/products/[id]/route.ts

// 3. Implement UI components (3-4 hours)
// ProductList.tsx, ProductForm.tsx, ProductDetail.tsx

// 4. Add validation (1 hour)
// Hand-written Zod schemas

// 5. Configure permissions (1 hour)
// Authorization logic in every endpoint

// 6. Integrate into the navigation (30 min)
// Update menus, routes, etc.

// TOTAL: ~10 hours per entity
```

### The Solution: Config-Driven Entities

With the entity system, all of this comes down to one configuration file:

```typescript
// ✅ Config-driven approach: ~15 minutes

import { CheckSquare } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'

export const productEntityConfig: EntityConfig = {
  // Basic identification
  slug: 'products',
  enabled: true,
  names: {
    singular: 'product',
    plural: 'Products'
  },
  icon: CheckSquare,
  
  // Access control
  access: {
    public: false,
    api: true,
    metadata: true,
    shared: false
  },
  
  // UI configuration
  ui: {
    dashboard: {
      showInMenu: true,
      showInTopbar: true
    },
    public: {
      hasArchivePage: false,
      hasSinglePage: false
    },
    features: {
      searchable: true,
      sortable: true,
      filterable: true,
      bulkOperations: true,
      importExport: false
    }
  },
  
  // Permissions - defined centrally in permissions.config.ts
  // See: config/permissions.config.ts → entities.products
  
  // Internationalization
  i18n: {
    fallbackLocale: 'en',
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json')
    }
  },
  
  // The entity's fields
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      display: {
        label: 'Product Name',
        placeholder: 'Enter product name...',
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
    },
    {
      name: 'price',
      type: 'number',
      required: true,
      display: {
        label: 'Price',
        placeholder: '0.00',
        showInList: true,
        showInDetail: true,
        showInForm: true,
        order: 2,
        columnWidth: 6
      },
      api: {
        searchable: false,
        sortable: true,
        readOnly: false
      }
    }
    // ... more fields
  ]
}
```

**The system automatically generates:**

- ✅ Complete REST API endpoints (`/api/v1/products`)
- ✅ Reusable UI components (list, form, detail)
- ✅ Data validation with Zod
- ✅ Integrated permissions system
- ✅ Dynamic navigation in the dashboard
- ✅ Metadata support for dynamic fields
- ✅ Complete internationalization
- ✅ SQL queries with RLS
- ✅ **Implicit system fields** (`createdAt`, `updatedAt`) - always available without declaring them

The database table and its migration are yours to write (see the [Quick Start](./02-quick-start.md)); the rest comes from the configuration.

## Architecture: 5 Logical Sections

The system is designed around **5 logical sections** that fully define an entity:

### 1. Basic Identification

Defines the entity's name, slug (URL) and icon.

```typescript
{
  slug: 'tasks',           // Single source of truth - everything else derives from it
  enabled: true,           // Active/inactive entity
  names: {
    singular: 'task',      // Singular name
    plural: 'Tasks'        // Plural name
  },
  icon: CheckSquare        // Lucide React icon
}
```

**Automatic derivations from the slug:**
- `tableName`: `tasks` (database table name)
- `metaTableName`: `tasks_metas` (metadata table)
- `apiPath`: `/api/v1/tasks` (API endpoint)
- `i18nNamespace`: `tasks` (translation namespace)

### 2. Access and Scope Control

Defines who can access the entity and how it behaves.

```typescript
{
  access: {
    public: false,         // Accessible without authentication?
    api: true,             // External API with API keys?
    metadata: true,        // Supports dynamic metadata fields?
    shared: false          // Shared between users? (no userId filter)
  }
}
```

**RLS (Row-Level Security) cases:**
- `shared: false` → only the owner user sees their records
- `shared: true` → every authenticated user sees every record
- `public: true` → anonymous users can read (with appropriate RLS)

### 3. UI/UX Features

Controls how the entity is shown and behaves in the interface.

```typescript
{
  ui: {
    dashboard: {
      showInMenu: true,      // Appears in the dashboard navigation
      showInTopbar: true,    // Appears in the quick-create dropdown
      filters: [             // URL-synced filters (optional)
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect' }
      ]
    },
    public: {
      hasArchivePage: false, // Has a public list page
      hasSinglePage: false   // Has a public detail page
    },
    features: {
      searchable: true,      // Included in global search
      sortable: true,        // Sorting allowed in lists
      filterable: true,      // Filtering allowed (required for ui.dashboard.filters)
      bulkOperations: true,  // Bulk operations
      importExport: false    // CSV import/export
    }
  }
}
```

**URL-synced filters:** the filter options are derived from `field.options`. The URLs are shareable (e.g. `/dashboard/tasks?status=todo,in-progress&priority=high`).

### 4. Permissions System

Entity permissions are defined **centrally** in `permissions.config.ts`:

```typescript
// config/permissions.config.ts
export const PERMISSIONS_CONFIG_OVERRIDES: ThemePermissionsConfig = {
  entities: {
    products: [
      { action: 'read', roles: ['owner', 'admin', 'member'] },
      { action: 'create', roles: ['owner', 'admin'] },
      { action: 'update', roles: ['owner', 'admin'] },
      { action: 'delete', roles: ['owner'], dangerous: true }
    ]
  }
}
```

**Available roles:**
- `owner` - team owner with full control (level 100)
- `admin` - administrator with broad permissions (level 50)
- `member` - member with standard permissions (level 10)
- `viewer` - read only (level 1)
- Custom roles defined in `permissions.config.ts → roles`

### 5. Internationalization

Built-in multi-language support.

```typescript
{
  i18n: {
    fallbackLocale: 'en',  // Default language
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json')
    }
  }
}
```

## Main Features

### Config-Driven Development

- **A single source of truth**: the configuration file defines EVERYTHING
- **Zero boilerplate**: you do not need to write repetitive code
- **Instant changes**: change the config and everything updates automatically
- **Type-safe**: TypeScript guarantees consistency across the app

### Automatic Generation

The system automatically generates:

1. **Complete REST APIs** with dual authentication (session + API key)
2. **Universal UI components** (EntityListWrapper, EntityFormWrapper, EntityDetailWrapper)
3. **Data validation** with Zod schemas
4. **SQL queries** with RLS support
5. **A permissions system** integrated into every operation
6. **Dynamic navigation** in the dashboard
7. **Metadata support** for extensible fields

### Secure by Default

- **Row-Level Security (RLS)**: data isolation in PostgreSQL
- **Automatic validation**: every input is validated
- **Granular permissions**: control by role on every operation
- **Scoped API keys**: external APIs with configurable permissions

### Server-Side Lists

- **One page at a time**: the dashboard list asks the server for a single page (`ui.dashboard.pageSize`), with search, filters and sorting applied on the server
- **Registries generated ahead of time**: the entity registry is generated from the configuration files (`pnpm dev` regenerates it on save; `pnpm build` and `nextspark prepare` do it too)

## Ideal Use Cases

### ✅ Perfect For

- **Standard CRUD entities**: products, customers, orders, tasks
- **Admin panels**: user management, settings
- **Content management**: posts, pages, media
- **Business workflows**: tickets, projects, leads
- **Multi-tenant apps**: data isolated by user/team

### ⚠️ Consider Alternatives For

- **Very complex business logic**: a custom implementation is better
- **Real-time features**: chat, live notifications
- **Complex visualizations**: dashboards, advanced analytics
- **Heavy file processing**: conversions, transformations

## Comparison

| Aspect | Traditional Development | Entity System |
|---------|------------------------|----------------------|
| Files to create | Several (schema, routes, service, forms, tests) | 1 config file |
| Maintenance | Multiple files | A single file |
| Consistency | Manual (error-prone) | Automatic, derived from the config |

## A Real Example: the Tasks Entity

A project created from the starter template includes a complete reference implementation in:

- **Configuration**: `entities/tasks/tasks.config.ts`
- **Fields**: `entities/tasks/tasks.fields.ts`
- **Types**: `entities/tasks/tasks.types.ts`
- **Service**: `entities/tasks/tasks.service.ts`
- **Translations**: `entities/tasks/messages/`
- **Migrations**: `entities/tasks/migrations/`
- **Dashboard UI**: none to write, core generates the `/dashboard/tasks` screens

This tasks entity demonstrates:
- A complete configuration of the 5 sections
- 8 fields of different types (text, textarea, select, tags, date, number, boolean)
- Metadata for extensible fields
- Permissions by role (`config/permissions.config.ts`)
- A fully working UI

## Next Steps

1. **[Quick Start](./02-quick-start.md)** - Create your first entity in 15 minutes
2. **[Configuration Reference](./03-configuration-reference.md)** - Complete EntityConfig reference
3. **[Field Types](./04-field-types.md)** - All the available field types
4. **[Examples](./12-examples.md)** - Complete, ready-to-use examples

## System Fields (Implicit Fields)

The system includes **implicit fields** that you do NOT need to declare in your `fields` configuration. These fields are handled automatically:

| Field | Type | Description |
|-------|------|-------------|
| `id` | TEXT (a generated UUID string) | Unique identifier (auto-generated) |
| `createdAt` | TIMESTAMPTZ | When the record was created |
| `updatedAt` | TIMESTAMPTZ | When the record was last modified |
| `userId` | TEXT | User that owns the record |
| `teamId` | TEXT | Team, for data isolation |

These fields:
- **Always exist** in the database (defined in migrations)
- **Are always included** in API responses
- **Are always available** for sorting in frontend components
- **Never appear** in forms (managed by the database)

> 📁 See the implementation in `packages/core/src/lib/entities/system-fields.ts`

## File Structure per Entity

Every entity of a project follows a standard structure built around **4 main files**:

```text
entities/[entity]/
├── [entity].config.ts      # Main configuration (slug, access, ui, i18n)
├── [entity].fields.ts      # Field definitions (name, type, display, api)
├── [entity].types.ts       # Entity-specific TypeScript types
├── [entity].service.ts     # Service with data access methods
├── messages/               # Translations (i18n)
│   ├── en.json
│   └── es.json
├── migrations/             # SQL migrations (the entity's tables)
└── components/             # Entity-specific UI components (optional)
```

### Required Files

| File | Purpose | Required |
|---------|-----------|-----------|
| `[entity].config.ts` | Defines identification, access, UI, i18n | ✅ Yes |
| `[entity].fields.ts` | Defines the fields and their behavior (the config imports it; the array could also live in the config itself) | ✅ By convention |
| `migrations/` | SQL migrations of the entity's table (and its `_metas` table) | ✅ Yes, the system does not create tables |

### Recommended and Optional Files

| File | Purpose | When to Use |
|---------|-----------|-------------|
| `[entity].types.ts` | TypeScript types for your own code | When you write a service or custom routes |
| `[entity].service.ts` | Data access methods (queries) | Only for your own code; the generated API and screens do not use it |
| `messages/` | The entity's translations | To show the entity in the user's language (without them the config's texts are shown) |
| `components/` | Entity-specific UI components | If you need custom UI (headers, cards, etc.) |

The entity's permissions are not in this folder: they go in `config/permissions.config.ts`.

## Entity Services

**Entity Services** are static classes that encapsulate data access logic, keeping SQL queries out of templates and components.

### Why Use Services?

- **Separation of concerns**: templates only render, services handle data
- **Reuse**: the same queries from Server Components, API routes, etc.
- **Type safety**: specific types for each context (public vs authenticated)
- **Testability**: easy to mock in tests

### Service Pattern

```typescript
// entities/posts/posts.service.ts

import { query, queryOne, queryOneWithRLS } from '@nextsparkjs/core/lib/db'
import type { PostPublic, PostMetadata } from './posts.types'

export class PostsService {
  // === PUBLIC (no RLS) ===

  /**
   * Get published post by slug
   */
  static async getPublishedBySlug(slug: string): Promise<PostPublic | null> {
    // Query without RLS for public access
    return queryOne<PostPublic>('SELECT ... WHERE slug = $1', [slug])
  }

  // === AUTHENTICATED (with RLS) ===

  /**
   * Get post by ID (requires authentication)
   */
  static async getById(id: string, userId: string): Promise<PostPublic | null> {
    // Query with RLS for the dashboard
    return queryOneWithRLS<PostPublic>('SELECT ... WHERE id = $1', [id], userId)
  }
}
```

### Use in Templates

```typescript
// templates/(public)/blog/[slug]/page.tsx

import { PostsService } from '@/entities/posts/posts.service'

export default async function BlogPost({ params }: PageProps) {
  const post = await PostsService.getPublishedBySlug((await params).slug)
  if (!post) notFound()

  return <PostRenderer post={post} />
}
```

> 📖 **See more**: [Service Layer](../10-backend/05-service-layer.md) for advanced patterns and best practices.

## Additional Resources

Paths are relative to the `@nextsparkjs/core` package source (`packages/core/src` in the monorepo):

- **TypeScript types**: `lib/entities/types.ts` - Complete definitions
- **System fields**: `lib/entities/system-fields.ts` - The system's implicit fields
- **Registry system**: `lib/entities/registry.ts` - The central registry
- **UI wrappers**: `components/entities/wrappers/` - Reusable components
- **API**: `lib/api/entity/generic-handler.ts` - Entity endpoints
- **Service pattern**: `lib/services/user.service.ts` - An example service in core

---

> 💡 **Tip**: the entity system is designed to be incremental. You can start with a basic configuration and add advanced features gradually as you need them.
