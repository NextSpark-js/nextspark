---
name: nextspark-design
description: "Styles a NextSpark app and builds its screens, theme colors and dark mode, core UI components, page and layout replacement through templates/, dashboard screens, loading and empty states, accessibility and mobile width. Use when the user asks to change colors, fonts or branding, redesign the home, login or a dashboard page, add a screen, or fix a layout on a phone."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark design

## Rules

- Colors, radius and other tokens live in `styles/globals.css` (`:root` for light, `.dark` for dark). Change the variables; do not hardcode colors in components. Use `bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `bg-primary text-primary-foreground`, `border-border`.
- Every screen must work in light and dark.
- `config/theme.config.ts` `config.fonts` and `config.spacing.radius` are applied in the browser on top of the CSS: change them there too. `components.overrides` in that file does not replace the components core renders.
- Never edit `src/app/`, `.nextspark/` or `node_modules`. Change a screen with a file in `templates/`.
- Import UI from `@nextsparkjs/core/components/ui` (or `.../ui/button`, `.../ui/card`). Do not run a component generator or copy core's components into the project. `@nextsparkjs/ui` is for the mobile app.
- No hardcoded interface text: use `messages/`.
- Server components by default; `'use client'` only on the part that needs state or events.
- A new `import` of a font or script from another host is blocked by the CSP until the host is added in `next.config.extend.mjs`; `next/font` needs no change.

## Replacing and adding pages

`templates/` mirrors the app's routes. A file at the same path as a core page or layout replaces it; a new path adds a page.

| File (new unless it exists) | Result |
|---|---|
| `templates/(public)/page.tsx` | the home page |
| `templates/(public)/layout.tsx` | frame of the public pages: your header and footer go here |
| `templates/(public)/pricing/page.tsx` | new page at `/pricing` |
| `templates/(auth)/login/page.tsx` | new file: replaces the login page |
| `templates/dashboard/(main)/<name>/page.tsx` | new screen at `/dashboard/<name>`, inside the dashboard shell |
| `templates/dashboard/(main)/<entity>/page.tsx` | replaces that entity's list; also `create/page.tsx`, `[id]/page.tsx`, `[id]/edit/page.tsx` |
| `templates/(public)/<basePath>/[...slug]/page.tsx` | layout of a public item page |

Layouts are wrapped by core's providers and access checks, which you do not reproduce. Do not add `loading.tsx` directly in `templates/(public)/`: it makes missing public pages answer 200. Put a `Suspense` boundary inside the page instead.

A new dashboard screen does not get a sidebar entry (the sidebar lists the dashboard, media and entities). Link to it from your screens, or add it to the phone bottom bar in `mobileNav` in `config/app.config.ts`.

## A dashboard screen

```tsx
// templates/dashboard/(main)/reports/page.tsx
import { getTranslations } from 'next-intl/server'
import { Card, CardContent, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card'

export default async function ReportsPage() {
  const t = await getTranslations('reports')
  const totals = [{ key: 'open', value: 12 }, { key: 'done', value: 40 }]

  return (
    <div className="space-y-6 p-4 sm:p-6" data-cy="reports-page">
      <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        {totals.map(({ key, value }) => (
          <Card key={key}>
            <CardHeader><CardTitle>{t(key)}</CardTitle></CardHeader>
            <CardContent className="text-3xl font-bold">{value}</CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
```

With it, add the `reports` namespace to `messages/` (see the i18n skill).

## Entity screens and data

To keep core's list and add to it:

```tsx
// templates/dashboard/(main)/tasks/page.tsx
'use client'

import { EntityListWrapper } from '@nextsparkjs/core/components/entities/wrappers'
import { Button } from '@nextsparkjs/core/components/ui/button'
import Link from 'next/link'

export default function TasksPage() {
  return (
    <EntityListWrapper
      entityType="tasks"
      headerActions={<Button asChild variant="outline"><Link href="/dashboard/reports">Reports</Link></Button>}
    />
  )
}
```

(Translate the button label.) In client components use the hooks generated for every entity instead of writing fetch hooks; they send the active team and refresh the lists:

```tsx
'use client'

import { useTasksList } from '@nextsparkjs/registries/entity-client/tasks.hooks'

export function TaskTitles({ empty }: { empty: string }) {
  const { data, isPending } = useTasksList({ limit: 5 })
  if (isPending) return <p aria-busy="true">...</p>
  if (!data?.data.length) return <p className="text-muted-foreground">{empty}</p>
  return <ul>{data.data.map((task) => <li key={task.id}>{task.title}</li>)}</ul>
}
```

On the server read through the entity's service. For toasts use `toast` from `sonner`; the toaster is already mounted.

## Loading, empty and error states

- Every screen that waits on data has a `loading.tsx` or a `Suspense` fallback shaped like the result. Core exports skeletons from `@nextsparkjs/core/components/ui`: `Skeleton`, `SkeletonEntityList`, `SkeletonEntityDetail`, `SkeletonEntityForm`, `SkeletonAnalyticsPage`.
- An empty list says what goes there and offers the action that fills it.
- A failed request says what happened and lets the user retry.

## Accessibility and phone width

- One `h1` per page and headings in order. The dashboard already has the skip link and the `main` element; a public layout of yours must render its own `main`.
- Real `button` and `a` elements. An icon-only button has a translated `aria-label`, and the icon `aria-hidden="true"`.
- Every input has a `Label` or the `Form` components; errors are shown as text, not only as color.
- Use `Dialog`, `Sheet`, `DropdownMenu` from core: they handle focus and keyboard.
- At 375 px there is no horizontal scroll: stack with `grid gap-4 sm:grid-cols-2`, add `min-w-0` to grid and flex children that hold text or charts, wrap tables in `overflow-x-auto`, and keep touch targets large. In page-builder blocks use container variants (`@sm:`).

## Check

`pnpm dev`, then look at the screen at 375 px and at desktop width, in light and dark, with the keyboard only, and with an empty database. `pnpm build` must pass.

Reference: https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/07-theme-system/04-css-variables-and-styling.md
