---
name: nextspark-i18n
description: "Adds and changes interface texts and languages in a NextSpark project, with next-intl namespaces in messages/ and in each entity. Use when the user asks to translate, add or change a label or text, rename something in the interface, add a language, override a built-in text, format dates or money per language, or sees a raw key or MISSING_MESSAGE."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark i18n

next-intl is already configured: routing, locale detection, loading and merging. Do not add a provider, a request config or a locale segment in URLs; write messages and read them.

## Rules

- No hardcoded interface text. Every new text goes in every locale the project has (`i18n.supportedLocales` in `config/app.config.ts`).
- Project texts: `messages/<locale>/<namespace>.json`, and each file is imported in `messages/<locale>/index.ts` under its namespace. A new file that is not imported does not exist.
- Entity texts: `entities/<entity>/messages/<locale>.json`. The namespace is the entity's folder name; no registration needed.
- Merge order is core, then project, then entity, key by key. A locale missing a key falls back to its base language and then to English.
- A client component can read only the namespaces sent to its area. A namespace of your own needs listing (see below); server components read everything.
- `.nextspark/` holds the generated registries; never edit it. A new file or locale needs `pnpm build:registries` (`pnpm dev` regenerates on change).

## A new namespace

New file `messages/en/landing.json` (and the same in each other locale):

```json
{
  "title": "Ship faster",
  "seats": "{count, plural, =1 {1 seat} other {# seats}}"
}
```

Add it to `messages/en/index.ts`, next to the existing imports:

```ts
import common from './common.json'
import landing from './landing.json'

export default {
  common,
  landing,
  // keep the other namespaces the file already has
} as const
```

If a client component reads it, list it for its area (`auth`, `public`, `dashboard`, `superadmin` or `devtools`) in `config/app.config.ts`, inside the `i18n` block:

```ts
// inside APP_CONFIG_OVERRIDES.i18n
clientNamespaces: {
  public: ['landing'],
},
```

The dashboard already gets every entity namespace.

## Reading texts

Client component (file with `'use client'`):

```tsx
'use client'

import { useTranslations } from 'next-intl'

export function Seats({ count }: { count: number }) {
  const t = useTranslations('landing')
  return <p>{t('seats', { count })}</p>
}
```

Server component under the dashboard: `await getTranslations('<namespace>')` from `next-intl/server`.

Server component of a public page: use `getPublicTranslations`, which keeps the page in the same language as the public navbar and footer and does not make a static page dynamic.

```tsx
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'

export async function LandingTitle() {
  const t = await getPublicTranslations('landing')
  return <h1>{t('title')}</h1>
}
```

## Changing a built-in text

Core ships its own namespaces (`common`, `auth`, `dashboard`, `settings`, `teams`, `billing`, `public`, `validation`, `navigation` and others). To change a text, find its key in `node_modules/@nextsparkjs/core/dist/messages/en/` and put only that key, with the same nesting, in `messages/<locale>/<namespace>.json` (import the file in `index.ts` if it is new). Never edit `node_modules`.

```json
{
  "upgrade": "Go Pro"
}
```

In a new file `messages/en/billing.json` this changes `billing.upgrade` and leaves the rest of core's `billing` texts.

## Entity texts

Follow the shape of `entities/tasks/messages/en.json`: `entity.singular`, `entity.plural`, `entity.description`, `title`, and `fields.<field>.label`, `placeholder`, `description` and `options.<value>`. A new field needs its keys in each locale file.

## Adding a language

1. Add the code to `i18n.supportedLocales` in `config/app.config.ts`.
2. Create `messages/<locale>/` with its JSON files and `index.ts`.
3. Add `<locale>.json` to each `entities/<entity>/messages/`.
4. Give block `name` and `description` in `blocks/<slug>/config.ts` an entry for it.
5. `pnpm build:registries`.

Core ships `en`, `es`, `fr`, `de`, `it` and `pt`. For any other language core's own texts show in English until you translate their keys in `messages/<locale>/`. `i18n.defaultLocale` must be a supported locale with a `messages/` folder.

## Locale and formats

The locale comes from the `locale` cookie, then the signed-in user's language, then `Accept-Language`, then `i18n.defaultLocale`. With one supported locale nothing is detected.

Format dates, numbers and money with the active locale (`useFormatter` from `next-intl`, `getFormatter` or `getLocale` from `next-intl/server`), never with a fixed locale or `toLocaleDateString()` without one. Plan prices in the billing config are in cents.

## Check

- Switch the language and open every screen you touched: a text like `landing.title` on screen is a missing key or a namespace the area lacks (the log names which and the setting to add).
- Compare the key sets of the locale files you edited.
- `pnpm build` prints missing-namespace warnings for prerendered pages.

Reference: https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/11-internationalization/02-setup-and-configuration.md
