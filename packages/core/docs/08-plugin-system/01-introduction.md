# Plugin System Introduction

> **Stability: experimental.** The plugin system, `definePlugin` and the six first-party plugins (ai, amplitude, langchain, marketplace-payments, social-media-publisher, walkme) are not part of the stable 1.0 surface and may change without a deprecation period.
>
> **One model: local plugins.** A plugin is a folder `plugins/<name>/` in your project, listed by name in `plugins` in `nextspark.config.ts`. Add a published one with `pnpm exec nextspark add:plugin <package>`, which copies it into that folder; its migrations and per-plugin `.env` work only for a plugin in that folder. A plugin listed in the config whose folder is missing stops `nextspark prepare` and `pnpm db:migrate` with an error, and so does a plugin installed as an npm package that ships migrations.

## Introduction

The plugin system provides a **WordPress-like architecture** for extending the application's functionality without modifying core code. Plugins enable modular feature development, allowing you to add new capabilities, integrate third-party services, and customize the application through isolated, self-contained packages.

**Key Principles:**
- **Zero Runtime I/O** - All plugins discovered and registered at build-time
- **Static registry** - Build-time registry instead of runtime discovery
- **Isolation** - Plugins operate independently without affecting core or other plugins
- **Type Safety** - Full TypeScript support with strict type checking
- **Configured by list** - The `plugins` list in `nextspark.config.ts` decides which plugins are built into the registries
- **Security-First** - Server/client separation, input validation, authentication integration

---

## What is a Plugin?

A **plugin** is a self-contained package that extends the application with:

- **API Endpoints** - Custom routes for data processing and external integrations
- **React Components** - UI elements that integrate into the application
- **React Hooks** - Reusable logic for state management and side effects
- **Database Entities** - Plugin-specific data models with CRUD operations
- **Lifecycle Hooks** - Initialization, activation, and cleanup logic
- **Services** - Business logic and third-party integrations
- **Translations** - i18n support for multi-language applications

**Plugins vs Entities vs Themes:**

| Feature | Plugin | Entity | Theme |
|---------|--------|--------|-------|
| **Purpose** | Extend functionality | Define data models | Customize appearance |
| **Components** | ✅ Yes | ❌ No | ✅ Yes (templates) |
| **API Routes** | ✅ Yes | ✅ Yes (auto-generated) | ❌ No |
| **Database** | ✅ Yes (custom entities) | ✅ Yes (config-driven) | ❌ No |
| **CSS/Styling** | ❌ No | ❌ No | ✅ Yes |
| **Lifecycle** | ✅ onLoad only | ❌ No | ❌ No |
| **Examples** | AI assistant, Analytics | Tasks, Projects | Default, Dark mode |

---

## Plugin System Architecture

### WordPress-Like Philosophy

The plugin system draws inspiration from WordPress's successful plugin architecture:

1. **Self-Contained** - Each plugin is a complete package with its own code, config, and assets
2. **Hook-Based** - Plugins integrate with the registries without modifying core (of the lifecycle hooks only `onLoad` runs today)
3. **Registry Discovery** - Plugins named in `nextspark.config.ts` are discovered by the build script
4. **Isolated Namespacing** - Plugin environment variables use namespaced prefixes

**Key Difference from WordPress:**
- **Build-Time Discovery** - Plugins discovered at build time (not runtime)
- **Type-Safe** - Full TypeScript support with strict typing
- **Static Registry** - no runtime scanning, unlike WordPress
- **Server/Client Separation** - Security-first architecture prevents exposing server code to client

---

## Plugin Discovery and Loading

### Build-Time Discovery Process

**Step 1: Plugin Resolution**
Discovery is driven by the `plugins` list in `nextspark.config.ts`, not by scanning the directory. A name like `analytics` resolves to `plugins/analytics/` in your project (and must exist), and only a folder that has `plugin.config.ts` is registered. A scoped package name (`@scope/plugin-x`) resolves through the project's dependencies; that form is experimental and its migrations are not run (see above).


**Step 2: Configuration Extraction**
```mjs
// Extract plugin configuration
const exportName = await extractExportName(configPath)
const capabilities = await analyzePluginCapabilities(pluginName)

// Capabilities include:
// - hasAPI: Does plugin have API endpoints?
// - hasComponents: Does plugin have React components?
// - hasEntities: Does plugin define database entities?
// - hasMessages: Does plugin have translations?
// - hasAssets: Does plugin have public assets?
```

**Step 3: Registry Generation**
```typescript
// .nextspark/registries/plugin-registry.ts (auto-generated)
import 'server-only'
import { aiPluginConfig } from '@/plugins/ai/plugin.config'

export const PLUGIN_REGISTRY = {
  'ai': {
    name: 'ai',
    config: aiPluginConfig,
    hasAPI: true,
    apiPath: '@/plugins/ai/api',
    routeFiles: [
      {
        path: '/api/plugins/ai/generate',
        methods: ['POST', 'GET'],
        filePath: '../../../plugins/ai/api/generate/route'
      }
    ],
    entities: ['ai-history'],
    hasMessages: false,
    hasAssets: false
  }
}
```

**Step 4: Client Registry Generation**
```typescript
// .nextspark/registries/plugin-registry.client.ts (auto-generated)
// NO server-only import - safe for client

export const PLUGIN_REGISTRY: ClientPluginRegistry = {
  'ai': {
    name: 'ai',
    hasAPI: true, // Boolean only, no actual API functions
    apiPath: '@/plugins/ai/api',
    entities: ['ai-history'], // Names only, no configurations
    hasMessages: false,
    hasAssets: false
  }
}
```

---

## Performance Characteristics

### Runtime vs Build-Time Comparison

**❌ Runtime Discovery (Traditional WordPress Approach):**
```typescript
// Runtime plugin discovery: filesystem I/O on every cold start
async function discoverPluginsAtRuntime() {
  const pluginPaths = await fs.readdir('plugins')
  const plugins = await Promise.all(
    pluginPaths.map(path => import(`@/plugins/${path}/plugin.config`)) // one dynamic import per plugin
  )
  return plugins // Cost grows with every plugin
}
```

**✅ Build-Time Registry (Our Approach):**
```typescript
// Build-time plugin registry: no I/O
import { PLUGIN_REGISTRY } from '@nextsparkjs/registries/plugin-registry'

function getPlugins() {
  return Object.values(PLUGIN_REGISTRY) // object access
}
```

**Comparison:**

| Operation | Runtime discovery | Build-time registry |
|-----------|-------------------|---------------------|
| **Plugin discovery** | Scan `plugins/` and read each config | Static registry, no scan |
| **Plugin load** | Dynamic import per plugin | Static import |
| **Config access** | File read | Object key access |


---

## Plugin Isolation

### Environment Variable Architecture

Plugins use **namespaced environment variables** to prevent conflicts:

**GLOBAL Variables (root `.env` ONLY):**
```bash
# System-wide configuration
USE_LOCAL_AI=false
DEFAULT_CLOUD_MODEL=claude-3-5-sonnet-20241022
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-proj-...
DATABASE_URL=postgresql://...
```

**PLUGIN Variables (plugin `.env` with namespacing):**
```bash
# plugins/ai/.env
AI_PLUGIN_ENABLED=true
AI_PLUGIN_DEBUG=false
AI_PLUGIN_DEFAULT_PROVIDER=anthropic
AI_PLUGIN_MAX_TOKENS=4000

# plugins/amplitude/.env
AMPLITUDE_PLUGIN_ENABLED=true
AMPLITUDE_API_KEY=...
AMPLITUDE_DEBUG=false
```

**Benefits of Namespace-Based Architecture:**
1. **No Override Conflicts** - Plugin `.env` can't accidentally override global config
2. **Clear Ownership** - Variable prefix indicates which plugin owns it
3. **Future-Proof** - Easy to add new plugins without conflicts
4. **Development Clarity** - Validation logs show which variables are global vs plugin-specific
5. **Explicit Precedence** - Global variables always come from root `.env`

---

## Plugin Lifecycle

### Lifecycle Stages

Plugins follow a predictable lifecycle with hooks for initialization and cleanup:

```typescript
export interface PluginLifecycle {
  onRegister?: () => Promise<void>    // Build-time registration
  onLoad?: () => Promise<void>         // Server startup initialization
  onActivate?: () => Promise<void>     // Plugin activation
  onDeactivate?: () => Promise<void>   // Plugin deactivation
  onUnload?: () => Promise<void>       // Server shutdown cleanup
}
```

**Lifecycle Flow:**

> **Not called yet:** only `onLoad` runs today. `onRegister`, `onActivate`, `onDeactivate` and `onUnload` are accepted by the types but nothing calls them; do not rely on them.

The diagram shows the intended order:

```text
┌─────────────┐
│  onRegister │ ← Build-time: Plugin discovered during registry generation
└──────┬──────┘
       │
       ▼
┌─────────────┐
│   onLoad    │ ← Runtime: Server starts, plugin initializes
└──────┬──────┘
       │
       ▼
┌─────────────┐
│  onActivate │ ← Plugin enabled via config
└──────┬──────┘
       │
       │ [Plugin Active - Serving requests]
       │
       ▼
┌─────────────┐
│ onDeactivate│ ← Plugin disabled via config
└──────┬──────┘
       │
       ▼
┌─────────────┐
│  onUnload   │ ← Server shutdown, cleanup resources
└─────────────┘
```

**Example Plugin with Lifecycle Hooks:**

```typescript
// plugins/ai/plugin.config.ts
export const aiPluginConfig: PluginConfig = {
  name: 'ai',
  displayName: 'AI Assistant',
  version: '1.0.0',
  enabled: true,

  // Lifecycle hooks
  hooks: {
    async onRegister() {
      console.log('[AI Plugin] Registered at build-time')
    },

    async onLoad() {
      console.log('[AI Plugin] Loading core utilities')
      await this.validateConfiguration()
    },

    async onActivate() {
      console.log('[AI Plugin] Activated - ready for requests')
      await this.initializeProviders()
    },

    async onDeactivate() {
      console.log('[AI Plugin] Deactivated - cleaning up')
      await this.cleanup()
    },

    async onUnload() {
      console.log('[AI Plugin] Unloading - server shutdown')
      await this.finalCleanup()
    }
  },

  // Custom plugin methods
  validateConfiguration: async () => {
    // Validate API keys and configuration
  },

  initializeProviders: async () => {
    // Initialize AI providers (OpenAI, Anthropic, Ollama)
  },

  cleanup: async () => {
    // Cleanup active connections
  },

  finalCleanup: async () => {
    // Final cleanup on server shutdown
  }
}
```

---

## Security Architecture

### Server/Client Separation

The plugin system enforces strict server/client separation to prevent security vulnerabilities:

**Server-Only Registry:**
```typescript
// .nextspark/registries/plugin-registry.ts
import 'server-only' // ⚠️ Prevents client usage

export const PLUGIN_REGISTRY = {
  'ai': {
    config: aiPluginConfig, // ✅ Full plugin config with API functions
    // ... server-only data
  }
}

// ✅ ONLY usable in:
// - Server Components
// - API Routes
// - Server Actions
```

**Client-Safe Registry:**
```typescript
// .nextspark/registries/plugin-registry.client.ts
// NO server-only import - safe for browser

export const PLUGIN_REGISTRY: ClientPluginRegistry = {
  'ai': {
    name: 'ai',
    hasAPI: true, // ⚠️ Boolean only, no actual API functions
    // ... client-safe metadata only
  }
}

// ✅ Safe for:
// - Client Components
// - Browser code
// - Public pages
```

**Security Pattern:**

```typescript
// ❌ WRONG - Exposes server functions to client
'use client'
import { usePlugin } from '@nextsparkjs/registries/plugin-registry'

export function ClientComponent() {
  const { generateText } = usePlugin('ai') // ❌ Error: server-only
}

// ✅ CORRECT - Server component calls API, passes data to client
// app/ai/page.tsx (Server Component)
import { usePlugin } from '@nextsparkjs/registries/plugin-registry'

export default async function AIPage() {
  const { generateText } = usePlugin('ai')
  const result = await generateText('prompt') // ✅ Server-side

  return <ClientDisplay result={result} /> // ✅ Only data to client
}

// components/ClientDisplay.tsx (Client Component)
'use client'

export function ClientDisplay({ result }: { result: string }) {
  return <div>{result}</div>
}
```

**Key Security Principles:**
1. **API functions stay on server** - Never exposed to client
2. **Only data goes to client** - Results passed via props
3. **`server-only` package** - Enforces server/client separation
4. **Client registry** - Metadata only, no sensitive data
5. **Input validation** - Zod schemas validate all inputs
6. **Authentication** - Dual auth (sessions + API keys) for all routes

---

## When to Use Plugins

### Use a Plugin When:

✅ **Feature is self-contained** - Can operate independently without modifying core
✅ **Third-party integration** - Connecting to external services (Stripe, SendGrid, AI providers)
✅ **Optional functionality** - Features that can be enabled/disabled
✅ **Reusable across projects** - Logic that could be shared with other applications
✅ **Requires lifecycle management** - Needs initialization/cleanup logic
✅ **Has its own API endpoints** - Provides custom routes for external access
✅ **Needs environment isolation** - Requires plugin-specific configuration

**Examples:**
- AI Assistant plugin (OpenAI, Anthropic, Ollama integration)
- Analytics plugin (Amplitude, Google Analytics)
- Billing plugin (Stripe, PayPal integration)
- Social Media Publisher plugin (Twitter, LinkedIn posting)
- Email Marketing plugin (Mailchimp, SendGrid)

### Use an Entity When:

✅ **Data model definition** - Primarily about defining database structure
✅ **CRUD operations** - Standard create, read, update, delete operations
✅ **Config-driven** - Can be fully defined via configuration
✅ **No custom API logic** - Uses auto-generated API endpoints
✅ **Theme/content-specific** - Part of theme's content structure

**Examples:**
- Tasks entity (task management)
- Projects entity (project tracking)
- Products entity (e-commerce)
- Posts entity (blog content)

### Use a Theme When:

✅ **Visual customization** - Changing colors, fonts, layout
✅ **Brand identity** - Logo, favicon, brand assets
✅ **CSS-focused** - Primarily styling changes
✅ **Page templates** - Custom layouts for different page types

**Examples:**
- Starter project template (standard layout and colors)
- Dark mode theme (dark color scheme)
- Corporate theme (company branding)

---

## Plugin Philosophy and Design

### Core Design Principles

**1. Isolation**
- Plugins operate independently without affecting core or other plugins
- Each plugin has its own namespace for environment variables
- Plugin failures don't crash the application

**2. Modularity**
- Self-contained packages with clear boundaries
- Minimal dependencies on core or other plugins
- Easy to enable, disable, or remove

**3. Type Safety**
- Full TypeScript support with strict type checking
- Plugin configuration validated at build time
- API functions have type-safe signatures

**4. Performance**
- Build-time discovery and registration
- Lazy loading for heavy components
- Caching for expensive operations

**5. Security**
- Server/client separation prevents exposing sensitive code
- Input validation with Zod schemas
- Dual authentication (sessions + API keys)
- Row-level security for database access

**6. Developer Experience**
- WordPress-like simplicity for plugin creation
- Comprehensive TypeScript types
- Hot reload during development
- Automatic registry regeneration

---

## Available Plugins

### Active Plugins in the System

**AI Plugin** (`plugins/ai/`)
- **Purpose**: Core AI utilities for custom endpoints and integrations
- **Features**: OpenAI, Anthropic, Ollama support
- **API**: `selectModel`, `calculateCost`, `validatePlugin`, `handleAIError`
- **Entities**: `ai-history` (track AI usage and costs)

**Amplitude Plugin** (`plugins/amplitude/`)
- **Purpose**: Analytics tracking and user behavior analysis
- **Features**: Event tracking, user properties, revenue tracking
- **API**: Custom analytics endpoints
- **Entities**: None

**Billing Plugin** (`plugins/billing/`)
- **Purpose**: Subscription and payment management
- **Features**: Stripe integration, subscription lifecycle
- **API**: Payment processing, subscription management
- **Entities**: `subscriptions`, `invoices`

**Social Media Publisher Plugin** (`plugins/social-media-publisher/`)
- **Purpose**: Multi-platform social media posting
- **Features**: Twitter, LinkedIn, Facebook integration
- **API**: Post scheduling, media upload
- **Entities**: `social-posts`, `social-accounts`

**WalkMe Plugin** (`plugins/walkme/`)
- **Purpose**: Guided tours and onboarding flows
- **Features**: Step-by-step product tours, contextual tooltips, onboarding checklists
- **API**: Tour management, progress tracking
- **Entities**: None

---

## Next Steps

### Getting Started with Plugins

1. **Understand Plugin Structure** - Read [Plugin Structure](./02-plugin-structure.md) to learn directory organization
2. **Configure Plugins** - Review [Plugin Configuration](./03-plugin-configuration.md) for `plugin.config.ts` reference
3. **Learn the Registry** - Study [Plugin Registry](./07-plugin-registry.md) for build-time discovery
4. **Test Plugins** - Follow [Testing Plugins](./08-testing-plugins.md) for comprehensive testing
5. **Create Your First Plugin** - Use [Creating Custom Plugins](./09-creating-custom-plugins.md) step-by-step guide

### Plugin Development Resources

**Documentation:**
- [Plugin Structure](./02-plugin-structure.md) - Directory organization and file structure
- [Plugin Configuration](./03-plugin-configuration.md) - Configuration reference
- [Plugin Lifecycle](./04-plugin-lifecycle.md) - Lifecycle hooks and states
- [Plugin API Routes](./05-plugin-api-routes.md) - API endpoint patterns
- [Plugin Components](./06-plugin-components.md) - React component development
- [Plugin Registry](./07-plugin-registry.md) - Registry integration
- [Testing Plugins](./08-testing-plugins.md) - Testing patterns
- [Creating Custom Plugins](./09-creating-custom-plugins.md) - Step-by-step tutorial

**Code References:**
- Plugin registry: `.nextspark/registries/plugin-registry.ts:1-1153`
- Build script: `packages/core/scripts/build/registry.mjs:1300-1842`
- Plugin types: `core/types/plugin.ts:1-50`
- Example plugins: `plugins/ai/`, `plugins/billing/`

---

## Summary

The plugin system provides:
- ✅ **WordPress-like architecture** for extending functionality
- ✅ **No runtime discovery**: plugins are found at build time
- ✅ **Plugin isolation** via namespaced environment variables
- ✅ **Type-safe development** with full TypeScript support
- ✅ **Security-first design** with server/client separation
- ✅ **`onLoad`** for initialization (the other lifecycle hooks are not called yet)
- ✅ **Plugins chosen by the `plugins` list** in `nextspark.config.ts`

**Key Benefits:**
- Extend application without modifying core code
- Self-contained packages with clear boundaries
- Automatic discovery and registration at build time
- Full TypeScript support with strict type checking
- Server/client separation prevents security vulnerabilities
- Performance optimized with static registries

**Next:** [Plugin Structure](./02-plugin-structure.md) - Learn directory organization and file structure

---

**Last Updated**: 2025-11-19
**Version**: 1.0.0
**Status**: Complete
