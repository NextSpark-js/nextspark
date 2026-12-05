# Referencia de Configuración: EntityConfig

Esta es la referencia completa de todas las propiedades disponibles en `EntityConfig`. El archivo de configuración es el corazón del sistema de entidades y define completamente su comportamiento.

## Estructura General

```typescript
interface EntityConfig {
  // 1. BASIC IDENTIFICATION
  slug: string
  enabled: boolean
  names: { singular: string; plural: string }
  icon: LucideIcon

  // 2. ACCESS AND SCOPE CONFIGURATION
  access: { public: boolean; api: boolean; metadata: boolean; shared?: boolean; basePath?: string; fieldVisibility?: { roles: string[]; hideFields: string[] }[] }

  // 3. UI/UX FEATURES
  ui: {
    dashboard: { showInMenu: boolean; showInTopbar: boolean; filters?: EntityFilterConfig[] }
    public: { hasArchivePage: boolean; hasSinglePage: boolean }
    features: { searchable: boolean; sortable: boolean; filterable: boolean; bulkOperations: boolean; importExport: boolean }
  }

  // 4. PERMISSIONS SYSTEM (centralized in permissions.config.ts)
  // Note: Permissions are NO LONGER defined in entity config files.
  // See: permissions.config.ts → entities.{entitySlug}

  // 5. INTERNATIONALIZATION
  i18n: { fallbackLocale: SupportedLocale; loaders: Record<SupportedLocale, TranslationLoader> }

  // FIELDS
  fields: EntityField[]

  // OPTIONAL
  childEntities?: ChildEntityConfig
  idStrategy?: { type: 'uuid' | 'serial'; autoGenerate?: boolean }
  isCore?: boolean
  source?: 'core' | 'theme' | 'plugin'
}

// Filter configuration type
interface EntityFilterConfig {
  field: string                              // Field name (must have options)
  type: 'multiSelect' | 'singleSelect'       // Filter UI type
  label?: string                             // Label override
  urlParam?: string                          // URL param override
}
```

---

## 1. Identificación Básica

### `slug` (required)

El slug es la **única fuente de verdad** y define todos los nombres derivados automáticamente.

**Tipo:** `string`

**Uso:**
- URLs: `/dashboard/{slug}`
- API endpoints: `/api/v1/{slug}`
- Tabla de BD: `{slug}`
- Tabla de metadata: `{slug}_metas`
- Namespace i18n: `{slug}`

**Convenciones:**
- Usar minúsculas
- Plural (ej: `tasks`, `products`, `users`)
- Separar con guiones si es necesario (ej: `blog-posts`); el guion bajo también es válido (`campaign_members`): el slug empieza con una letra minúscula y usa `a-z`, `0-9`, `-` y `_`
- El slug debe ser igual al nombre del directorio de la entidad; `a_b` y `a-b` exportan los mismos nombres de contrato, así que no pueden convivir
- Si el slug cambia (por ejemplo `campaign_members` a `campaign-members` con `nextspark migrate --rename-entity-slugs`), la tabla se conserva con `tableName`, y cambian el namespace i18n, las permission keys, los scopes de API keys y la URL `/api/v1/{slug}`

```typescript
{
  slug: 'tasks'
  // Deriva automáticamente:
  // - tableName: 'tasks'
  // - metaTableName: 'tasks_metas'
  // - apiPath: '/api/v1/tasks'
  // - i18nNamespace: 'tasks'
}
```

### `enabled` (required)

Controla si la entidad está activa o no en el sistema.

**Tipo:** `boolean`

**Efecto:**
- `true`: Entidad funcional, aparece en navegación, APIs disponibles
- `false`: Entidad deshabilitada, no aparece, APIs retornan 404

```typescript
{
  enabled: true  // Entidad activa
}
```

### `names` (required)

Nombres legibles para mostrar en la UI.

**Tipo:** `{ singular: string; plural: string }`

**Uso:**
- `singular`: Títulos de formularios, detalles ("Edit Task", "New Product")
- `plural`: Listas, navegación ("Tasks", "All Products")

```typescript
{
  names: {
    singular: 'task',      // "Create task", "Edit task"
    plural: 'Tasks'        // "All Tasks", "Tasks List"
  }
}
```

### `icon` (required)

Icono de Lucide React para la UI.

**Tipo:** `LucideIcon`

**Uso:**
- Menú de navegación
- Breadcrumbs
- Headers de página
- Quick-create dropdown

```typescript
import { CheckSquare, ShoppingBag, Users, Package } from 'lucide-react'

{
  icon: CheckSquare  // Icono de check para tasks
}
```

**Iconos recomendados por tipo:**
- Tasks/Todos: `CheckSquare`, `ListTodo`
- Products: `ShoppingBag`, `Package`
- Users/Clients: `Users`, `UserCircle`
- Projects: `Folder`, `Briefcase`
- Documents: `FileText`, `File`

---

## 2. Control de Acceso y Alcance

### `access` (required)

Define el alcance y disponibilidad de la entidad.

**Tipo:** `{ public: boolean; api: boolean; metadata: boolean; shared?: boolean }`

### `access.public`

¿Es accesible sin autenticación?

**Tipo:** `boolean`

**Comportamiento:**
- `true`: Usuarios anónimos pueden leer (requiere RLS apropiado)
- `false`: Solo usuarios autenticados
- En una entidad con `builder.enabled` y `access.basePath`, solo `true` genera las rutas públicas de ítem y de archivo; con `false` o sin valor, `nextspark prepare` no las escribe y lo informa (`NS_HOST_ENTITY_NOT_PUBLIC`)

```typescript
{
  access: {
    public: false  // Solo usuarios autenticados
  }
}
```

**Nota:** con `public: true`, las lecturas públicas/no autenticadas entran con
`userId = null` → **conexión de servicio (RLS-bypass)** y se filtran en SQL en el handler
(p.ej. `status = 'published'`). **No** dependen del rol `anon`: las policies `TO anon`
solo aplican si expones la Data API / PostgREST de Supabase directamente (ver
[RLS → Enforcement Layer](../10-backend/03-rls-policies.md#enforcement-layer-beta167)).

### `access.api`

¿Tiene API externa con API keys?

**Tipo:** `boolean | { read?: boolean; create?: boolean; update?: boolean; delete?: boolean }`

**Comportamiento:**
- `true`: Endpoints disponibles con autenticación vía API key o sesión
- `false`: Cierra solo el acceso externo. Las requests con API key a `/api/v1/<slug>` (todos los métodos y las rutas de child entities) responden `404 Entity not found`, igual que un slug que no existe. El servidor MCP no expone tools para esa entidad. Las requests con sesión (el dashboard) siguen funcionando
- `enabled: false` apaga la entidad para ambos tipos de autenticación: las operaciones de la entidad y de sus child routes responden `405`
- Para una API key, un campo `relation` / `relation-multi` hacia una entidad cerrada (`access.api: false`, `enabled: false` o un objeto `access.api` sin `read`) siempre responde `400 INVALID_REFERENCE`, exista o no el id, y no consulta esa tabla: la respuesta no dice si el id existe. Con sesión se valida contra lo que el usuario ve, como siempre
- `GET /api/v1/patterns/<id>/usages` con API key muestra los usos de una entidad cerrada solo con `entityType` y `entityId` (sin título, nombre, email, slug ni estado); con sesión devuelve todos los campos

```typescript
{
  access: {
    api: true  // API externa disponible
  }
}
```

#### Acceso por operación

Un objeto sirve solo las operaciones de la API genérica que habilita, igual para sesión y para API key. **Una clave que falta vale `false`** (fail-closed: quien usa el objeto está acotando) y una clave desconocida es un error de configuración que falla `nextspark prepare` y el registro de la entidad.

| Método | Operación |
|---|---|
| `GET` (lista, detalle, búsqueda, filtros, `distinct`, `ids`, metadata, `?children=`) | `read` |
| `POST` | `create` |
| `PATCH` | `update` |
| `DELETE` | `delete` |
| child routes: `GET` | `read` |
| child routes: `POST` / `PUT` / `DELETE` | `update` (cambiar un hijo es actualizar el padre) |

Una operación deshabilitada responde `405` con un header `Allow` que lista los métodos habilitados de esa ruta, antes de autenticar, de leer el body y de tocar la base. El OpenAPI, el API explorer de devtools y las tools del servidor MCP listan solo las operaciones habilitadas. `true` y `false` significan lo mismo que siempre.

**Alcance:** el objeto cierra también las operaciones del dashboard y de las server actions genéricas: las escrituras (`createEntity`, `updateEntity`, `deleteEntity`, `deleteEntities`) y, sin `read`, las lecturas (`getEntity`, `listEntities`, `entityExists`, `countEntities`). Todas responden `Operation not supported for this entity`. Los botones de esas acciones se ocultan con permisos de rol o se apuntan a la ruta propia.

**Cuándo cerrar las escrituras genéricas:** cuando toda escritura tiene que pasar por reglas que el CRUD genérico no conoce, como una máquina de estados, campos inmutables a partir de cierto estado o efectos que deben correr en el mismo request. Se dejan las lecturas genéricas (listas, detalle, selectores de relaciones) y las escrituras van por una ruta propia:

```typescript
// entities/orders/orders.config.ts
{
  slug: 'orders',
  access: {
    api: { read: true }  // GET genérico; POST, PATCH y DELETE responden 405
  }
}

// app/api/orders/[id]/ship/route.ts: la ruta propia aplica el estado y los efectos
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // authenticate, validar la transición "paid" -> "shipped", escribir y disparar los efectos
}
```

### `access.metadata`

¿Soporta sistema de metadata?

**Tipo:** `boolean`

**Comportamiento:**
- `true`: Crea tabla `{slug}_metas` automáticamente
- `false`: Sin soporte de metadata

```typescript
{
  access: {
    metadata: true  // Tabla tasks_metas disponible
  }
}
```

**Beneficios:**
- Campos dinámicos sin migración
- Datos extensibles por usuario
- Schema flexible

### `access.shared`

¿Compartida entre usuarios?

**Tipo:** `boolean | undefined`

**Comportamiento:**
- `false` o `undefined`: Cada usuario ve solo sus registros (filtro `userId`)
- `true`: Todos los usuarios ven todos los registros (sin filtro `userId`)

```typescript
{
  access: {
    shared: false  // CASE 1: Solo mis tareas (default)
  }
}

{
  access: {
    shared: true   // CASE 2: Todas las tareas del workspace
  }
}
```

**Casos de uso:**
- `shared: false` → Tareas personales, productos del usuario
- `shared: true` → Categorías globales, configuraciones del sistema

### `access.fieldVisibility`

Campos que un rol del equipo no recibe de la API de la entidad.

**Tipo:** `Array<{ roles: string[]; hideFields: string[] }> | undefined`

**Comportamiento:**
- Los campos de `hideFields` no aparecen en las respuestas de listar, leer, crear y actualizar, ni por REST, ni por MCP ni por server actions (`GenericEntityService`)
- Tampoco se pueden enviar: un `POST` o `PATCH` con un campo oculto para el rol responde `403 FIELD_MODIFICATION_DENIED` y no escribe nada (las server actions lanzan el mismo mensaje)
- Tampoco sirven para filtrar, ordenar, buscar ni pedir valores distintos (`distinct`): para ese rol se tratan como campos que no existen (`INVALID_FILTER`, `INVALID_SORT_FIELD`, `INVALID_SEARCH_FIELD`, `INVALID_FIELD`)
- Solo aplica a pedidos autenticados con un rol en el equipo: un pedido público se rige por `access.publicFields`, y el bypass de administrador ve todos los campos. Si un campo está en `publicFields` y en `hideFields`, un pedido público lo recibe y un miembro con ese rol no
- Los roles que no figuran ven todos los campos; sin la opción, no cambia nada

```typescript
{
  access: {
    fieldVisibility: [
      { roles: ['member', 'viewer'], hideFields: ['commissionRate', 'internalNotes'] }
    ]
  }
}
```

En las server actions, un `list` sin equipo aplica esto para todos los roles que el usuario tiene en cualquier equipo, y recorta cada fila con el rol que tiene en el equipo de esa fila.

Límite: un valor adivinado en un campo oculto con restricción única puede delatar su existencia por el conflicto que devuelve crear o actualizar.

No cubre los datos que otras partes agregan a la respuesta, como los hijos pedidos con `child` y los metadatos.

### `access.ownershipFilter.fieldGuards`

Campos que un rol del equipo no puede enviar al **crear** (`POST`) ni al **actualizar** (`PATCH`) un registro.

**Tipo:** `Array<{ roles: string[]; denyFields: string[] }> | undefined`

**Comportamiento:**
- Si el cuerpo trae alguno de los `denyFields` para ese rol, la API responde `403 FIELD_MODIFICATION_DENIED` y no escribe nada (las server actions lanzan el mismo mensaje)
- Rige igual para sesión y para API key, según el rol real del usuario en el equipo
- Se declara dentro de `ownershipFilter`, pero se evalúa aunque el rol no esté en `ownershipFilter.roles`

```typescript
{
  access: {
    ownershipFilter: {
      roles: ['member'],
      field: 'ownerId',
      fieldGuards: [{ roles: ['member'], denyFields: ['commissionRate'] }]
    }
  }
}
```

### `access.basePath`

Define la URL base para entidades públicas con Page Builder habilitado.

**Tipo:** `string | undefined`

**Comportamiento:**
- Solo aplica a entidades con `builder.enabled: true`
- El sistema usa **longest-match-first** para resolver URLs
- URLs públicas se generan como `{basePath}/{slug}`

```typescript
// Pages - renders at /[slug]
{
  access: {
    public: true,
    basePath: '/'  // /about, /contact, /pricing
  }
}

// Posts - renders at /blog/[slug]
{
  access: {
    public: true,
    basePath: '/blog'  // /blog/hello-world, /blog/my-post
  }
}

// Tutorials - renders at /tutorials/[slug]
{
  access: {
    public: true,
    basePath: '/tutorials'  // /tutorials/getting-started
  }
}
```

**Reglas:**
- Debe empezar con `/`
- Solo aplica a entidades builder-enabled
- Paths más largos tienen prioridad (longest-match-first)

**Resolución de URLs:**

| Entity | basePath | Public URLs |
|--------|----------|-------------|
| Pages | `/` | `/about`, `/contact`, `/pricing` |
| Posts | `/blog` | `/blog/hello-world`, `/blog/my-post` |
| Docs | `/docs` | `/docs/getting-started`, `/docs/api-reference` |

**Archive Pages:**

Cuando la URL coincide exactamente con el basePath (ej: `/blog`), se muestra una página de archivo con todos los items publicados. Requiere `ui.public.hasArchivePage: true`.

---

## 3. Características de UI/UX

### `ui` (required)

Controla cómo se muestra y comporta en la interfaz.

**Tipo:** `{ dashboard: {...}; public: {...}; features: {...} }`

### `ui.dashboard`

Configuración para el área del dashboard.

**Tipo:** `{ showInMenu: boolean; showInTopbar: boolean; filters?: EntityFilterConfig[]; pageSize?: number }`

```typescript
{
  ui: {
    dashboard: {
      showInMenu: true,      // Aparece en menú lateral
      showInTopbar: true,    // Aparece en quick-create dropdown
      pageSize: 25,          // Filas por página en la lista (opcional, 10 por defecto, máximo 100)
      filters: [             // Filtros en lista (opcional)
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect' }
      ]
    }
  }
}
```

**`showInMenu`:**
- `true`: Item visible en navegación principal
- `false`: Sin entrada en menú (útil para entidades internas)

**`showInTopbar`:**
- `true`: Botón rápido de creación en el header
- `false`: Sin quick-create

**`pageSize`:** (opcional)
- Filas que la lista del dashboard pide por página (10 por defecto, entre 1 y 100). La lista pide al servidor una página por vez, con búsqueda, filtros y orden aplicados en el servidor
- Las columnas con `api.sortable: true` ordenan al hacer clic en su encabezado

**`filters`:** (opcional)
- Array de configuraciones de filtro para la vista de lista
- Los filtros se sincronizan automáticamente con la URL (compartible, back/forward funciona)
- Las opciones se derivan automáticamente de `field.options`
- Requiere `ui.features.filterable: true` para activarse

**EntityFilterConfig:**

| Propiedad | Tipo | Requerido | Descripción |
|-----------|------|-----------|-------------|
| `field` | string | ✅ | Nombre del campo (debe existir en fields[] y tener options) |
| `type` | 'multiSelect' \| 'singleSelect' | ✅ | Tipo de UI del filtro |
| `label` | string | ❌ | Label personalizado (default: field.display.label) |
| `urlParam` | string | ❌ | Parámetro URL personalizado (default: field.name) |

**Ejemplo con filtros:**

```typescript
{
  ui: {
    dashboard: {
      showInMenu: true,
      showInTopbar: true,
      filters: [
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect', label: 'Prioridad' },
        { field: 'categoryId', type: 'multiSelect', label: 'Category' }
      ]
    },
    features: {
      filterable: true  // ⚠️ Requerido para activar filtros
    }
  }
}
```

**URL resultante:** `/dashboard/tasks?status=todo,in-progress&priority=high`

### `ui.public`

Configuración para páginas públicas.

**Tipo:** `{ hasArchivePage: boolean; hasSinglePage: boolean }`

```typescript
{
  ui: {
    public: {
      hasArchivePage: true,   // Página /blog/posts
      hasSinglePage: true     // Página /blog/posts/[slug]
    }
  }
}
```

**`hasArchivePage`:**
- `true`: Genera listado público
- `false`: Sin página de listado

**`hasSinglePage`:**
- `true`: Genera página de detalle público
- `false`: Sin página de detalle

**Casos de uso:**
- Blog posts: Ambas `true`
- Tasks privadas: Ambas `false`
- Portfolio projects: `hasArchivePage: true`, `hasSinglePage: true`

### `ui.features`

Features funcionales de la entidad.

**Tipo:**
```typescript
{
  searchable: boolean
  sortable: boolean
  filterable: boolean
  bulkOperations: boolean
  importExport: boolean
}
```

```typescript
{
  ui: {
    features: {
      searchable: true,       // Incluida en búsqueda global
      sortable: true,         // Permite ordenar en tablas
      filterable: true,       // Permite filtrar en tablas
      bulkOperations: true,   // Operaciones en lote (delete múltiple, etc.)
      importExport: false     // Import/Export CSV
    }
  }
}
```

**`searchable`:**
- Incluye la entidad en la búsqueda global del dashboard
- Busca en campos con `api.searchable: true`

**`sortable`:**
- Habilita ordenamiento en listas
- Funciona con campos `api.sortable: true`

**`filterable`:**
- Habilita filtros en listas
- Genera filtros automáticos por tipo de campo

**`bulkOperations`:**
- Checkbox de selección múltiple
- Acciones en lote (eliminar, exportar, etc.)

**`importExport`:**
- Botones de import/export CSV
- Mapeo automático de campos

---

## 4. Sistema de Permisos

> **Importante:** Los permisos de entidades se definen **exclusivamente** en `permissions.config.ts`. Definir permisos directamente en `entity.config.ts` ya **no está soportado**.

**Ubicación:** `config/permissions.config.ts`

```typescript
// permissions.config.ts - ÚNICO LUGAR PARA DEFINIR PERMISOS
export const PERMISSIONS_CONFIG_OVERRIDES: ThemePermissionsConfig = {
  entities: {
    tasks: [
      { action: 'create', roles: ['owner', 'admin', 'member'] },
      { action: 'read', roles: ['owner', 'admin', 'member'] },
      { action: 'list', roles: ['owner', 'admin', 'member'] },
      { action: 'update', roles: ['owner', 'admin', 'member'] },
      { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    ],
  },
}
```

**Roles de equipo disponibles:**

| Rol | Nivel | Descripción |
|-----|-------|-------------|
| `owner` | 100 | Dueño del equipo, control total |
| `admin` | 50 | Administrador, mayoría de permisos |
| `member` | 10 | Miembro estándar |
| `viewer` | 1 | Solo lectura |
| `editor`* | Custom | Rol personalizado por tema |

*Los roles personalizados se definen en `permissions.config.ts → roles`

**Validación:**
- Aplicada automáticamente en APIs via `canPerformAction()`
- Verificada en componentes UI via `usePermission()`
- Integrada con RLS en base de datos

**Ejemplos por escenario:**

```typescript
// Entidad privada (cada usuario ve solo sus registros)
entities: {
  tasks: [
    { action: 'create', roles: ['owner', 'admin', 'member'] },
    { action: 'read', roles: ['owner', 'admin', 'member'] },
    { action: 'update', roles: ['owner', 'admin', 'member'] },
    { action: 'delete', roles: ['owner', 'admin', 'member'] },
  ],
}

// Entidad compartida con acceso diferenciado
entities: {
  projects: [
    { action: 'create', roles: ['owner', 'admin'] },
    { action: 'read', roles: ['owner', 'admin', 'member', 'viewer'] },
    { action: 'update', roles: ['owner', 'admin'] },
    { action: 'delete', roles: ['owner'], dangerous: true },
  ],
}

// Entidad solo admin
entities: {
  settings: [
    { action: 'read', roles: ['owner', 'admin'] },
    { action: 'update', roles: ['owner'] },
  ],
}
```

Ver **[Permissions](./09-permissions.md)** para documentación completa del sistema de permisos

---

## 5. Internacionalización

### `i18n` (required)

Configuración de traducciones multiidioma.

**Tipo:**
```typescript
{
  fallbackLocale: SupportedLocale
  loaders: Record<SupportedLocale, TranslationLoader>
}
```

**SupportedLocale:** `'en' | 'es'`

```typescript
{
  i18n: {
    fallbackLocale: 'en',
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json')
    }
  }
}
```

**`fallbackLocale`:**
- Idioma por defecto si la traducción no existe
- Usualmente `'en'`

**`loaders`:**
- Funciones dinámicas que cargan archivos JSON
- Lazy loading para performance
- Un loader por idioma soportado

**Estructura de archivos de traducción:**

El catálogo de la entidad (`messages/<locale>.json`) se carga bajo el namespace `{slug}`. El dashboard lee de ahí el
nombre de la entidad y los textos de cada campo (lista, formulario, detalle, filtros, navegación, búsqueda y creación
rápida):

```json
{
  "entity": {
    "singular": "tarea",
    "plural": "Tareas"
  },
  "fields": {
    "title": {
      "label": "Título",
      "placeholder": "Ingresa el título de la tarea...",
      "description": "El título de la tarea"
    },
    "status": {
      "label": "Estado",
      "options": {
        "todo": "Por hacer",
        "in-progress": "En progreso"
      }
    }
  },
  "actions": { "...": "textos propios de la entidad" }
}
```

| Clave | Reemplaza en el config |
|-------|------------------------|
| `entity.singular`, `entity.plural` | `names.singular`, `names.plural` |
| `fields.<campo>.label` | `display.label` (un `display.labelKey` declarado gana) |
| `fields.<campo>.placeholder` | `display.placeholder` |
| `fields.<campo>.description` | `display.description` |
| `fields.<campo>.options.<valor>` | el `label` de la opción con ese `value` |

**El config es la fuente y el respaldo:** si al catálogo del idioma activo le falta una clave, se muestra el texto del
config, sin errores ni claves crudas. Una entidad sin catálogo se ve igual que antes. El singular sigue la convención del
config: en minúscula, porque aparece dentro de frases ("Agregar tarea"); en alemán va con mayúscula, como todo
sustantivo, y así se muestra también dentro de frases.

El título de la página de detalle y de edición es el del registro: su `title` o `name`, si no el primer campo de texto
de la lista, y el nombre de la entidad solo cuando el registro no tiene ninguno.

En código, `localizeEntityConfig(config, t)` (`@nextsparkjs/core/lib/entities/entity-text`) devuelve el config con esos
textos en el idioma de `t`, un traductor de la raíz del catálogo (`useTranslations()` o `getTranslations()`); en un
componente cliente, `useLocalizedEntityConfig(config)` (`@nextsparkjs/core/hooks/useEntityText`). `useEntityConfig`,
`useEnabledEntities` y la navegación del dashboard ya lo aplican.

---

## 6. Campos (Fields)

### `fields` (required)

Array de definiciones de campos de la entidad.

**Tipo:** `EntityField[]`

> **⚠️ System Fields**: Los campos `id`, `createdAt`, `updatedAt`, `userId` y `teamId` son **implícitos** y NO deben declararse en este array. El sistema los maneja automáticamente. Ver [System Fields](./04-field-types.md#system-fields-implicit) para más detalles.

Ver [Field Types](./04-field-types.md) para documentación completa de tipos de campos.

```typescript
{
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
      display: {
        label: 'Title',
        description: 'Task title',
        placeholder: 'Enter title...',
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
    }
    // ... más campos
  ]
}
```

**Propiedades de EntityField:**

| Propiedad | Tipo | Requerido | Descripción |
|-----------|------|-----------|-------------|
| `name` | string | ✅ | Nombre del campo (columna en BD) |
| `type` | EntityFieldType | ✅ | Tipo de dato |
| `required` | boolean | ✅ | Campo obligatorio |
| `defaultValue` | any | ❌ | Valor por defecto |
| `validation` | ZodSchema | ❌ | Schema de validación Zod |
| `display` | FieldDisplay | ✅ | Configuración de UI |
| `api` | FieldAPI | ✅ | Configuración de API |
| `options` | FieldOption[] | ❌ | Opciones (para select/multiselect) |
| `relation` | RelationConfig | ❌ | Configuración de relación |

---

## 7. Propiedades Opcionales

### `childEntities`

Configuración de entidades hijas.

**Tipo:** `ChildEntityConfig | undefined`

Ver [Child Entities](./06-child-entities.md) para documentación completa.

```typescript
{
  childEntities: {
    'comments': {
      table: 'task_comments',
      fields: [...],
      showInParentView: true,
      hasOwnRoutes: false,
      display: {...}
    }
  }
}
```

### `idStrategy`

Estrategia de generación de IDs.

**Tipo:** `{ type: 'uuid' | 'serial'; autoGenerate?: boolean } | undefined`

```typescript
{
  idStrategy: {
    type: 'uuid',           // UUID (default) o serial
    autoGenerate: true      // Auto-generar (default: true)
  }
}
```

**Opciones:**
- `uuid`: UUID v4 aleatorio (recomendado)
- `serial`: Integer auto-incrementado

**Casos de uso:**
- `uuid`: Para datos distribuidos, APIs públicas, seguridad
- `serial`: Para IDs secuenciales legibles (ej: Order #1234)

### `isCore`

Indica si es una entidad del sistema core.

**Tipo:** `boolean | undefined`

```typescript
{
  isCore: true  // Entidad fundamental del sistema
}
```

**Efecto:**
- Las entidades core no pueden ser sobrescritas por el proyecto ni por plugins
- Proteción contra modificaciones accidentales

### `source`

Origen de la entidad.

**Tipo:** `'core' | 'theme' | 'plugin' | undefined`

```typescript
{
  source: 'theme'  // Definida en el tema actual
}
```

**Valores:**
- `core`: Sistema base
- `theme`: Tema activo
- `plugin`: Plugin específico

---

## Derivaciones Automáticas del Slug

El sistema deriva automáticamente varios nombres a partir del `slug`:

```typescript
slug: 'tasks'

// Deriva:
// ↓
tableName: 'tasks'
metaTableName: 'tasks_metas'
apiPath: '/api/v1/tasks'
i18nNamespace: 'tasks'
foreignKey: 'entityId' (genérico para todas las entidades en metadata)
```

**No necesitas configurar:**
- Nombres de tablas
- Rutas de API
- Namespaces de traducción
- Foreign keys en metadata

---

## Ejemplo Completo Comentado

```typescript
import { CheckSquare } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { taskFields } from './tasks.fields'

export const taskEntityConfig: EntityConfig = {
  // 1. IDENTIFICACIÓN BÁSICA
  slug: 'tasks',           // → Deriva tableName, apiPath, etc.
  enabled: true,           // Entidad activa
  names: {
    singular: 'task',      // UI singular
    plural: 'Tasks'        // UI plural
  },
  icon: CheckSquare,       // Icono Lucide

  // 2. CONTROL DE ACCESO
  access: {
    public: false,         // Solo autenticados
    api: true,             // API externa disponible
    metadata: true,        // Soporta metadata
    shared: false          // Cada usuario ve sus tareas
  },

  // 3. UI/UX
  ui: {
    dashboard: {
      showInMenu: true,    // En menú lateral
      showInTopbar: true,  // Quick-create
      filters: [           // Filtros URL-sincronizados
        { field: 'status', type: 'multiSelect' },
        { field: 'priority', type: 'multiSelect' }
      ]
    },
    public: {
      hasArchivePage: false,  // Sin listado público
      hasSinglePage: false    // Sin detalle público
    },
    features: {
      searchable: true,    // En búsqueda global
      sortable: true,      // Permite ordenar
      filterable: true,    // Permite filtrar (⚠️ requerido para ui.dashboard.filters)
      bulkOperations: true, // Operaciones lote
      importExport: false  // Sin import/export
    }
  },

  // 4. PERMISOS (definidos centralmente)
  // Los permisos de esta entidad se definen en:
  // config/permissions.config.ts → entities.tasks

  // 5. I18N
  i18n: {
    fallbackLocale: 'en',
    loaders: {
      es: () => import('./messages/es.json'),
      en: () => import('./messages/en.json')
    }
  },

  // CAMPOS (importados)
  fields: taskFields,

  // OPCIONALES
  idStrategy: {
    type: 'uuid',
    autoGenerate: true
  },
  source: 'theme'
}
```

---

## Quick Reference: Propiedades por Caso de Uso

### Entidad Privada (ej: Tasks personales)

```typescript
// entity.config.ts
{
  access: { public: false, shared: false },
  ui: { public: { hasArchivePage: false, hasSinglePage: false } },
}
// permissions.config.ts → entities.tasks
```

### Entidad Compartida (ej: Team Wiki)

```typescript
// entity.config.ts
{
  access: { public: false, shared: true },
  ui: { public: { hasArchivePage: false, hasSinglePage: false } },
}
// permissions.config.ts → entities.wiki con roles: ['owner', 'admin', 'member', 'viewer']
```

### Entidad Pública (ej: Blog Posts)

```typescript
// entity.config.ts
{
  access: { public: true, shared: true },
  ui: { public: { hasArchivePage: true, hasSinglePage: true } },
}
// permissions.config.ts → entities.posts
```

### Entidad Solo Admin (ej: System Settings)

```typescript
// entity.config.ts
{
  access: { public: false, shared: true },
  ui: { dashboard: { showInMenu: false }, public: { ... } },
}
// permissions.config.ts → entities.settings con roles: ['owner', 'admin'] solo
```

---

## Próximos Pasos

1. **[Field Types](./04-field-types.md)** - Tipos de campo disponibles
2. **[Relationships](./05-relationships.md)** - Conectar entidades
3. **[Child Entities](./06-child-entities.md)** - Relaciones padre-hijo
4. **[Permissions](./09-permissions.md)** - Sistema de permisos en detalle

---

> 💡 **Tip**: Usa la configuración de `tasks` en `entities/tasks/tasks.config.ts` como referencia para ver una implementación completa.
