# Project Overview

> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.

## Introduction

NextSpark is a Next.js 16 application, designed for rapid SaaS product development. It combines modern web technologies with a WordPress-like extensibility model through themes, plugins, and config-driven entities. The architecture prioritizes performance, developer experience, and features that work out of the box.

## Technology Stack

### Core Framework & Runtime

- **Next.js 16** - React framework with App Router, Server Components, and Turbopack by default
- **React 19** - Latest React with Concurrent Features and Server Components
- **TypeScript 5** - Strict type safety throughout the codebase
- **Node.js** - JavaScript runtime for server-side operations
- **pnpm** - Fast, disk space efficient package manager with workspaces (projects: pnpm 10 (>=10.34.6), 11 or 12; pnpm 9 is only for contributing to this repository)

### Frontend Technologies

- **Tailwind CSS v4** - Utility-first CSS framework for rapid UI development
- **shadcn/ui** - High-quality, accessible React component library
- **TanStack Query v5.85** - Powerful data synchronization and server state management
- **React Hook Form v7.62** - Performant, flexible form validation
- **Zod v4.1** - TypeScript-first schema validation
- **next-intl v4.3.4** - Internationalization with translation registry

### Backend & Database

- **PostgreSQL** - Robust relational database (via Supabase)
- **pg v8.16** - PostgreSQL client for Node.js
- **Better Auth v1.7** (`~1.7.27`) - Modern authentication library with session management
- **Row-Level Security (RLS)** - Database-level data isolation per user

### Authentication & Security

- **Better Auth** - Email/password + OAuth authentication
- **Google OAuth** - Social authentication integration
- **API Key Authentication** - Scope-based API access for external clients
- **Dual Authentication System** - Sessions for dashboard, API keys for external APIs (the REST API, `/api/v1`)
- **MCP Browser Sign-in (opt-in, experimental)** - The app as an OAuth 2.1 authorization server for its own MCP endpoint, built on the Better Auth OAuth provider plugins (`@better-auth/oauth-provider`, `@better-auth/mcp`, `@better-auth/cimd`). Its access tokens are accepted at `/api/mcp` only
- **Resend v5.0.0** - Transactional email service for auth emails

### Testing & Quality

- **Cypress v15.1** - End-to-end testing with Page Object Model (POM)
- **Jest v30.1** - Unit testing framework with coverage reporting
- **Playwright v1.55** - Browser automation and testing
- **React Testing Library** - Component testing utilities
- **ESLint** - Static code analysis and linting
- **TypeScript Strict Mode** - Maximum type safety

### Build System

- **Turbopack** - Next.js 16's default (and only supported) bundler
- **pnpm Workspaces** - Monorepo management
- **Custom Build Scripts** - Registry generation, theme compilation, docs building

### Additional Libraries

- **pdfjs-dist** - PDF parsing and manipulation
- **mammoth** - Document format conversion
- **clsx** - Utility for constructing className strings
- **date-fns** - Modern JavaScript date utility library

---

## Main Systems

The application is built around 8 core systems that work together to provide a complete SaaS platform:

### 1. Entity System

**WordPress-like config-driven CRUD generation**

The entity system allows developers to create complex data models through configuration files rather than writing boilerplate code. Each entity is defined in a `*.config.ts` file that specifies fields, permissions, UI settings, and behavior.

**Key Features:**
- Zero boilerplate CRUD operations
- Automatic API endpoint generation
- Auto-generated database schema
- Built-in permissions and validation
- Metadata support for custom fields
- Child/nested entity relationships
- Lifecycle hooks (beforeCreate, afterUpdate, etc.)
- Multi-tenancy with RLS

**Example Entity:**
```typescript
// entities/tasks/tasks.config.ts
export const taskConfig: EntityConfig = {
  slug: 'tasks',
  names: { singular: 'Task', plural: 'Tasks' },
  fields: [
    { name: 'title', type: 'string', required: true },
    { name: 'description', type: 'richtext' },
    { name: 'status', type: 'select', options: ['todo', 'in_progress', 'done'] },
    { name: 'dueDate', type: 'date' }
  ],
  permissions: {
    create: ['user', 'admin'],
    read: ['user', 'admin'],
    update: ['owner', 'admin'],
    delete: ['owner', 'admin']
  }
}
```

**Location:** `core/lib/entities/`

**Learn More:** [Entity System Documentation](../04-entities/)

---

### 2. Registry System ⭐

**Build-time static registries: no runtime discovery or filesystem I/O**

The registry system is the performance foundation of the application. Instead of dynamically importing configurations at runtime, all entities, themes, plugins, and translations are discovered at build-time and compiled into static TypeScript registries.

**Performance Impact:**
- Entity access is a lookup in a static registry; nothing is discovered at runtime
- Zero file system I/O at runtime
- Type-safe access to all dynamic content
- Instant availability without async operations

**Key Registries:**
- **Entity Registry** - All entity configurations
- **Theme Registry** - project configuration and route handlers
- **Plugin Registry** - Plugin metadata and lifecycle hooks (server + client versions)
- **Translation Registry** - i18n message loaders per locale
- **Route Handlers Registry** - API route handlers for entities
- **Config Registry** - Entity-specific configurations
- **Docs Registry** - Documentation index

**Build Process:**
```bash
# Generated by packages/core/scripts/build/registry.mjs
cd apps/dev && node ../../packages/cli/dist/cli.js prepare        # One-time build
cd apps/dev && node ../../packages/cli/dist/cli.js prepare --watch  # Watch mode during development
```

**Usage Example:**
```typescript
// ❌ WRONG - Runtime I/O (slow)
const config = await import('@/entities/tasks/tasks.config')

// ✅ CORRECT - Build-time registry (fast)
import { ENTITY_REGISTRY } from '@nextsparkjs/registries/entity-registry'
const taskConfig = ENTITY_REGISTRY.tasks
```

**Location:** `.nextspark/registries/` (auto-generated - never edit manually)

**Learn More:** [Registry System Documentation](../03-registry-system/)

---

### 3. Theme System

**Pluggable themes with CSS imports and asset management**

The theme system allows complete UI customization without modifying core code. Themes can override components, define custom styles, add entities, and provide translations.

**Key Features:**
- CSS variable-based theming
- Dark/light mode support
- Component override patterns
- Theme assets served from the app's `public/theme/` directory
- Theme-specific entities
- Theme-specific translations
- CSS compilation by Next.js from the import in the generated `apps/dev/src/app/layout.tsx`

**Theme Structure:**
```text

├── config/                  # All configuration files
│   ├── theme.config.ts      # Theme metadata and settings
│   ├── app.config.ts        # App configuration overrides
│   ├── dashboard.config.ts  # Dashboard configuration
│   ├── permissions.config.ts # Permissions
│   └── billing.config.ts    # Billing/plans
├── styles/                  # Theme CSS imported by the generated apps/dev/src/app/layout.tsx
├── public/                  # Source assets mirrored in apps/dev/public/theme/
│   ├── brand/              # Logos, brand assets
│   ├── images/             # Theme images
│   ├── fonts/              # Custom fonts
│   └── docs/               # Documentation images
├── entities/                # Theme-specific entities
├── messages/                # Theme translations
│   ├── en.json
│   └── es.json
├── components/ (optional)   # Component overrides
└── middleware/ (optional)   # Custom middleware
```

**Build Process:**
```bash
# Next.js compiles the imported theme CSS as part of the app build
pnpm build
```

**Activation:**
```bash
# .env.local
```

**Location:** `./`

**Learn More:** [Theme System Documentation](../07-theme-system/)

---

### 4. Plugin System

**WordPress-like plugin architecture for extensibility**

The plugin system enables feature extensions without modifying core code. Plugins can add entities, API routes, UI components, and integrate with lifecycle hooks.

**Key Features:**
- Plugin `onLoad` hook (the other lifecycle hooks are not called yet)
- Plugin-specific entities
- Custom API routes
- UI component registration
- Environment-specific configuration
- Server-only and client-safe registries

**Plugin Structure:**
```text
plugins/[plugin-name]/
├── plugin.config.ts         # Plugin metadata and lifecycle hooks
├── .env                     # Plugin environment variables
├── types/                   # Plugin TypeScript types
├── lib/                     # Plugin business logic
├── hooks/                   # React hooks
├── components/              # Plugin UI components
├── entities/ (optional)     # Plugin entities
├── migrations/ (optional)   # Plugin database migrations
└── api/ (optional)          # Plugin API routes
```

**Example Plugins:**
- **AI Plugin** - AI-powered features and completions
- **Amplitude Plugin** - Analytics and user tracking
- **Billing Plugin** - Subscription and payment processing
- **Social Media Publisher** - Multi-platform social posting

**Registry Access:**
```typescript
// Server-side (full access)
import { PLUGIN_REGISTRY } from '@nextsparkjs/registries/plugin-registry'

// Client-side (safe subset)
import { PLUGIN_REGISTRY } from '@nextsparkjs/registries/plugin-registry.client'
```

**Location:** `plugins/`

**Learn More:** [Plugin System Documentation](../08-plugin-system/)

---

### 5. Authentication System

**Dual authentication with Better Auth + API keys**

The authentication system provides comprehensive user management with session-based authentication for the dashboard and API key authentication for external clients.

**Key Features:**
- Email/password authentication with email verification
- Google OAuth integration (+ other providers)
- Session management with secure cookies
- Password reset flows
- API key generation with scopes
- Role-based access control (RBAC)
- Protected routes with middleware
- Dual authentication (sessions + API keys)
- Optional OAuth 2.1 sign-in for MCP clients (`features.mcpOAuth`)

**Authentication Methods:**

1. **Session Authentication** (Dashboard)
   - User login via email/password or OAuth
   - Secure session cookies
   - Automatic session refresh
   - Used for web dashboard access

2. **API Key Authentication** (External APIs)
   - Scope-based permissions
   - Key rotation and revocation
   - Used for external API clients
   - Rate limiting per key

3. **OAuth Access Tokens** (MCP clients, opt-in)
   - Issued by the app to an MCP application the user approves in the browser
   - Accepted at `/api/mcp` only; one team per connection
   - Permissions chosen by the user on a consent screen, held to the user's role
   - See [MCP Browser Sign-in](../06-authentication/14-mcp-browser-sign-in.md)

**Middleware Protection:**
```typescript
// proxy.ts
export default async function proxy(request: NextRequest) {
  const session = await auth.api.getSession({ headers: request.headers })

  if (!session) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  return NextResponse.next()
}
```

**Dual Auth in API Routes:**
```typescript
// API routes support both auth methods
const authResult = await authenticateRequest(request, { requiredScope: 'tasks:read' })

if (authResult.type === 'api-key') {
  // Check API key scopes
} else if (authResult.type === 'session') {
  // Check user permissions
} else {
  return createAuthError('Unauthorized', 401)
}
```

**Location:** `core/lib/auth/`

**Learn More:** [Authentication Documentation](../06-authentication/)

---

### 6. API v1 Architecture

**RESTful API with dynamic endpoints and dual authentication**

The API system automatically generates CRUD endpoints from entity configurations while supporting custom endpoint overrides and dual authentication.

**API Route Structure:**
```text
/api/v1/[entity]/              # Dynamic entity endpoints
  - GET    (list all)
  - POST   (create)

/api/v1/[entity]/[id]/         # Single entity operations
  - GET    (read one)
  - PATCH  (update)
  - DELETE (delete)

routes/<path>/route.ts         # Your own endpoints, served at /api/<path> (`apiDir`; api/ when it is not set)
```

**Resolution Priority:**
1. **Core Endpoints**: `/api/v1/users`, `/api/v1/api-keys`, `/api/v1/auth`
2. **Dynamic Generation**: Generated from entity registry
3. **404**: Entity not found in registry

**Key Features:**
- Automatic CRUD endpoint generation
- Query parameters (filtering, sorting, pagination, search)
- Dual authentication (sessions + API keys)
- Rate limiting per client address by tier, and per API key
- Metadata system integration
- Standardized error responses
- Response formatting and pagination
- Field selection and projection

**Query Parameters Example:**
```bash
# Filtering
GET /api/v1/tasks?status=in_progress&assignedTo=user123

# Sorting
GET /api/v1/tasks?sort=createdAt:desc

# Pagination
GET /api/v1/tasks?page=2&limit=20

# Field selection
GET /api/v1/tasks?fields=id,title,status

# Date range
GET /api/v1/tasks?createdAfter=2024-01-01&createdBefore=2024-12-31
```

**Location:** `@nextsparkjs/core/routes/api/v1/` (`packages/core/src/routes/api/v1/`), `packages/core/src/lib/api/`; project endpoints in `api/`

**Learn More:** [API Documentation](../05-api/)

---

### 7. Metadata System

**Flexible metadata for all entities without schema migrations**

The metadata system allows attaching custom key-value data to any entity without modifying database schemas. It supports user-specific metadata, merge strategies, and full audit trails.

**Key Features:**
- No schema migrations required
- User-specific metadata
- Entity-level metadata
- Global metadata
- Merge strategies (user > entity > global)
- Type-safe metadata access
- Full audit trail
- Query support

**Metadata Merge Priority:**
```text
User Metadata (highest priority)
    ↓
Entity Metadata
    ↓
Global Metadata (lowest priority)
```

**Use Cases:**
- User preferences and settings
- Feature flags per user/entity
- Tenant-specific configuration
- Custom fields without migrations
- A/B testing configuration
- Third-party integration data

**Example:**
```typescript
// Set metadata
await MetaService.createMeta(
  entityId: 'task_123',
  key: 'priority',
  value: 'high',
  userId: 'user_456'
)

// Get merged metadata
const metadata = await MetaService.getMergedMeta(
  entityId: 'task_123',
  userId: 'user_456'
)
// Returns: { priority: 'high', ...globalMeta, ...entityMeta }
```

**Location:** `core/lib/services/meta.service.ts`

**Learn More:** [Entity Metadata Documentation](../04-entities/07-metadata-system.md)

---

### 8. Internationalization (i18n)

**Multi-locale support with translation registry**

The i18n system powered by next-intl provides complete internationalization with translation sources from core, themes, and plugins merged at build-time.

**Supported Locales:**
- English (`en`)
- Spanish (`es`)
- Easily extensible to additional locales

**Translation Sources (Merge Priority):**
1. **Plugin Translations** (highest priority)
2. **Theme Translations**
3. **Core Translations** (lowest priority)

**Translation Structure:**
```text
core/messages/
├── en/
│   ├── common.json
│   ├── auth.json
│   └── ...
└── es/
    ├── common.json
    ├── auth.json
    └── ...

messages/
├── en.json
└── es.json

plugins/[plugin]/messages/
├── en.json
└── es.json
```

**Usage in Components:**
```typescript
// Server Component
import { getTranslations } from 'next-intl/server'

export default async function Page() {
  const t = await getTranslations('common')
  return <h1>{t('welcome')}</h1>
}

// Client Component
'use client'
import { useTranslations } from 'next-intl'

export function Component() {
  const t = useTranslations('common')
  return <h1>{t('welcome')}</h1>
}
```

**Translation Registry:**
```typescript
// Generated by packages/core/scripts/build/registry.mjs
import { TRANSLATION_REGISTRY } from '@nextsparkjs/registries/translation-registry'

// Lazy-loaded per locale
const messages = await TRANSLATION_REGISTRY['en']()
```

**Location:** `core/messages/`, `core/lib/i18n/`

**Learn More:** [i18n Documentation](../11-internationalization/)

---

## High-Level Architecture

### Framework and project-source separation

The application architecture separates installed framework code from project-owned root-first source:

**Framework (`@nextsparkjs/core`)**
- Stable, versioned application code
- UI components and layouts
- Services and business logic
- Type definitions
- Reusable utilities
- Testing infrastructure

**Project source (root directories)**
- One project presentation and configuration
- Local plugins under `plugins/`
- Dynamic entities under `entities/`
- Owned by the project and preserved across framework updates

**Benefits:**
- **Modularity**: Clear separation of concerns
- **Extensibility**: Add features without modifying core
- **Maintainability**: Core updates don't break content
- **Scalability**: Install-once templates provide distinct starting points
- **Testability**: Test framework and project source independently

### Build-Time Generation Philosophy

Instead of loading configurations at runtime (slow, I/O intensive), the application generates static registries at build-time:

**Traditional Approach (Slow):**
```typescript
// Runtime: filesystem I/O on every load
const config = await import(`./entities/${entityName}/config`)
const fields = await import(`./entities/${entityName}/fields`)
// Filesystem I/O, dynamic imports, async operations
```

**Build-Time Approach (Fast):**
```typescript
// Build-time: Generate static registry
// Runtime: a lookup in a static registry
import { ENTITY_REGISTRY } from '@nextsparkjs/registries/entity-registry'
const config = ENTITY_REGISTRY[entityName]
// Instant access, no I/O, synchronous
```

**Build Scripts:**
- `packages/core/scripts/build/registry.mjs` - Generates all registries, including the docs index

**Performance Impact:**
- **Static entity access**: no runtime discovery
- Zero filesystem I/O at runtime
- Lower memory footprint
- Faster application startup
- Better caching strategies

### Zero Runtime I/O Approach

**Philosophy:** All configuration and content discovery happens at build-time, not runtime.

**Allowed:**
- ✅ UI code-splitting with `lazy(() => import('./Component'))`
- ✅ Dynamic imports for route-based code splitting (automatic in Next.js)
- ✅ Translation lazy-loading per locale (minimal, approved exception)

**Prohibited:**
- ❌ `await import()` for entity configurations
- ❌ `await import()` for theme/plugin configurations
- ❌ Runtime imports that bypass generated registries and read project source directly
- ❌ Runtime filesystem reads for configuration
- ❌ `eval()` or workarounds to hide dynamic imports

**Enforcement:** Review these constraints during code review. The repository does not currently expose a root package script that validates this complete list.

**Learn More:** [Zero Dynamic Imports Policy](../03-registry-system/11-enforcement-and-validation.md)

### Protected Routes & Middleware

The application uses the Next.js proxy (`proxy.ts`, called middleware before Next.js 16) for route protection and authentication:

**Route Groups:**
- `(public)/` - Public pages (landing, login, signup, docs)
- `(auth)/` - Authentication pages (login, verify-email, reset-password)
- `dashboard/` - Protected dashboard (requires authentication)
- `admin/` - Admin panel (requires admin role)
- `admin/` - Superadmin area (requires superadmin role)

**Middleware Flow:**
```typescript
// proxy.ts
1. Check session with Better Auth
2. If no session and protected route → redirect to /login
3. If session but insufficient permissions → redirect to /403
4. If valid session and permissions → allow access
```

**Route Protection Levels:**
```typescript
// core/lib/config/protected-paths.ts
export const PROTECTED_PATHS = {
  public: ['/login', '/signup', '/docs'],
  authenticated: ['/dashboard', '/profile', '/settings'],
  admin: ['/admin'],
  superadmin: ['/admin']
}
```

### Row-Level Security (RLS)

Database-level security ensures users can only access their own data:

**RLS Cases:**
1. **Private (Case 1)**: `WHERE userId = current_user_id()`
   - User can only access their own records
   - Example: user tasks, user profile

2. **Shared (Case 2)**: `WHERE true`
   - All authenticated users can access
   - Example: public entities, team resources

3. **Public (Case 3)**: `WHERE public = true`
   - Anonymous read access allowed
   - Example: blog posts, documentation

4. **Singleton (Case 4)**: `WHERE id = 'singleton'`
   - System-level configuration
   - Example: app settings, feature flags

**Implementation:**
```sql
-- Example RLS policy
CREATE POLICY "Users can view their own tasks"
ON tasks FOR SELECT
USING (user_id = current_user_id());
```

**Query Helper:**
```typescript
import { queryWithRLS } from '@nextsparkjs/core/lib/security/rls-helpers'

// Automatically applies RLS context
const tasks = await queryWithRLS<Task>(
  'SELECT * FROM tasks WHERE status = $1',
  ['in_progress'],
  userId // Sets app.user_id for RLS
)
```

---

## Project Philosophy

### Design Goals

1. **Zero Tolerance for Errors**
   - No linting errors allowed
   - No TypeScript errors allowed
   - All tests must pass
   - 90%+ coverage for critical paths
   - 80%+ coverage for features

2. **Performance First**
   - Core Web Vitals targets: LCP < 2.5s, FID < 100ms, CLS < 0.1
   - Bundle size: < 100KB initial, < 500KB total
   - Build-time generation for instant runtime access
   - Code splitting and lazy loading
   - Efficient caching strategies

3. **Developer Experience**
   - Config-driven development (minimal boilerplate)
   - Comprehensive type safety
   - Unit and end-to-end tests in every new project
   - Clear documentation
   - `AGENTS.md` and skills for AI agents
   - Hot module replacement in development

4. **Security By Default**
   - Dual authentication (sessions + API keys)
   - Row-level security at database level
   - CSRF protection
   - Rate limiting
   - Secure session management
   - OAuth integration

5. **Extensibility Without Modification**
   - Plugin system for features
   - Theme system for UI
   - Entity system for data models
   - Never modify core for customization

### Key Principles

**1. Config Over Code**
- Define entities through configuration
- Generate CRUD automatically
- Reduce boilerplate by 90%+

**2. Build-Time Over Runtime**
- Generate registries at build-time
- Compile theme CSS at build-time
- Index documentation at build-time
- Zero runtime I/O for configuration

**3. Composition Over Inheritance**
- Use React composition patterns
- Plugin system for features
- Theme system for UI
- Avoid deep inheritance hierarchies

**4. Type Safety Everywhere**
- Strict TypeScript mode
- No `any` types
- Comprehensive type definitions
- Runtime validation with Zod

**5. Test Everything**
- Unit tests for business logic
- E2E tests for user flows
- Integration tests for APIs
- Automated test generation

---

## Performance

The repository ships no benchmark for registry access, query times, API response times or build times, so none are quoted here. What it does check is the JavaScript each route loads: `scripts/performance/verify-route-js-budget.mjs` against `scripts/performance/apps-dev-route-js-budget.json`.

**Targets** (goals to measure your own project against, not measurements):
- **Core Web Vitals**: LCP < 2.5s, INP < 200ms, CLS < 0.1
- **Registry access**: a lookup in a static registry, with no runtime I/O

See the [Performance guide](../13-performance/01-performance-overview.md) for how to measure.

---

## Next Steps

Now that you understand the project architecture and main systems, explore specific areas:

- **[Core Library Organization](./02-core-lib-organization.md)** - Understand the `core/lib/` structure
- **[Directory Structure](./03-directory-structure.md)** - Complete project file organization
- **[Architecture Patterns](./04-architecture-patterns.md)** - Design patterns used throughout
- **[TypeScript Standards](./05-typescript-standards.md)** - Type conventions and standards
- **[Development Workflow](./06-development-workflow.md)** - Commands, tests, Git and CI/CD

---

**Last Updated**: 2025-11-19
**Version**: 1.0.0
**Status**: Complete
