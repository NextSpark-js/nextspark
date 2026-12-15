# PPR Migration Guide (Next.js 16 + Partial Prerendering)

> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.

## Overview

Next.js 16 introduces **Partial Prerendering (PPR)** with `cacheComponents: true`. This enables a fully static shell that renders instantly from CDN, with dynamic content streamed via Suspense boundaries.

Cache Components + PPR is the **default for new projects**: the scaffold's `next.config.mjs` sets `cacheComponents: true`. Legacy ISR stays supported with `cacheComponents` off. Projects created earlier keep working unchanged; the steps below turn PPR on for them.

## Performance Impact

The static shell is served from the cache or CDN and the dynamic parts stream in behind Suspense boundaries, so the first bytes do not wait on dynamic data. The repository has no script that measures TTFB or LCP before and after, so no figures are quoted; measure your own routes with Lighthouse or your RUM.

## Prerequisites

- Next.js **~16.4.5** (the version core pins)
- React **19.2.4+**
- NextSpark core with PPR support

## Migration Steps

### 1. Update dependencies

```bash
pnpm add next@~16.4.5 react@^19.2.4 react-dom@^19.2.4
```

### 2. Enable cacheComponents in next.config (already set in new projects)

```js
// next.config.mjs
const nextConfig = {
  cacheComponents: true,
  partialPrefetching: false, // Next.js 16.4 warns when it is unset; see the CHANGELOG
  // ... existing config
}
```

### 3. Rename middleware to proxy

Next.js 16 renames the middleware file:

```bash
mv middleware.ts proxy.ts
```

Update import paths if needed (the API is the same).

### 4. Regenerate registries

```bash
cd apps/dev && node ../../packages/cli/dist/cli.js prepare
```

With `cacheComponents: true` detected, the translation registry will now generate PPR-specific exports:
- `DEFAULT_LOCALE` — build-time locale from theme config
- `DEFAULT_THEME_MODE` — build-time theme mode from theme config
- `STATIC_MESSAGES` — pre-merged core + theme translations

### 5. PPR layout

Nothing to copy: with `cacheComponents: true` in `next.config`, `nextspark prepare` emits the PPR root layout
(`@nextsparkjs/core/routes/layout.ppr`), core's `layout.cc.tsx` variants of the group layouts (auth, public, devtools,
superadmin, dashboard, and the dashboard's main layout) and the cached public item pages by itself.

Key differences from the default layout:
- **Sync function** (not async) — enables PPR static shell
- **StaticIntlProvider** — bypasses `NextIntlClientProvider` which accesses headers/cookies
- **Build-time constants** — locale, theme mode, and messages imported from registry
- **No PluginService.initializeAll()** — plugins initialize on-demand

### 6. Add `'use cache'` to data fetchers (optional)

For maximum performance, add `'use cache'` to your data fetching functions:

```typescript
import { cacheLife, cacheTag } from 'next/cache'

export async function fetchPublishedLanding(slug: string) {
  'use cache'
  cacheLife('hours')
  cacheTag(`landing-${slug}`, 'all-landings')
  
  // ... DB query
}
```

This ensures:
- **Request 1** (cache miss): normal Suspense streaming
- **Request 2+** (cache hit): Suspense resolves instantly, render delay near-zero

### 7. Add cache revalidation

Call `revalidateTag()` when entities are saved:

```typescript
import { revalidateTag } from 'next/cache'

// In your entity service or API route:
revalidateTag(`landing-${slug}`)
```

Or use the entity hook system for automatic revalidation.

### Unknown URLs answer 200 with `noindex`

With `cacheComponents: true`, a URL that a catch-all `[slug]` route matches but that has no page answers **200 with `noindex`** (the visitor sees the not-found page). Legacy ISR answers 404. A 404 under Cache Components is a project recipe, a `proxyHook` rewrite to a path no route matches: see [The status of a URL that has no page](../18-page-builder/07-public-rendering.md#the-status-of-a-url-that-has-no-page).

### 8. Verify

```bash
pnpm build
NODE_TLS_REJECT_UNAUTHORIZED=0 pnpm start
# Open http://localhost:3000 — first load warms cache, second load should be fast
```

## Wrap pages in Suspense

PPR requires async content inside `<Suspense>` boundaries. The core templates already wrap pages:

```tsx
// Pattern for all pages with async data
async function PageContent({ params }) {
  const data = await fetchData()
  return <div>{data}</div>
}

export default function Page(props) {
  return (
    <Suspense fallback={null}>
      <PageContent {...props} />
    </Suspense>
  )
}
```

## Render a page in place

With `cacheComponents: true` the root layout and the `(public)` and `(auth)` layouts each put the page behind a Suspense boundary, so a page that reads `params`, cookies, headers or `searchParams` streams while the navbar and footer stay in the prerendered shell. When the content behind a boundary is over 12.8 kB (React's `progressiveChunkSize`), React writes it at the end of the document, in a `<div hidden id="S:0">`, and a script moves it into place. The text is in the HTML, but a reader that runs no JavaScript (a crawler that does not execute scripts, a browser with scripts off, a reader mode) finds it hidden, and the page's `<h1>` and its main content come after the footer.

A page that **renders in place** has neither boundary: its content is where the page puts it, between the layout's `<main>` and `<footer>`, in the HTML the server sends. It adds no module and no request: the boundary the layouts keep is a small client component that fixes its shape (with or without Suspense) on the first render of a mounted layout, so a refresh after client navigation, on a route that is registered or not, never changes the type of the element above the page and never remounts what is below it (187 B, 49 B gzip, in a module every route already loads). The route stays static (`○`) or prerendered with its params (`◐` for the ones the build does not list).

**Core registers the entity archives.** The first page of a public entity's archive that the host generates at its base path (`/blog`) renders in place by default. An archive without a base path (served at `/<entity>/[[...rest]]`, which takes any address) keeps its boundary. The pages `<archive>/page/N` and the search variant (`<archive>/page/search`) keep their boundary: the first has an address for every number a visitor makes up, the second reads `searchParams`. An archive page of your own that calls core's `createPublicArchiveRoute` is not registered by it: add the `renderInPlace` call and `instant = false` below to the page.

**A page of your own** asks for it with one call at the top of its module, with the route as Next.js names it (no route group, dynamic segments as written), plus `export const instant = false`:

```tsx
// templates/(public)/posts/[slug]/page.tsx
import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'

renderInPlace('/posts/[slug]')
export const instant = false // Next.js accepts a route that may block (a build with no database, below) only with this

export async function generateStaticParams() {
  return [{ slug: 'first-post' }] // at least one: a route that awaits `params` and has no boundary needs it
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  // cached reads only (`'use cache'`), and `notFound()` for a slug with no post
}
```

Do it only for a page that is **complete without request data**: it reads no cookies, no headers and no `searchParams`, and what it awaits is cached. A page that does read them needs its boundary: left registered it either fails the build or, with `instant = false`, is rendered on each request (`ƒ`). A page that awaits `params` needs `generateStaticParams` with at least one param (Next.js rejects an empty list with Cache Components). A slug it does not list renders on its first visit, blocking until the page is complete (the response is the whole page, `x-nextjs-cache: MISS`, instead of the layout shell first), and is stored from then on: the next visits are served from the cache. `notFound()` thrown while the page renders is a real 404, since no response has started.

**Only for routes whose addresses are bounded.** A route that takes any value from the address (a page number, free text) must not render in place: a not-found rendered there is stored on disk for each made-up address, and nothing removes it. Behind a boundary the same request answers `200` with the not-found page and stores nothing. A route that depends on a fixed set (the slug of a post, which the blog's request hook rejects when it is not one) is fine.

**Without a database while building.** A page that reads the database with `readOrDefer` (see "A cached read of a project that builds without a database" in [Caching strategies](./05-caching-strategies.md)) is left for request time when the build cannot connect. Without a boundary that is a blocking route, which Next.js only accepts with `instant = false`; the page then shows as dynamic (`ƒ`) in that build and is rendered on each request until a build that has the data. `instant = false` also turns off the instant-navigation checks of `next dev` for that page.

**Opting out of the archives.** A project whose `(public)` layout (or a component it renders) reads cookies or headers outside Suspense builds as before only while the layouts' boundary is there to cover that read. With the archives in place it is not, so the build no longer prerenders the archive routes: they show as dynamic (`ƒ`) in the route table, rendered on each request, where they were `◐`. Set `publicArchivesInPlace: false` in `config/app.config.ts` to give the archives their boundary back, as before (the content of a large archive page is then moved into the hidden segment again). It is read when the server renders, so it needs no registry generation. A page of your own opts out by removing its `renderInPlace` call; one that is registered, reads request data and has no `instant = false` fails the build with `Error: Route "/x": Next.js encountered uncached or runtime data during prerendering`.

**What it does not change.** An ISR host (`cacheComponents: false`) has no such boundary and is untouched. With `i18n.requestLocale.public: true` the `(public)` group renders on each request inside a boundary of its own, which a registered page does not skip: those pages keep their content behind it, in the hidden segment when it is large. The mechanism reads the route Next.js is rendering from `next/dist/server/app-render/work-async-storage.external`, the one internal it relies on; where that module or its `route` field is not there, no page is in place and every page keeps its boundary.

## Rollback

To opt out of PPR and use legacy ISR (core's non-PPR layout):

1. Remove `cacheComponents: true` from next.config (or set it to `false`)
2. Regenerate the host and the registries: `pnpm exec nextspark prepare` (the root layout is core's default again)
