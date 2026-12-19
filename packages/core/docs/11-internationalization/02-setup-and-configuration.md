# Setup and Configuration

> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.

## Introduction

The internationalization (i18n) setup in NextSpark is built on **next-intl** v4.3.4 with a sophisticated configuration system that supports locale detection, namespace optimization, and build-time registry integration. This document covers everything you need to know to configure, customize, and extend the i18n system.

The configuration architecture follows a layered approach: core defaults can be overridden by theme-specific settings, providing flexibility while maintaining sensible defaults out of the box.

---

## Core Configuration Structure

### I18N_CONFIG Object

The i18n system is configured through a central configuration object located in `core/lib/config/app.config.ts`:

**Location**: `core/lib/config/app.config.ts`

```typescript
export const DEFAULT_APP_CONFIG: AppConfig = {
  i18n: {
    /**
     * Supported locales for your project
     * Add/remove locales as needed
     */
    supportedLocales: ['en', 'es'],

    /**
     * Default fallback locale
     */
    defaultLocale: 'en',

    /**
     * Cookie settings for locale persistence
     */
    cookie: {
      name: 'locale',
      maxAge: 365 * 24 * 60 * 60 * 1000, // 1 year
      httpOnly: false,
      secure: 'auto',
      sameSite: 'lax',
      path: '/',
    },

    /**
     * Translation namespaces for your project
     * Add/remove namespaces based on your app structure
     */
    namespaces: [
      'common',      // Shared UI elements, buttons, navigation
      'dashboard',   // Dashboard-specific content
      'settings',    // Settings pages
      'auth',        // Authentication flows
      'public',      // Public pages (home, pricing, etc.)
      'validation'   // Form validation messages
    ],

    /**
     * Performance optimizations
     */
    performance: {
      preloadCriticalNamespaces: ['common', 'dashboard'],
    }
  }
}
```

**Access Configuration**:
```typescript
// Import merged configuration (includes theme overrides)
import { I18N_CONFIG, type SupportedLocale } from '@nextsparkjs/core/lib/config'

// Use in your code
const defaultLocale = I18N_CONFIG.defaultLocale // 'en'
const supported = I18N_CONFIG.supportedLocales // ['en', 'es']
```

---

## Configuration Properties

### Supported Locales

**Property**: `supportedLocales`
**Type**: `readonly string[]`
**Default**: `['en', 'es']`

Defines which locales your application supports. Add or remove locales based on your requirements:

```typescript
// Example: Adding French and German
supportedLocales: ['en', 'es', 'fr', 'de']
```

**Important**: When adding a new locale:
1. Add the locale code to `supportedLocales`
2. Create translation files for the locale:
   - `core/messages/{locale}/` - Core namespaces
   - `messages/{locale}/` - Project translations (a JSON file per namespace and an `index.ts`; a flat `messages/{locale}.json` also works)
3. Rebuild the registry: `cd apps/dev && node ../../packages/cli/dist/cli.js prepare`

### Default Locale

**Property**: `defaultLocale`
**Type**: `string`
**Default**: `'en'`

The fallback locale used when:
- Locale detection fails
- User's preferred locale is not supported
- No locale preference is set

```typescript
defaultLocale: 'en'
```

**Best Practice**: Always use a locale with complete translations as the default.

### Cookie Configuration

**Property**: `cookie`
**Type**: `object`

Cookie settings for persisting user locale preference:

```typescript
cookie: {
  name: 'locale',                         // Cookie name
  maxAge: 365 * 24 * 60 * 60 * 1000,     // 1 year in milliseconds
  httpOnly: false,                        // Not applied: the cookie is always readable
  secure: 'auto',                         // HTTPS only in production
  sameSite: 'lax',                        // CSRF protection
  path: '/',                              // Cookie available on all paths
}
```

**Cookie Properties**:

| Property | Type | Description |
|----------|------|-------------|
| `name` | string | Cookie identifier (default: `'locale'`) |
| `maxAge` | number | Cookie lifetime in milliseconds |
| `httpOnly` | boolean | Not applied: the locale cookie is always written readable, because client code rewrites it (a language switch, a sign-in, the account's language) |
| `secure` | 'auto' \| boolean | Require HTTPS (auto enables in production only) |
| `sameSite` | 'strict' \| 'lax' \| 'none' | CSRF protection level |
| `path` | string | Cookie scope (default: `'/'`) |

### Translation Namespaces

**Property**: `namespaces`
**Type**: `readonly string[]`
**Default**: `['common', 'dashboard', 'settings', 'auth', 'public', 'validation']`

Namespaces organize translations into logical groups for efficient lazy-loading:

```typescript
namespaces: [
  'common',      // Shared UI: buttons, navigation, common labels
  'dashboard',   // Dashboard-specific content
  'settings',    // User settings pages
  'auth',        // Authentication flows (login, signup, etc.)
  'public',      // Public pages (landing, pricing, docs)
  'validation'   // Form validation messages
]
```

**Adding a New Namespace**:

1. **Update Configuration**:
```typescript
// core/lib/config/app.config.ts
namespaces: [
  'common',
  'dashboard',
  'billing',  // NEW NAMESPACE
  // ...
]
```

2. **Create Translation Files**:
```bash
# English
core/messages/en/billing.json

# Spanish
core/messages/es/billing.json
```

3. **Add Translations**:
```json
// core/messages/en/billing.json
{
  "subscription": {
    "title": "Subscription",
    "currentPlan": "Current Plan",
    "upgrade": "Upgrade Plan"
  },
  "invoices": {
    "title": "Invoices",
    "download": "Download Invoice"
  }
}
```

4. **Use in Components**:
```typescript
import { useTranslations } from 'next-intl'

export function BillingPage() {
  const t = useTranslations('billing')
  return <h1>{t('subscription.title')}</h1>
}
```

### Performance Configuration

**Property**: `performance`
**Type**: `object`

Optimization settings for translation loading:

```typescript
performance: {
  preloadCriticalNamespaces: ['common', 'dashboard'],
}
```

**Preload Critical Namespaces**:
Namespaces listed here are loaded immediately on app initialization, avoiding lazy-load delays for frequently used translations.

**Recommendation**: Only preload namespaces used on every page (typically `common` and initial route namespace).

---

## next-intl Integration

### Request Configuration

The i18n system integrates with next-intl through `core/i18n.ts`:

**Location**: `core/i18n.ts`

```typescript
import { getRequestConfig } from 'next-intl/server'
import { I18N_CONFIG } from './lib/config'
import { loadMergedTranslations } from './lib/translations/registry'
import { getUserLocale } from './lib/locale'

export default getRequestConfig(async ({ locale: requestedLocale }) => {
  // getMessages({ locale }) and the root layout pass the locale they resolved
  const locale = I18N_CONFIG.supportedLocales.includes(requestedLocale)
    ? requestedLocale
    : await getUserLocale()

  // Core → theme → entity translations for the locale
  const messages = await loadMergedTranslations(locale)

  return { locale, messages }
})
```

**How It Works**:

1. **Locale**: Uses the locale the caller passes, or `getUserLocale()`. The config reads nothing from the request itself (no `headers()`), so it never makes a page dynamic on its own.
2. **Translation Loading**: Loads the merged translations (core + theme + entities) for the locale
3. **next-intl Configuration**: Returns locale and messages to next-intl

The merged result is cached for the life of the process in production only. In development it is merged again on every call, so an edited message file shows up on the next request (the bundler re-evaluates the changed file) without restarting the server.

### next.config.js Configuration

next-intl requires configuration in your Next.js config:

**Location**: `next.config.js` or `next.config.ts`

```typescript
import createNextIntlPlugin from 'next-intl/plugin'

const withNextIntl = createNextIntlPlugin('./core/i18n.ts')

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Your Next.js config...
}

export default withNextIntl(nextConfig)
```

**Plugin Path**: Points to `core/i18n.ts` where the request configuration is defined.

---

## Locale Detection Strategy

`getUserLocale()` (`core/lib/locale.ts`) resolves the locale once per request (React `cache()`), in this order:

```text
0. Fixed locale → defaultLocale, without reading the request
1. Locale cookie
2. Signed-in user's language (session, only with a session cookie)
3. Accept-Language header
4. Default locale
```

#### 0. Fixed Locale

**When**: `supportedLocales` has a single entry, or `app.config.ts` sets `i18n.localeDetection: false`.
**Effect**: Every page renders `defaultLocale`, and nothing is read from the request, so pages can be prerendered.

#### 1. Locale Cookie

**Source**: Cookie named `locale` (configurable via `I18N_CONFIG.cookie.name`)
**Scope**: Anonymous and authenticated users
**Persistence**: 1 year (configurable via `I18N_CONFIG.cookie.maxAge`)

It is written when the language changes in the profile, when a user signs in with email or a one-time code, and by `<SessionCookieRefresher />` when the account's language changed elsewhere (see [Locale Switching](./06-locale-switching.md)).

```text
Name:     locale
Value:    es
MaxAge:   31536000000 (1 year)
Path:     /
SameSite: lax
Secure:   true (production only)
```

#### 2. Signed-in User's Language

**Source**: `session.user.language` (a Better Auth user field, stored in `users.language`)
**When Used**: No locale cookie, and the request carries a Better Auth session cookie (`better-auth.session_token`, `__Secure-` prefixed over HTTPS). A request without one reads no session at all.

#### 3. Accept-Language Header

**Source**: Browser `Accept-Language` HTTP header
**Matching**: Ranges are ranked by quality, then order; a full tag (`pt-BR`) matches before its language (`pt`).

```text
Accept-Language: fr;q=0.9, es-AR, es;q=0.8
→ es (es-AR has the highest quality; es-AR is not supported, es is)
```

#### 4. Default Locale Fallback

**Source**: `I18N_CONFIG.defaultLocale`
**When Used**: Nothing above matched, or there is no request (static generation).

### `i18n.detectionStrategy`

Which sources may pick the locale. It is an array in `app.config.ts`; unset, all of them are on and nothing changes.

| Value | Source |
|---|---|
| `'cookie'` | The locale cookie (1) |
| `'user_database'` | The signed-in user's language (2) |
| `'header'` | The `Accept-Language` header (3) |
| `'default'` | `defaultLocale` (4); always the last resort, listing it is optional |

The list only turns sources on: the order above is fixed, whatever order the array has. Which source wins:

- **Before sign-in** (no session cookie): the locale cookie, else `Accept-Language`, else `defaultLocale`.
- **After sign-in**: the locale cookie (it is kept in line with the account's language), else the user's language, else `Accept-Language`, else `defaultLocale`.

A product whose audience speaks one language leaves `'header'` out, so the sign-in and sign-up screens render `defaultLocale` even when the device asks for another language, while a stored choice (cookie or account language) still wins:

```typescript
i18n: { defaultLocale: 'es', detectionStrategy: ['cookie', 'user_database', 'default'] }
```

With none of `'cookie'`, `'user_database'` and `'header'` (for example `['default']`) the locale is fixed, as with `localeDetection: false`: every page renders `defaultLocale` and the request is not read.

Only an array counts: any other value is ignored (every source stays on) and warns in development, as does a name that is not a source.

**Prerendered pages.** With `cacheComponents: true` (the starter's default) the root layout is the static one: public pages such as `/login` are prerendered with `<html lang>` and their messages set to `defaultLocale`, so no per-request detection runs there and the strategy does not apply to them. It applies to the dynamic root layout (`cacheComponents: false`), to the dashboard and superadmin areas, and to pages that already read the request. The next section is how to get the request's language on `/login` and the public pages.

### The language of the prerendered pages (Cache Components)

With Cache Components the `(auth)` and `(public)` route groups provide the messages of `defaultLocale`, fixed when the app is built. Their pages are prerendered, a CDN can serve them, and every visitor reads them in the default language, whatever the device asks for. A product with several `supportedLocales` has four ways to decide this, from the cheapest to the most expensive.

**1. Leave it as it is.** Nothing to configure. Right for a product whose sign-in and landing pages are in one language, with the translated experience behind the sign-in.

**2. Fix the language: `detectionStrategy: ['default']`.** The app renders `defaultLocale` for every request and reads nothing from it, in the dashboard too. Every page stays prerendered. Cost: no visitor gets another language.

**3. `i18n.requestLocale`: the request's language on a route group.**

```typescript
// config/app.config.ts
export const APP_CONFIG_OVERRIDES = {
  i18n: {
    supportedLocales: ['en', 'es', 'fr'],
    defaultLocale: 'en',
    requestLocale: { auth: true, public: false },
  },
}
```

| Setting | Effect |
|---|---|
| unset, or `false` | The group keeps the messages of `defaultLocale`; its pages are prerendered, exactly as without the setting |
| `auth: true` | `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email` and the other pages of `(auth)` render in the request's language |
| `public: true` | The home page, the public docs, the blog and the rest of `(public)` render in the request's language, navbar and footer included |

Each group is set on its own. The language is the one `detectionStrategy` allows, in the usual order (cookie, the signed-in user's language, `Accept-Language`, `defaultLocale`); a visitor with no session cookie causes no database read.

What it costs:

- The pages of the group stop being fully prerendered. The build marks them `◐` (partial prerender): the group's layout and page are produced on each request, so the HTML served at once is only the root shell, and the rest is streamed in. The route's JavaScript does not grow in a way you can measure (a few bytes in the starter), but the content is no longer a static file, so a CDN cannot answer it by itself.
- For `public`, that includes pages whose content comes from a database or a CMS: they are rendered on each request. A product that wants its public pages static, or served by a CDN, leaves `public` off and sets `auth` only.
- `<html lang>` in the served HTML stays `defaultLocale` (it is part of the static root layout). The group's content is wrapped in an element with the request's `lang`, and once the page hydrates `<html lang>` is set to the request's language as well; screen readers and spell checkers follow both. The page's URL is the same in every language, so this is not multilingual SEO.
- The server components of the `(public)` pages must read the same language as the layout. Use `getPublicTranslations('namespace')` from `@nextsparkjs/core/lib/i18n/public-translations` instead of `getTranslations`: it follows the setting, so a page never shows the navbar in one language and its body in another. The starter's home page and core's public docs page use it.
- The same goes for the server side of the `(auth)` pages: their `<title>` and description (`generateMetadata`) and the line of the default auth layout read the `auth` messages in the language the group renders in (core's internal `getAuthTranslations`, the counterpart of `getPublicTranslations`). With `auth` off they are in `defaultLocale` and read nothing from the request, so the pages stay prerendered.
- The invitation page (`/accept-invite/<token>`) is the one page of `(auth)` that renders per request even with `auth` off, in the language of the cookie, the signed-in user's or `Accept-Language`. Its line under the card follows it, with no request read by the layout: with two or more languages, core's default `(auth)` layout carries the line in every language of `supportedLocales` and CSS shows the one that matches `<html lang>`, which the invitation page sets to its own language once it hydrates. So the line **changes when the page hydrates**, and a visitor with JavaScript off, or before it runs, sees the default language's; the other lines are `display: none`, so a screen reader reads one. The other pages of the group keep `<html lang>` at the default language and show the default's line. With one language, or with `auth` on, the layout has one line (in the request's language with `auth` on). A language with no catalog of its own shows its base language's line (`pt` for `pt-BR`) or else the English one, as the rest of the page does. Under a CSP without `'unsafe-inline'` in `style-src` the line stays in the default language. The header (the app's name and description) is not translated. A project with its own `(auth)/layout.tsx` renders none of this: its footer is its own.

The setting has no effect when the locale is fixed (one supported locale, `localeDetection: false`, or no detection source): there is no language to read, so the pages stay prerendered, and development builds say so. It is read from `config/app.config.ts` as text when the registries are generated, like `providers.scope`, so write it as the literal `requestLocale: { auth: true }`; a value that is not `true` or `false`, or a group other than `auth` and `public`, stops the generation with an error, and so do a spread and a quoted key inside the braces; a variable (`requestLocale: shared`) is not read, the group stays off, and development warns that the merged config and the registry disagree. `true as const` is accepted, and the setting is looked for inside the `i18n` block. It applies to Cache Components; the dynamic root layout (`cacheComponents: false`) already renders the request's language everywhere.

A good rule: a SaaS whose sign-in and landing pages are read by visitors in several languages turns `auth` (and probably `public`) on, and pays the per-request render; a static landing page, or a site whose content comes from a database and sits behind a CDN, keeps `public` off.

**4. Your own layout for one group.** A project that overrides `(auth)/layout.tsx` (or `(public)/layout.tsx`) can provide the request's messages itself, for one route or one part of a page, and leave the rest prerendered. Core still wraps the override with the default-language messages; the override puts its own provider inside, behind `Suspense`:

```tsx
// templates/(auth)/layout.tsx
import { Suspense, type ReactNode } from 'react'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'

async function RequestMessages({ children }: { children: ReactNode }) {
  return <NextIntlClientProvider messages={await getMessages()}>{children}</NextIntlClientProvider>
}

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <RequestMessages>{children}</RequestMessages>
    </Suspense>
  )
}
```

Cost: the same per-request render as the setting, for the whole subtree you wrap, and the code is yours to keep in step with the namespaces the group needs (pass only those, as `selectMessages` does in core, or the page ships every message).

**URLs with a language prefix (`/es/login`) are not supported.** Putting the language in the URL means moving the whole public tree under a `[locale]` segment: the project's public entity routes (`/[slug]`, `/[entity]`) collide with a dynamic first segment, every link written by hand and every address in an email or an OAuth callback changes, and so do the proxy's redirects and the sitemap. It would also be a new URL for every page of an existing project. The root layout would still need a different structure to set `<html lang>` per language. For that reason it is not offered as a setting; a product that needs one URL per language for search engines has to build that routing itself.

### Setting User Locale

**Function**: `setUserLocale(locale: string)`
**Location**: `core/lib/locale.ts`

Sets the locale cookie with proper configuration:

```typescript
import { setUserLocale } from '@nextsparkjs/core/lib/locale'

// Set locale to Spanish
await setUserLocale('es')

// Cookie is automatically set with configuration:
// - Name: 'locale'
// - Value: 'es'
// - Expires: 1 year from now
// - Secure: auto (based on environment)
// - SameSite: 'lax'
```

**Validation**:
```typescript
// Throws error if locale not supported
await setUserLocale('fr') // Error: Unsupported locale: fr
```

**Use Case**: Locale selector component
```typescript
export function LocaleSelector() {
  const handleLocaleChange = async (newLocale: string) => {
    await setUserLocale(newLocale)
    window.location.reload() // Reload to apply new locale
  }

  return (
    <select onChange={(e) => handleLocaleChange(e.target.value)}>
      <option value="en">English</option>
      <option value="es">Español</option>
    </select>
  )
}
```

---

## Namespace groups

The request config always loads the complete merged catalog (core → theme →
entities). This is deliberate: server components can continue to call
`getTranslations` for any namespace. Generated layouts only serialize the
namespaces used by their **client** subtree:

- the root layout: the shared `permissions` namespace used by `QueryProvider`;
- `(auth)` also carries `permissions`, for the `QueryProvider` a project's auth page gets by wrapping its layout in `GroupProviders` when `providers.scope` is `'groups'`;
- `(public)`, `(auth)`, `dashboard`, `superadmin` and `devtools`: their own
  group from `NAMESPACE_GROUPS` in `core/lib/i18n/client-messages`;
- the generated host's per-entity route groups use the same layouts, so they
  retain the same boundary.

Dashboard also adds every generated entity-registry namespace (and configured
mobile-navigation key namespace); superadmin adds the namespace of each
configured user-role display key.

What each area's client components receive:

| Area | Core namespaces (`NAMESPACE_GROUPS`) | Added from the project |
|---|---|---|
| `(auth)` | `auth`, `common`, `permissions`, `validation` | `i18n.clientNamespaces.auth` |
| `(public)` | `auth`, `blog`, `common`, `docs`, `footer`, `home`, `navigation`, `permissions`, `public`, `validation` | `i18n.clientNamespaces.public` |
| `dashboard` | its group (settings, billing, entities, media, teams, ...) | every entity, the mobile navigation keys' namespaces, `i18n.clientNamespaces.dashboard` |
| `superadmin` | its group | the role display keys' namespaces, `i18n.clientNamespaces.superadmin` |
| `devtools` | `common`, `dev`, `devtools`, `permissions` | `i18n.clientNamespaces.devtools` |

### A project namespace in an area: `i18n.clientNamespaces`

A client component of the project that renders in an area and reads a namespace
of its own (a custom sign-in form under `(auth)`, a landing section under
`(public)`) needs that namespace in the area's messages. List it for the area in
`config/app.config.ts`:

```typescript
// config/app.config.ts
export const APP_CONFIG_OVERRIDES = {
  i18n: {
    clientNamespaces: {
      auth: ['signIn'],      // messages/<locale>/signIn.json, read by a component under (auth)
      public: ['landing'],
    },
  },
}
```

- Only the areas listed carry the extra messages; the rest of the app ships none of them.
- The `(auth)` and `(public)` pages stay prerendered: without `i18n.requestLocale` their messages are the
  default locale's, built with the app (core and project messages; a plugin's namespace is not among them), and
  the setting filters them the same way. With `requestLocale` on, the group gets the request's messages, filtered
  the same way.
- Server components need nothing: they read every namespace already.

A namespace an area lacks renders its keys (`signIn.title`). Each area checks it: the
first key of a missing namespace logs a warning that names the key, the area and the
setting to add, once per namespace:

```
[nextspark i18n] "signIn.title" renders as its key in the auth area: its client messages have no "signIn" namespace. List it in i18n.clientNamespaces.auth (config/app.config.ts), and check that the project's messages define it.
```

It is logged in development (the terminal and the browser console) and on the
server in production. A page `next build` prerenders (the `(auth)` and `(public)`
pages without `requestLocale`) prints it in the build output, so the problem shows
up before deploying; a page rendered per request logs it on its first request. A
key missing inside a namespace the area has (a catalog without it, or a project
layout that extends the group with a namespace that lacks it) logs a warning that
says the key, not the namespace, is missing, and in which locale. The browser of a
production build does not warn.

`getPageNamespaces(pathname)` remains available for code that needs the
route-to-group lookup, but layouts do not inspect headers or a pathname to
choose messages. That keeps routes prerenderable.

The root layout loads Geist and Geist Mono from files shipped in core
(`styles/fonts/`, declared in `styles/fonts.css`, which `styles/utilities.css`
imports), so `next build` makes no request to Google Fonts and works offline,
and the `@font-face` rules sit in the project's main stylesheet instead of a
second one from `next/font` (#560). The layout does not preload the two files (#575): a page downloads one only when its CSS uses the face. The CSS variables are `--font-geist-sans` and `--font-geist-mono`. The
layout has no option to turn the fonts off: a project that wants its own
typeface sets its own `font-family` (or overrides the variables) in its
`globals.css`, and the Geist files are then simply not used by the page.

### Project template namespace for one route only

`i18n.clientNamespaces` adds a namespace to a whole area. When only one
project-owned template needs it, a server layout next to that template can
extend the group for its subtree instead. This makes the extra browser payload
visible in the template diff while leaving the rest of the area small. The
layout reads the request (`getMessages`), so under `(auth)` or `(public)` with
Cache Components it turns that subtree to a per-request render; the setting does
not:

```tsx
// templates/(public)/blog/layout.tsx
import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import { selectMessages } from '@nextsparkjs/core/lib/i18n/client-messages'

export default async function BlogLayout({children}: {children: React.ReactNode}) {
  const messages = await getMessages()
  return (
    <NextIntlClientProvider messages={selectMessages(messages, 'public', ['customBlog'])}>
      {children}
    </NextIntlClientProvider>
  )
}
```

A nested provider replaces the messages of the layout above it. Under the
dashboard that includes the entities' namespaces and the navigation ones, which
core builds from the generated registry and the app config. Build the list the
same way, with the group's own extras added:

```tsx
// templates/dashboard/reports/layout.tsx
import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config/config-client'
import { getConfiguredClientNamespaces, selectMessages } from '@nextsparkjs/core/lib/i18n/client-messages'
import { ENTITY_REGISTRY } from '@nextsparkjs/registries/entity-registry'

export default async function ReportsLayout({children}: {children: React.ReactNode}) {
  const messages = await getMessages()
  const { dashboard } = getConfiguredClientNamespaces({ entityRegistry: ENTITY_REGISTRY, appConfig: APP_CONFIG_MERGED })
  return (
    <NextIntlClientProvider messages={selectMessages(messages, 'dashboard', ['reports', ...dashboard])}>
      {children}
    </NextIntlClientProvider>
  )
}
```

Without `...dashboard`, a client component under this layout that reads an
entity's name or a navigation label logs `MISSING_MESSAGE`. Use
`'superadmin'` and its list the same way under the superadmin group.

Use a nested server layout even when the page itself is a client component.
Do not move `getMessages` to a client component and do not read headers to
infer a group. Add the namespace to the matching group in core only when the
component is framework-owned and renders across every project using that group.

## Request-hook integration

A project may extend request handling with the optional root-first hook at
`config/hooks/proxy.ts`. It must export a named `proxyHook`; the framework-owned
`src/proxy.ts` composes it with
authentication, route protection, and locale handling.

```typescript
import { NextRequest, NextResponse } from 'next/server'

export async function proxyHook(request: NextRequest) {
  const response = NextResponse.next()
  response.headers.set('x-pathname', request.nextUrl.pathname)
  return response
}
```

The project hook is an extension point, not a replacement security boundary.
Do not create a separate `proxy.ts` (Next.js 16 renamed `middleware.ts`) or replace the framework proxy to
customize locale handling.

## Environment Variables

### Required Variables

None required - i18n system works with default configuration.

### Optional Variables

No project-selection variable exists. Locale behavior comes from root-level project configuration.

### Build-Time Variables

**NODE_ENV**:
- `development`: Enables debug logging, validation warnings
- `production`: Disables debug output, optimizes performance

---

## Theme Configuration Overrides

Themes can override i18n configuration:

**Location**: `app.config.ts`

```typescript
import type { AppConfig } from '@nextsparkjs/core/lib/config/types'

export const themeAppConfig: Partial<AppConfig> = {
  i18n: {
    // Override default locale
    defaultLocale: 'es',

    // Add additional namespaces
    namespaces: [
      'common',
      'dashboard',
      'settings',
      'auth',
      'public',
      'validation',
      'custom-theme-namespace'  // Theme-specific namespace
    ],

    // Override cookie settings
    cookie: {
      name: 'theme-locale',
      maxAge: 180 * 24 * 60 * 60 * 1000, // 6 months
    }
  }
}
```

**Merge Behavior**:
```typescript
// Core default
defaultLocale: 'en'

// Theme override
defaultLocale: 'es'

// Merged result
defaultLocale: 'es'  // Theme wins
```

**Access Merged Config**:
```typescript
import { I18N_CONFIG } from '@nextsparkjs/core/lib/config'

// Automatically includes theme overrides
const locale = I18N_CONFIG.defaultLocale // 'es' (from theme)
```

---

## TypeScript Types

### SupportedLocale

Type representing supported locale codes:

```typescript
import type { SupportedLocale } from '@nextsparkjs/core/lib/config'

// Type: 'en' | 'es'
const locale: SupportedLocale = 'en'

// Type-safe function parameter
function loadMessages(locale: SupportedLocale) {
  // ...
}
```

### TranslationNamespace

Type representing valid namespace names:

```typescript
import type { TranslationNamespace } from '@nextsparkjs/core/lib/config'

// Type: 'common' | 'dashboard' | 'settings' | 'auth' | 'public' | 'validation'
const namespace: TranslationNamespace = 'common'

// Type-safe hook
const t = useTranslations<TranslationNamespace>('dashboard')
```

### AppConfig

Complete application configuration type:

```typescript
import type { AppConfig } from '@nextsparkjs/core/lib/config/types'

const config: AppConfig = {
  app: {
    name: 'My SaaS',
    version: '1.0.0',
  },
  i18n: {
    supportedLocales: ['en', 'es'],
    defaultLocale: 'en',
    // ...
  },
  // ...
}
```

---

## Adding a New Locale

### Step-by-Step Guide

**1. Update Configuration**:
```typescript
// core/lib/config/app.config.ts
i18n: {
  supportedLocales: ['en', 'es', 'fr'], // Add 'fr'
  defaultLocale: 'en',
  // ...
}
```

**2. Create Core Translation Files**:
```bash
# Create directory
mkdir -p core/messages/fr

# Create namespace files
touch core/messages/fr/common.json
touch core/messages/fr/dashboard.json
touch core/messages/fr/settings.json
touch core/messages/fr/auth.json
touch core/messages/fr/public.json
touch core/messages/fr/validation.json
```

**3. Add Translations**:
```json
// core/messages/fr/common.json
{
  "buttons": {
    "save": "Enregistrer",
    "cancel": "Annuler",
    "delete": "Supprimer"
  },
  "navigation": {
    "home": "Accueil",
    "dashboard": "Tableau de bord",
    "settings": "Paramètres"
  }
}
```

**4. Add Theme Translations**:
```json
// messages/fr.json
{
  "home": {
    "hero": {
      "title": "Modèle SaaS Moderne",
      "description": "Démarrage prêt pour la production..."
    }
  }
}
```

**5. Rebuild Registry**:
```bash
cd apps/dev && node ../../packages/cli/dist/cli.js prepare
```

**6. Update Locale Selector**:
```typescript
export function LocaleSelector() {
  return (
    <select>
      <option value="en">English</option>
      <option value="es">Español</option>
      <option value="fr">Français</option> {/* NEW */}
    </select>
  )
}
```

**7. Test**:
```bash
# Visit app and switch locale
# Verify all translations load correctly
```

---

## Troubleshooting

### Common Issues

#### Issue: "Locale not found" Error

**Symptom**:
```text
Error: Locale 'fr' not found in supported locales
```

**Solution**:
1. Verify locale is in `I18N_CONFIG.supportedLocales`
2. Check spelling matches exactly (`'fr'` not `'FR'`)
3. Rebuild registry: `cd apps/dev && node ../../packages/cli/dist/cli.js prepare`

#### Issue: Missing Translations

**Symptom**:
```text
Warning: Missing translation key "auth.login.title" for locale "es"
```

**Solution**:
1. Create translation file if missing
2. Add missing key to translation file
3. Verify JSON syntax is valid
4. Rebuild registry

#### Issue: Cookie Not Persisting

**Symptom**: Locale resets on page refresh

**Solution**:
1. Check cookie configuration in `I18N_CONFIG.cookie`
2. Check that nothing else writes a `locale` cookie with `HttpOnly`: client code cannot replace it
3. Check browser cookie settings
4. Verify `secure` setting matches environment (HTTPS in production)

#### Issue: Wrong Locale Detected

**Symptom**: User sees unexpected locale

**Solution**:
1. Check locale detection priority (cookie > account language > Accept-Language > default)
2. Verify user profile `language` column
3. Clear cookies and test
4. Check `Accept-Language` header

### Debug Mode

Enable detailed logging:

```typescript
// core/i18n.ts (temporarily add for debugging)
console.log('[i18n] Detected locale:', locale)
console.log('[i18n] Loaded namespaces:', Object.keys(messages))
console.log('[i18n] Pathname:', pathname)
```

---

## Best Practices

### Configuration

✅ **DO**:
- Use descriptive namespace names
- Keep default locale with complete translations
- Set appropriate cookie expiration (1 year for long-term projects)
- Enable `secure: 'auto'` for automatic HTTPS in production

❌ **DON'T**:
- Change `supportedLocales` without adding translation files
- Use abbreviations in namespace names
- Write the locale cookie `HttpOnly` from your own code: client code keeps it in line with the account and cannot replace it
- Add too many namespaces (increases complexity)

### Locale Detection

✅ **DO**:
- Respect user database preference (highest priority)
- Provide locale selector UI
- Store preference in database for authenticated users
- Use cookie for anonymous users

❌ **DON'T**:
- Override user preference without consent
- Rely solely on `Accept-Language` header
- Change locale automatically based on IP geolocation (ask user first)

### Namespace Organization

✅ **DO**:
- Group related translations in same namespace
- Use route-based namespace loading
- Preload only critical namespaces
- Keep namespaces small

❌ **DON'T**:
- Mix unrelated translations in one namespace
- Load all namespaces on every page
- Create too many granular namespaces
- Duplicate translations across namespaces

### Performance

✅ **DO**:
- Use build-time registry (zero runtime I/O)
- Leverage route-based namespace optimization
- Lazy-load non-critical namespaces
- Monitor bundle size impact

❌ **DON'T**:
- Use dynamic imports for translations (use registry)
- Load unused namespaces
- Skip registry rebuild after changes
- Import project translation files directly (use the generated registry)

---

## Next Steps

Now that you've configured the i18n system, learn about:

- **[Translation Keys](./03-translation-keys.md)** - Naming conventions, validation, and best practices
- **[Translation Sources](./04-translation-sources.md)** - Managing core, theme, and plugin translations
- **[Translation Registry](./05-translation-registry.md)** - Build-time optimization and performance
- **[Locale Switching](./06-locale-switching.md)** - Implementing user locale selection
- **[Advanced Patterns](./07-advanced-patterns.md)** - Pluralization, formatting, and dynamic values
- **[Testing Translations](./08-testing-translations.md)** - Ensure translation quality and completeness

---

**Last Updated**: 2025-11-19
**Version**: 1.0.0
**Status**: Complete
