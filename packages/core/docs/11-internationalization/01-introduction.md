# Internationalization Introduction

> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.

## Introduction

The NextSpark internationalization (i18n) system provides multi-language support powered by **next-intl** with build-time translation registry optimization. The system enables seamless translation management across core application features, custom themes, and plugins with zero runtime I/O patterns.

The i18n architecture follows the same build-time philosophy as the registry system: all translations are discovered, validated, and indexed during the build process, eliminating filesystem operations at runtime and ensuring instant access to localized content.

## Supported Locales

The core and the templates ship six locales; a project enables the ones it lists in `i18n.supportedLocales`:

| Locale | Language | Code | Default | Catalog |
|--------|----------|------|---------|---------|
| English | English (US) | `en` | ✅ Yes | required |
| Spanish | Español | `es` | No | required |
| French | Français | `fr` | No | may lag behind |
| German | Deutsch | `de` | No | may lag behind |
| Italian | Italiano | `it` | No | may lag behind |
| Portuguese | Português | `pt` | No | may lag behind |

**Default Locale**: `en` (English)

### Required and lagging languages

The core and the templates ship six catalogs: `en`, `es`, `fr`, `de`, `it` and `pt`. **`en` and `es` are required**: every new text is written in both, and the tests fail when `es` lacks a key `en` has. **`fr`, `de`, `it` and `pt` may lag behind**: a key they lack renders its English text (the messages of a locale are merged over English, per key, in the core, the theme and the entity layers, so a page never shows a raw key and next-intl reports no `MISSING_MESSAGE`). A catalog of those four may not hold a key English lacks, or one of another kind.

`pnpm i18n:missing` lists, per locale, the keys English has and the locale lacks (core, templates, plugins and entities), to fill them in batches. Add a folder as an argument to scan only that one, and `--strict` to exit with code 1 when any key is missing.

**Locale Detection Strategy**:
1. **Database User Preference** (authenticated users)
2. **Cookie** (`locale`)
3. **Accept-Language Header** (browser preference)
4. **Default Locale** (`en`)

---

## Key Features

### 1. **Build-Time Translation Registry** ⚡

All translations are indexed at build-time into a static registry, providing:
- **Zero Runtime I/O**: No filesystem reads during request handling
- **Type-Safe Access**: Full TypeScript support for translation keys
- **Instant Loading**: Translations loaded from memory, not disk
- **Build-Time Validation**: Missing keys detected during build

**Performance Impact**:
```text
Runtime Translation Loading:  filesystem I/O at request time
Registry Translation Loading: static loaders, no runtime discovery
```

### 2. **Hierarchical Translation Sources**

Translations merge from multiple sources with clear priority:

```text
Plugin Translations (highest priority)
    ↓
Theme Translations
    ↓
Core Translations (lowest priority)
```

This allows themes and plugins to override core translations while maintaining consistency across the application.

### 3. **Namespace Organization**

Translations are organized into logical namespaces for efficient lazy-loading:

**Core Namespaces (7 total)**:
- `common` - Shared UI elements
- `dashboard` - Dashboard-specific content
- `settings` - User settings and preferences
- `auth` - Authentication flows
- `public` - Public pages and landing
- `validation` - Form validation messages
- `admin` - Superadmin area


### 4. **Component-Level Integration**

Seamless integration with both Server and Client Components:

**Server Components**:
```typescript
import { getTranslations } from 'next-intl/server'

export default async function ServerPage() {
  const t = await getTranslations('common')
  return <h1>{t('welcome')}</h1>
}
```

**Client Components**:
```typescript
'use client'
import { useTranslations } from 'next-intl'

export function ClientComponent() {
  const t = useTranslations('common')
  return <button>{t('buttons.submit')}</button>
}
```

### 5. **Dynamic Value Interpolation**

Rich support for variables, pluralization, and formatting:

```typescript
// Variables
t('mobileNav.greeting', { name: 'John' })
// Output: "Hi, John"

// Pluralization (ICU MessageFormat)
t('items.count', { count: 5 })
// Output: "5 items" or "1 item"

// Date formatting
format.dateTime(new Date(), {
  year: 'numeric',
  month: 'long',
  day: 'numeric'
})
// Output: "November 19, 2025"
```

### 6. **Locale Switching**

User-friendly locale switching with persistence:
- **UI Locale Selector**: Dropdown component for language selection
- **Database Persistence**: Authenticated users' preferences saved
- **Cookie Fallback**: Anonymous users use cookies
- **URL Routing**: Optional locale prefix patterns (`/en/`, `/es/`)

### 7. **Translation Validation**

Built-in utilities prevent runtime errors:

```typescript
import { validateTranslationKey } from '@nextsparkjs/core/lib/i18n-utils'

// Validates key exists before use
const isValid = validateTranslationKey(messages, 'auth.login.title', 'en')
// Returns: true or false, logs warning if missing
```

### 8. **Missing Translation Detection**

Development helpers identify incomplete translations:

```typescript
import { detectMissingTranslations } from '@nextsparkjs/core/lib/i18n-utils'

// Compare English and Spanish translations
const missing = detectMissingTranslations(enMessages, esMessages)
// Returns: ['auth.errors.accountLocked', 'settings.profile.bio']
```

---

## Translation Architecture

### Translation Source Hierarchy

The i18n system loads translations from three primary sources with a clear merge strategy:

#### 1. **Core Translations** (Foundation Layer)

**Location**: `core/messages/{locale}/`

Core translations provide the foundational application strings:
- System messages
- Authentication flows
- Dashboard UI
- Common components
- Validation messages

**Structure**:
```text
core/messages/
├── en/
│   ├── common.json       # Shared UI elements
│   ├── dashboard.json    # Dashboard content
│   ├── settings.json     # User settings
│   ├── auth.json         # Authentication
│   ├── public.json       # Public pages
│   ├── validation.json   # Validation messages
│   └── admin.json      # Superadmin area
└── es/
    ├── common.json
    ├── dashboard.json
    └── ... (same structure)
```

**Loading Strategy**: Dynamic import (approved exception for core namespaces)

#### 2. **Theme Translations** (Customization Layer)

**Location**: `messages/{locale}/` (one directory per locale, a JSON file per namespace and an `index.ts` that exports them). A flat `messages/{locale}.json` file also works, as the `crm` template uses.

Theme translations customize and extend core strings:
- Theme-specific pages
- Custom navigation
- Branded messaging
- Override core strings
- Theme features

**Structure**:
```text
messages/
├── en/
│   ├── common.json
│   ├── navigation.json
│   ├── home.json
│   └── index.ts    # export default { common, navigation, home, ... }
└── es/             # same files in Spanish
```

**Example** (the namespaces below, each in its own file under `messages/en/`):
```json
{
  "navigation": {
    "features": "Features",
    "pricing": "Pricing",
    "support": "Support",
    "docs": "Documentation"
  },
  "home": {
    "hero": {
      "badge": "Next.js 16 + Better Auth + shadcn/ui",
      "title": "Modern NextSpark",
      "description": "Production-ready starter..."
    }
  },
  "buttons": {
    "save": "Save",
    "cancel": "Cancel",
    "delete": "Delete"
  }
}
```

**Loading Strategy**: Auto-generated registry (`loadThemeTranslation()`)

#### 3. **Plugin Translations** (Extension Layer)

**Location**: `plugins/{plugin}/messages/{locale}.json`

Plugin translations add feature-specific strings:
- Plugin-specific UI
- Feature descriptions
- Plugin settings
- Override theme/core strings

**Structure**:
```text
plugins/ai/messages/
├── en.json     # AI plugin English
└── es.json     # AI plugin Spanish

plugins/billing/messages/
├── en.json     # Billing plugin English
└── es.json     # Billing plugin Spanish
```

**Loading Strategy**: Auto-generated registry (merged with theme/core)

### Merge Priority

When the same translation key exists in multiple sources:

```typescript
// Priority order (highest to lowest):
1. Plugin translations    (most specific)
2. Theme translations     (customization)
3. Core translations      (fallback)

// Example:
// core/messages/en/common.json
{ "buttons": { "submit": "Submit" } }

// messages/en.json
{ "buttons": { "submit": "Send" } }

// Result when accessed:
t('buttons.submit') // Returns: "Send" (theme overrides core)
```

### Translation Registry System

**Auto-Generated Registry**: `.nextspark/registries/translation-registry.ts`

The translation registry is generated by `packages/core/scripts/build/registry.mjs` and provides:

**Key Components**:
```typescript
// Translation loader type (lazy-loaded)
type TranslationLoader = () => Promise<Record<string, unknown>>

// Registry structure
export const TRANSLATION_REGISTRY: Record<SupportedLocale, TranslationLoader> = {
  en: () => import('./en').then(m => m.default),
  es: () => import('./es').then(m => m.default)
}

// Theme translation loader
export async function loadThemeTranslation(
  themeName: string,
  locale: SupportedLocale
): Promise<Record<string, unknown>> {
  // Auto-generated function per theme
}
```

**Registry Benefits**:
- ✅ **Type Safety**: Full TypeScript inference
- ✅ **Zero Runtime I/O**: No filesystem operations
- ✅ **Build-Time Validation**: Missing files detected during build
- ✅ **Lazy Loading**: Translations loaded per locale only when needed
- ✅ **Memory Efficient**: Only active locale loaded in memory

---

## i18n Configuration

The i18n system is configured through a central config object:

**Location**: `core/lib/config/i18n.config.ts`

```typescript
export const I18N_CONFIG = {
  // Supported locales
  supportedLocales: ['en', 'es'] as const,

  // Default locale (fallback)
  defaultLocale: 'en' as const,

  // Locale detection strategy priority
  localeDetection: {
    cookie: 'locale',
    header: 'accept-language',
    userPreference: true  // Check database for authenticated users
  },

  // Core namespace definitions
  namespaces: [
    'common',
    'dashboard',
    'settings',
    'auth',
    'public',
    'validation',
    'admin'
  ] as const,

  // Performance thresholds
  performance: {
    maxInitialLoadTime: 100,  // ms
    maxNamespaceLoadTime: 50  // ms
  }
}

export type SupportedLocale = typeof I18N_CONFIG.supportedLocales[number]
export type TranslationNamespace = typeof I18N_CONFIG.namespaces[number]
```

### next-intl Integration

The system integrates with next-intl through `i18n.ts`:

**Location**: `core/lib/translations/i18n-integration.ts`

```typescript
import { getRequestConfig } from 'next-intl/server'
import { loadAllI18nTranslations } from './i18n-integration'

export default getRequestConfig(async ({ locale }) => {
  // Load all translations for the locale
  const messages = await loadAllI18nTranslations(locale as SupportedLocale)

  return {
    messages,
    timeZone: 'UTC',
    now: new Date()
  }
})
```

**Translation Loader** (`loadAllI18nTranslations`):
```typescript
export async function loadAllI18nTranslations(
  locale: SupportedLocale
): Promise<Record<string, unknown>> {
  // 1. Load core translations (namespaced)
  const coreTranslations = await loadCoreTranslations(locale)

  // 2. Load theme translations
  const themeTranslations = await loadThemeTranslations(locale)

  // 3. Load plugin translations
  const pluginTranslations = await loadPluginTranslations(locale)

  // 4. Merge with priority: plugin > theme > core
  return {
    ...coreTranslations,
    ...themeTranslations,
    ...pluginTranslations
  }
}
```

---

## Translation Key Standards

### Naming Conventions

Translation keys follow a strict hierarchical structure:

**Rules**:
- ✅ **Hierarchical**: Group related translations using dot notation
- ✅ **Descriptive**: Clear purpose from key name alone
- ✅ **Consistent**: Same pattern across all locales
- ✅ **No Abbreviations**: Use full words only
- ✅ **camelCase**: Follow JavaScript naming conventions

**Examples**:

```json
{
  "auth": {
    "login": {
      "title": "Sign In",
      "emailLabel": "Email Address",
      "passwordLabel": "Password",
      "submitButton": "Sign In",
      "forgotPassword": "Forgot password?",
      "errors": {
        "invalidCredentials": "Invalid email or password",
        "accountLocked": "Account temporarily locked",
        "emailNotVerified": "Please verify your email address"
      }
    },
    "signup": {
      "title": "Create Account",
      "emailLabel": "Email Address",
      "passwordLabel": "Password",
      "confirmPasswordLabel": "Confirm Password"
    }
  }
}
```

**Anti-Patterns** (❌ Avoid):
```json
{
  // ❌ Flat structure
  "login_title": "Sign In",
  "login_email": "Email",

  // ❌ Unclear abbreviations
  "auth_pwd": "Password",
  "usr_prof": "User Profile",

  // ❌ Inconsistent casing
  "login_Title": "Sign In",
  "LoginButton": "Sign In",

  // ❌ Redundant nesting
  "auth": {
    "auth": {
      "login": "Sign In"
    }
  }
}
```

### Key Structure Patterns

**Feature-Based Organization**:
```json
{
  "[feature]": {
    "[component]": {
      "[element]": "Translation",
      "errors": {
        "[errorType]": "Error message"
      },
      "success": {
        "[successType]": "Success message"
      }
    }
  }
}
```

**Example - User Profile**:
```json
{
  "profile": {
    "header": {
      "title": "User Profile",
      "subtitle": "Manage your account information"
    },
    "form": {
      "nameLabel": "Full Name",
      "namePlaceholder": "Enter your full name",
      "emailLabel": "Email Address",
      "bioLabel": "Biography",
      "bioPlaceholder": "Tell us about yourself"
    },
    "actions": {
      "save": "Save Changes",
      "cancel": "Cancel",
      "deleteAccount": "Delete Account"
    },
    "success": {
      "updated": "Profile updated successfully",
      "deleted": "Account deleted successfully"
    },
    "errors": {
      "updateFailed": "Failed to update profile",
      "invalidEmail": "Please enter a valid email address",
      "nameTooShort": "Name must be at least 2 characters"
    }
  }
}
```

---

## Usage Patterns

### Server Components

Server components use `getTranslations` for async translation access:

```typescript
import { getTranslations } from 'next-intl/server'

export default async function ProfilePage() {
  const t = await getTranslations('profile')

  return (
    <div>
      <h1>{t('header.title')}</h1>
      <p>{t('header.subtitle')}</p>

      <form>
        <label>{t('form.nameLabel')}</label>
        <input placeholder={t('form.namePlaceholder')} />

        <button type="submit">{t('actions.save')}</button>
      </form>
    </div>
  )
}
```

**Multiple Namespaces**:
```typescript
export default async function DashboardPage() {
  const tCommon = await getTranslations('common')
  const tDashboard = await getTranslations('dashboard')

  return (
    <div>
      <h1>{tDashboard('welcome')}</h1>
      <button>{tCommon('buttons.save')}</button>
    </div>
  )
}
```

### Client Components

Client components use `useTranslations` hook:

```typescript
'use client'

import { useTranslations } from 'next-intl'

export function ProfileForm() {
  const t = useTranslations('profile.form')
  const tActions = useTranslations('profile.actions')

  return (
    <form>
      <label>{t('nameLabel')}</label>
      <input placeholder={t('namePlaceholder')} />

      <button type="submit">{tActions('save')}</button>
      <button type="button">{tActions('cancel')}</button>
    </form>
  )
}
```

### API Routes

API routes can access translations for error messages:

```typescript
import { getTranslations } from 'next-intl/server'

export async function POST(request: Request) {
  const locale = request.headers.get('accept-language')?.split(',')[0] || 'en'
  const t = await getTranslations({ locale, namespace: 'validation' })

  // Validation logic
  if (!email) {
    return Response.json(
      { error: t('emailRequired') },
      { status: 400 }
    )
  }

  // ...
}
```

### Dynamic Values

Translations support variable interpolation:

```typescript
// Translation file
{
  "welcome": "Welcome, {name}!",
  "itemsCount": "You have {count} {count, plural, one {item} other {items}}"
}

// Component
const t = useTranslations('common')

// Simple variable
<p>{t('welcome', { name: 'John' })}</p>
// Output: "Welcome, John!"

// Pluralization
<p>{t('itemsCount', { count: 1 })}</p>
// Output: "You have 1 item"

<p>{t('itemsCount', { count: 5 })}</p>
// Output: "You have 5 items"
```

---

## Performance Characteristics

### Translation Loading Performance

**Registry-Based Loading**: each locale and namespace is a static loader; only the requested locale is imported.

**Traditional Runtime Loading** (for comparison): the locale files are found and read from disk at request time.

**Performance**: static registry, no runtime discovery

### Bundle Size Impact

Only the requested locale and the namespaces a route lists are downloaded. The repository does not measure the size of the message files, so none is quoted; check `dist`/`.next` output or your bundle analyzer.

### Memory Footprint

**Active Locale Only**:
- Only the active locale is loaded in memory
- Switching locales releases previous locale from memory
- Lazy namespace loading reduces initial footprint

**Optimization Strategies**:
- Route-based namespace loading (only load needed namespaces)
- Lazy loading for less-used namespaces
- Client-side caching with service workers
- CDN caching for static translations

---

## Zero Runtime I/O Policy

The i18n system follows the project's zero runtime I/O philosophy:

### Allowed Patterns

✅ **Build-Time Registry Access**:
```typescript
// CORRECT - Using auto-generated registry
import { loadThemeTranslation } from '@nextsparkjs/registries/translation-registry'

const translations = await loadThemeTranslation('starter', 'en')
```

✅ **Core Namespace Dynamic Import** (approved exception):
```typescript
// CORRECT - Core namespaces use dynamic import (approved exception)
const messages = await import(`./messages/en/common.json`)
```

✅ **next-intl Hooks**:
```typescript
// CORRECT - Framework hooks
const t = useTranslations('common')
const t = await getTranslations('auth')
```

### Prohibited Patterns

❌ **Runtime String Interpolation**:
```typescript
// WRONG - Runtime path resolution
const messages = await import(`@/messages/${locale}.json`)
```

❌ **Direct Content Imports**:
```typescript
// WRONG - Direct import from contents
import themeMessages from '@/messages/en.json'
```

❌ **Filesystem Operations**:
```typescript
// WRONG - Runtime filesystem reads
const messages = JSON.parse(
  fs.readFileSync(`./messages/${locale}.json`, 'utf-8')
)
```

### Enforcement

**Build-Time Validation:** The registry build validates translation inputs. The monorepo does not currently expose a root package script for the broader dynamic-import policy.

**CI/CD Pipeline**:
```bash
# Build process includes translation validation
pnpm build

# Checks:
# - All translation keys exist in all locales
# - No missing translation files
# - Registry generation successful
# - Type safety validation
```

---

## Development Workflow

### Adding New Translations

**1. Add to Core Translations** (application-wide):
```bash
# Create or edit namespace file
core/messages/en/[namespace].json
core/messages/es/[namespace].json
```

**2. Add to Theme Translations** (theme-specific):
```bash
# Edit theme translation file
messages/en.json
messages/es.json
```

**3. Add to Plugin Translations** (plugin-specific):
```bash
# Create or edit plugin translations
plugins/[plugin]/messages/en.json
plugins/[plugin]/messages/es.json
```

**4. Rebuild Registry**:
```bash
# Regenerate translation registry
cd apps/dev && node ../../packages/cli/dist/cli.js prepare

# Or watch mode during development
cd apps/dev && node ../../packages/cli/dist/cli.js prepare --watch
```

### Translation Validation

**Check for Missing Keys**:
```typescript
import { detectMissingTranslations } from '@nextsparkjs/core/lib/i18n-utils'

const enMessages = await import('./messages/en/common.json')
const esMessages = await import('./messages/es/common.json')

const missing = detectMissingTranslations(enMessages, esMessages)
console.log('Missing ES translations:', missing)
// Output: ['buttons.newFeature', 'auth.login.twoFactor']
```

**Validate Key Existence**:
```typescript
import { validateTranslationKey } from '@nextsparkjs/core/lib/i18n-utils'

const messages = await import('./messages/en/common.json')

// Check if key exists before using
if (!validateTranslationKey(messages, 'auth.login.title', 'en')) {
  console.error('Translation key missing!')
}
```

### Testing Translations

**Unit Tests**:
```typescript
import { renderWithTranslations } from '@/test/utils'

test('renders translated button', () => {
  const { getByText } = renderWithTranslations(
    <Button label="buttons.save" />,
    { locale: 'en' }
  )

  expect(getByText('Save')).toBeInTheDocument()
})
```

**E2E Tests** (Cypress):
```typescript
describe('Locale Switching', () => {
  it('switches language to Spanish', () => {
    cy.visit('/')
    cy.get('[data-cy="locale-selector"]').click()
    cy.get('[data-cy="locale-es"]').click()

    cy.get('h1').should('contain', 'Bienvenido')
  })
})
```

---

## Next Steps

Now that you understand the i18n system architecture and key features, explore specific implementation details:

- **[Setup and Configuration](./02-setup-and-configuration.md)** - Configure next-intl, locale detection, and middleware
- **[Translation Keys](./03-translation-keys.md)** - Naming conventions, validation, and best practices
- **[Translation Sources](./04-translation-sources.md)** - Core, theme, entity, and plugin translation management
- **[Translation Registry](./05-translation-registry.md)** - Build-time registry, performance optimization, and access patterns
- **[Locale Switching](./06-locale-switching.md)** - Implement locale selector, persistence, and routing
- **[Advanced Patterns](./07-advanced-patterns.md)** - Pluralization, formatting, RTL support, and lazy loading
- **[Testing Translations](./08-testing-translations.md)** - Testing strategies, validation, and CI/CD integration

---

**Last Updated**: 2025-11-19
**Version**: 1.0.0
**Status**: Complete
