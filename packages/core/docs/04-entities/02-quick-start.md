# Quick Start: Tu Primera Entidad en 15 Minutos

Esta guía te llevará paso a paso para crear tu primera entidad completamente funcional con el sistema config-driven.

## Requisitos Previos

- Un proyecto creado con `create-nextspark-app` (plantilla `starter`), con su `.env` y la base de datos migrada (`pnpm db:migrate`)
- PostgreSQL activo (local o remoto) y `pnpm dev` funcionando
- Conocimientos básicos de TypeScript

Todos los comandos y rutas de esta guía son relativos a la raíz del proyecto.

## Paso 1: Crear la Estructura de Directorios

Las entidades viven en `entities/<slug>/` en la raíz del proyecto (el starter trae `entities/tasks/` como ejemplo):

```bash
# Crear directorio para tu entidad (ejemplo: products)
mkdir -p entities/products
mkdir -p entities/products/messages
```

Tu estructura debe verse así:

```text
entities/
└── products/
    ├── products.config.ts      # Configuración principal
    ├── products.fields.ts      # Definición de campos
    ├── products.types.ts       # Tipos TypeScript específicos
    ├── products.service.ts     # Service de acceso a datos
    └── messages/
        ├── en.json             # Traducciones en inglés
        └── es.json             # Traducciones en español
```

## Paso 2: Definir los Campos de la Entidad

Crea `products.fields.ts`:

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

## Paso 3: Crear la Configuración Principal

Crea `products.config.ts`:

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
    public: false,      // Solo usuarios autenticados
    api: true,          // API externa disponible con API keys
    metadata: true,     // Soporta campos metadata dinámicos
    shared: false       // Cada usuario ve solo sus productos
  },
  
  // ==========================================
  // 3. UI/UX FEATURES
  // ==========================================
  ui: {
    dashboard: {
      showInMenu: true,     // Aparece en el menú lateral
      showInTopbar: true    // Aparece en quick-create dropdown
    },
    public: {
      hasArchivePage: false,  // Sin página pública de listado
      hasSinglePage: false    // Sin página pública de detalle
    },
    features: {
      searchable: true,       // Búsqueda global incluida
      sortable: true,         // Permite ordenar
      filterable: true,       // Permite filtrar
      bulkOperations: true,   // Operaciones en lote
      importExport: false     // Sin import/export
    }
  },
  
  // ==========================================
  // 4. PERMISSIONS SYSTEM (centralized)
  // ==========================================
  // Los permisos se definen en config/permissions.config.ts
  // Ver: permissions.config.ts → entities.products
  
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

## Paso 4: Crear los Tipos TypeScript

Crea `products.types.ts`:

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

## Paso 5: Crear el Service (opcional)

La API (`/api/v1/products`) y las pantallas del dashboard no usan este archivo: los genera el core a partir de la configuración. El service es para tu propio código (rutas a medida, server actions, jobs). Si no lo necesitas, sáltalo.

Crea `products.service.ts`:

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

> 💡 **Tip**: Los services usan `queryWithRLS` para queries autenticadas y `query` para queries públicas. Ver [Service Layer](../10-backend/05-service-layer.md) para más detalles.

## Paso 6: Crear Archivos de Traducción

Crea `messages/en.json`:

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

Crea `messages/es.json`:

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

## Paso 7: Registrar la Entidad

No hay nada que editar: no existe un archivo `entities/index.ts` ni una lista de entidades. El registro se genera solo a partir de `entities/*/*.config.ts`:

- con `pnpm dev` funcionando, al guardar `products.config.ts` se regenera `src/app` y los registros (lo ves en el log: `Generated src/app ...`);
- sin `pnpm dev`, lo hacen `pnpm build` y `pnpm exec nextspark prepare`.

## Paso 8: Crear la Tabla en la Base de Datos

Las migraciones de una entidad viven en su carpeta, `entities/products/migrations/`, y `pnpm db:migrate` las ejecuta en orden de nombre. Crea `entities/products/migrations/001_products_table.sql`.

Cuatro cosas tienen que coincidir con la base del starter, o la migración falla o la API responde 500:

- las tablas de Better Auth se llaman `users` y `teams` (en plural) y su `id` es **`TEXT`**, no `UUID`: las claves foráneas (`userId`, `teamId`) son `TEXT`;
- una entidad del starter pertenece a un equipo: la tabla necesita `"teamId"` (la API filtra por él y exige el equipo activo en cada pedido);
- la base no tiene el esquema `auth` de Supabase: las políticas RLS usan las funciones de NextSpark (`public.get_user_team_ids()`, `public.is_superadmin()`), no `auth.uid()`;
- `updatedAt` lo mantiene el trigger `public.set_updated_at()`.

> **Nota sobre System Fields**: Los campos `createdAt` y `updatedAt` son **system fields implícitos**. Deben existir en la tabla de la base de datos pero **NO** deben declararse en el array `fields` de tu configuración. El sistema los maneja automáticamente. Ver [System Fields](./04-field-types.md#system-fields-implicit) para más detalles.

```sql
-- entities/products/migrations/001_products_table.sql

CREATE TABLE IF NOT EXISTS public."products" (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,

  -- Relaciones obligatorias
  "userId"     TEXT NOT NULL REFERENCES public."users"(id) ON DELETE CASCADE,
  "teamId"     TEXT NOT NULL REFERENCES public."teams"(id) ON DELETE CASCADE,

  -- Campos de la entidad (los mismos de products.fields.ts)
  name         VARCHAR(255) NOT NULL,
  description  TEXT,
  price        NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'draft',

  -- System fields (siempre en la base, nunca en fields)
  "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT products_status_check CHECK (status IN ('draft', 'published', 'archived'))
);

DROP TRIGGER IF EXISTS products_set_updated_at ON public."products";
CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON public."products"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Índices para performance
CREATE INDEX IF NOT EXISTS idx_products_user_id ON public."products"("userId");
CREATE INDEX IF NOT EXISTS idx_products_team_id ON public."products"("teamId");
CREATE INDEX IF NOT EXISTS idx_products_status  ON public."products"(status);

-- Row Level Security: aislamiento por equipo.
-- Que cada usuario vea solo lo suyo (access.shared: false) lo resuelve la aplicación, no la RLS.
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

Como la entidad declara `access.metadata: true`, también necesita su tabla de metadata. Crea `entities/products/migrations/002_products_metas.sql`:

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

Ejecuta las migraciones:

```bash
pnpm db:migrate
```

## Paso 9: Dar Permisos a los Roles

Los permisos de una entidad viven solo en `config/permissions.config.ts`. Una entidad sin entradas ahí **no se puede usar**: la API responde `403` a todos los roles (`Permission denied: insufficient permissions for products.list`) aunque el menú la muestre. Agrega `products` dentro de `entities`, con las cinco acciones, entre ellas `list` (la pantalla de listado la necesita además de `read`):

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

Los roles son los de `teams.availableTeamRoles` de `config/app.config.ts`. Con `pnpm dev` funcionando, el cambio se aplica al guardar.

## Paso 10: Las Pantallas Ya Existen

No hay que crear páginas. El core genera para cada entidad las rutas del dashboard:

| Ruta | Pantalla |
|------|----------|
| `/dashboard/products` | listado |
| `/dashboard/products/create` | alta |
| `/dashboard/products/[id]` | detalle |
| `/dashboard/products/[id]/edit` | edición |

Solo si necesitas una pantalla propia, crea el archivo en `templates/dashboard/(main)/products/` (tiene prioridad sobre la generada). Un archivo que repite lo que el core ya genera no aporta nada y, si es un componente de cliente que exporta `generateMetadata`, rompe el desarrollo (`Route "/dashboard/products": Next.js encountered runtime data in generateMetadata()`).

## Paso 11: Verificar que Todo Funciona

### 1. La UI

1. Inicia el servidor de desarrollo: `pnpm dev`
2. Abre `http://localhost:3000/login` e inicia sesión con un usuario de la base (con `pnpm db:seed`, los de `devKeyring` de `config/dev.config.ts`)
3. En el menú lateral aparece "Products"; abre `/dashboard/products`: la tabla está vacía
4. "Create Product" abre el formulario; crea uno y vuelve a la lista

### 2. La API

Tu entidad ya tiene endpoints automáticos. Con la sesión (o una API key con los scopes `products:*`) y el equipo activo en el header `x-team-id`:

```bash
# Listar productos
curl -H "x-team-id: <id del equipo>" -H "Cookie: <cookie de sesión>" http://localhost:3000/api/v1/products

# Crear producto
POST /api/v1/products

# Obtener / actualizar / eliminar
GET | PATCH | DELETE /api/v1/products/{id}
```

Sin `x-team-id` la API responde `400 TEAM_CONTEXT_REQUIRED`.

### 3. Qué comprobar

- ✅ **Navegación**: el menú muestra "Products"
- ✅ **Listado**: `/dashboard/products` muestra la tabla vacía
- ✅ **Creación**: formulario funcional con validación
- ✅ **Edición**: editar productos existentes
- ✅ **Detalle**: ver información completa del producto
- ✅ **Eliminación**: borrar productos con confirmación
- ✅ **Búsqueda**: buscar en el campo "name"
- ✅ **Permisos**: un `viewer` ve la lista y no puede crear; un `member` crea y edita pero no elimina
- ✅ **Aislamiento**: cada equipo ve solo sus productos

## Estructura de Archivos Final

```text
entities/products/
├── products.config.ts              # ✅ Configuración principal
├── products.fields.ts              # ✅ Definición de campos
├── products.types.ts               # ✅ Tipos TypeScript
├── products.service.ts             # ✅ Service de datos
└── messages/
    ├── en.json                     # ✅ Traducciones inglés
    └── es.json                     # ✅ Traducciones español

entities/products/migrations/
├── 001_products_table.sql          # ✅ Tabla, trigger, índices y RLS
└── 002_products_metas.sql          # ✅ Tabla de metadata

config/permissions.config.ts        # ✅ entities.products
```

## Lo que Obtuviste Automáticamente

Sin escribir lógica de negocio adicional, ahora tienes:

- ✅ **CRUD Completo**: Crear, leer, actualizar, eliminar productos
- ✅ **APIs REST**: 5 endpoints automáticos con autenticación
- ✅ **Validación**: Campos validados client y server side
- ✅ **UI Completa**: Lista, formularios, detalle con diseño consistente
- ✅ **Permisos**: RLS por equipo en la base de datos + control por rol en `config/permissions.config.ts`
- ✅ **Búsqueda**: Filtrado en campos searchable
- ✅ **Ordenamiento**: Por los campos `sortable`, en la API (`?sortBy=price&sortOrder=asc`)
- ✅ **Multiidioma**: Soporte español e inglés
- ✅ **Metadata**: Sistema extensible de campos adicionales
- ✅ **Navegación**: Integrada automáticamente en el dashboard

## Personalización Rápida

### Agregar más campos

Edita `products.fields.ts` y agrega nuevos campos:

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
  // ... resto de la configuración
}
```

### Cambiar permisos

Edita `config/permissions.config.ts` (no el archivo de la entidad), la entrada `entities.products` del Paso 9: por ejemplo, para que solo `owner` y `admin` creen y editen, deja esos dos roles en `create` y `update`. `list` y `read` los necesita todo rol que deba ver la pantalla.

### Agregar relaciones

Agrega un campo de relación en `products.fields.ts`:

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
  // ... resto de la configuración
}
```

## Troubleshooting

### Error: "Entity not found"

- Verifica que el archivo se llama `entities/products/products.config.ts` y exporta un `EntityConfig` con `slug: 'products'` y `enabled: true`
- Con `pnpm dev` el registro se regenera solo; sin él, ejecuta `pnpm exec nextspark prepare`

### Error: `relation "users" does not exist`, `relation "user" does not exist` o `foreign key constraint ... cannot be implemented`

- Las tablas son `users` y `teams`, y sus `id` son `TEXT` (Paso 8); una clave foránea `UUID` o hacia `"user"` no funciona

### Error: `schema "auth" does not exist`

- `auth.uid()` es de Supabase y no existe aquí; usa `public.get_user_team_ids()` en las políticas (Paso 8)

### `GET /api/v1/products` responde 500 con `column ... "teamId" does not exist`

- La tabla no tiene `"teamId"` (Paso 8)

### API retorna 403 (`Permission denied: insufficient permissions for products.list`)

- Falta `products` en `config/permissions.config.ts`, o no tiene la acción `list` (Paso 9)

### API retorna 400 `TEAM_CONTEXT_REQUIRED`

- Envía el equipo activo en el header `x-team-id`

### No aparece en el menú

- Verifica `ui.dashboard.showInMenu: true` en la config
- Verifica que `pnpm dev` regeneró el registro (mira el log) o ejecuta `pnpm exec nextspark prepare`

## Próximos Pasos

1. **[Configuration Reference](./03-configuration-reference.md)** - Explora todas las opciones de configuración
2. **[Field Types](./04-field-types.md)** - Descubre todos los tipos de campo disponibles
3. **[Relationships](./05-relationships.md)** - Aprende a conectar entidades
4. **[Examples](./12-examples.md)** - Ve ejemplos más complejos

---

> 💡 **Tip**: Revisa la entidad `tasks` en `entities/tasks/` para ver un ejemplo completo con más características avanzadas.
