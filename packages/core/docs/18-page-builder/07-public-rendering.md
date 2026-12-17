# Public Rendering

This document explains how pages created with the Page Builder are rendered on the public-facing website.

## Overview

Public pages are served through the routes `nextspark prepare` generates for both:
1. **Dynamic pages** created via the Page Builder
2. **Entity archives** from the entity system

Pages take priority over entity archives, allowing you to create custom landing pages for any URL.

## Route generation

`nextspark prepare` (and `nextspark dev`, which regenerates on changes) writes a **concrete public route for every builder entity with `access.public: true`** from its `access.basePath` configuration; there is no catch-all route and no runtime matching of the URL against the entity registry.

### How it works

1. **Entity facts**: the host reads `access.public`, `access.basePath`, `builder.enabled`, `ui.public.hasArchivePage` and `access.allowNestedSlugs` from each entity config, as literals.
2. **Route per entity**: a builder entity with a basePath and `access.public: true` gets `(public)<basePath>/[...slug]/page.tsx` (item pages; `[slug]` when nested slugs are off), and `(public)<basePath>/page.tsx` when it has an archive page. A page of the project's at the archive's URL (`templates/(public)<basePath>/page.tsx`, or `templates/(public)/<entity>/page.tsx` for a public entity without a basePath, in any route group) replaces the archive; the archive's `/page/[page]` and `/page/search` and the item pages stay, and you can serve them from your own files the same way.
   A builder entity with a basePath and `access.public` false or unset gets no public route: `nextspark prepare` prints `Warning: [NS_HOST_ENTITY_NOT_PUBLIC]` naming the entity and the setting. A page or Route Handler of the project or a plugin at that entity's item URLs (`<basePath>/<dynamic segment>`, in any route group or cache mode) is not used either (`Warning: [NS_HOST_ENTITY_TEMPLATE_NOT_USED]`, naming the file). Its items stay available in the dashboard only. The public routes check `access.public: true` again at request time and answer `notFound()` without it.
3. **Template override**: a project template at `templates/(public)/<basePath>/[...slug]/page.tsx` is composed into that route at generation time.
4. **Default rendering**: `PageRenderer` renders the block content.

Next.js' own routing decides which route answers a URL (a static segment beats a dynamic one, a longer basePath beats `/`), so `/blog/my-post` reaches the `/blog` entity and `/about` reaches the entity whose basePath is `/`.

### Configuring Public URLs

Entity public URLs are configured via `access.basePath`:

```typescript
// pages.config.ts - Renders at /[slug]
access: {
  public: true,
  api: true,
  metadata: true,
  shared: true,
  basePath: '/',  // /about, /contact, /services
}

// posts.config.ts - Renders at /blog/[slug]
access: {
  public: true,
  api: true,
  metadata: true,
  shared: true,
  basePath: '/blog',  // /blog/my-first-post
}
```

### Which entity answers a URL

| URL | Entity | Reason |
|-----|--------|--------|
| `/blog/my-post` | posts | `/blog` has its own route |
| `/about` | pages | basePath `/` gives `[slug]` at the root |
| `/blog` | posts (archive) | Archive route of the entity (needs `ui.public.hasArchivePage: true`) |
| `/nonexistent` | pages (not found) | basePath `/` gives `[slug]` at the root, which matches any single segment; with no published page of that slug it calls `notFound()` (see below) |
| `/a/b/c` | 404 | No route matches |

## Per-entity public routes

**Location**: `(public)<basePath>/[...slug]/page.tsx`, one route per builder entity, written by `nextspark prepare` (nothing is served by a catch-all).

The generated route is a facade that statically imports the entity's config, and the project's item template when it has one (`templates/(public)/<basePath>/[...slug]/page.tsx`), and applies core's `createPublicItemRoute` to them. There is no runtime lookup of the entity from the URL and no template registry: a project template replaces the item page after the same checks, at build time.

```typescript
// Generated: src/app/(public)/blog/[...slug]/page.tsx
import { blogEntityConfig } from "@/entities/blog/blog.config"
import { createPublicItemRoute } from "@nextsparkjs/core/routes/_internal/public-item-route"
export default createPublicItemRoute(blogEntityConfig)
```

An entity with `ui.public.hasArchivePage` also gets `(public)<basePath>/page.tsx` (the archive). Rendering per item: published item query, `PageRenderer` with its blocks, `notFound()` when there is none.

### The status of a URL that has no page

A missing item calls `notFound()`, and what status the response carries depends on the rendering mode:

| Mode | `/nonexistent` (or `/blog/nonexistent`) | A URL no route matches (`/a/b/c`) |
|------|------------------------------------------|-----------------------------------|
| Legacy (`cacheComponents: false`) | **404** | **404** |
| Cache Components (default) | **200**, the not-found page in the server HTML and `<meta name="robots" content="noindex">` | **404** |

`/robots.txt` is not left to this: core ships a `robots` route (`@nextsparkjs/core/routes/robots`) that answers `text/plain` 200 in both modes, allowing the public pages, disallowing `/dashboard`, `/superadmin`, `/devtools` and `/api`, and naming the sitemap. A project replaces it with `templates/robots.ts` (a default export returning Next's `MetadataRoute.Robots`). `/sitemap.xml` is core's `sitemap` route the same way: it lists the project's static public pages and the published entries of every public builder entity, or entity with `ui.public.hasSinglePage: true` (the project's own page at `<basePath>/<slug>`), whose table has the `slug` and `status` columns (a draft or a missing slug is not listed, because the sitemap applies the rule of the item page); see the [SEO guide](../23-search-engine-optimization/01-guide.md). Under a Next `basePath` the route is served at `/<base>/robots.txt` and its rules carry the prefix, but crawlers only read the host root: the robots file of the root is then the deployment's concern.

Under Cache Components the item route has a dynamic segment (`[slug]`), so Next sends the prerendered shell, with its 200, before the page reads the slug, and cannot change a status it has already sent. So the route does not throw `notFound()` for a missing item there: it renders the not-found page in place, inside the public layout, and its metadata says `noindex` (#423). The not-found page is the project's `not-found` file that Next.js would use for the route (in the route's own directory or the nearest one above it, such as `templates/(public)/not-found.tsx` or `templates/not-found.tsx`), or Next.js's own when the project has none, so the server HTML already carries it and a visitor sees it without waiting for JavaScript. This holds for every item route, `[slug]` and `[...slug]` (`/blog/<slug>`, `/<a>/<b>`) alike, and for a static-file request or an entity without `access.public: true`. An item template (`templates/(public)/<basePath>/[...slug]/page.tsx`) that calls `notFound()` itself still gets the old result (an empty body until the browser renders the not-found page); it can render the not-found page itself instead. A client that only reads the status sees 200. Only a route with a closed list of params can answer 404 first (`dynamicParams = false`, which is how the docs pages do it); published pages are not a closed list. If you need the status, answer it in the project's request hook (`config/hooks/proxy.ts`, recipe below) before anything renders. `src/proxy.ts` is yours (the scaffold writes it from core's template and you can change it, as the option below does), but the request behaviour belongs in the hook. The framework proxy does the same for a missing docs page.

**Decision (G0, 1.0):** under Cache Components an unknown URL that a catch-all `[slug]` route matches answers **200 with `noindex`**, with the not-found page rendered by the server. That is the documented behavior, not a bug, and a 404 is not the default. If your project needs the 404 status, add it as a recipe in `config/hooks/proxy.ts`: the framework proxy runs `proxyHook` before it renders anything and honors a rewrite the hook returns, so a rewrite to a path no route matches is served with the not-found page and a 404.

```typescript
// config/hooks/proxy.ts
import { NextRequest, NextResponse } from 'next/server'
// Where to rewrite for the not-found page with a 404, written by `nextspark prepare`: see below
import { NOT_FOUND_REWRITE } from '@nextsparkjs/registries/root-files'

// Your own lookup: a closed list of public slugs, a cached query, or a call to your pages API.
import { isPublishedSlug } from '@/lib/published-slugs'

// One-segment paths served by a route other than the pages catch-all: core's first segments and the starter's
// `blog` (posts basePath) and `support`. Add every top-level route and entity basePath your project has.
const NOT_PAGES = new Set([
  'login', 'signup', 'forgot-password', 'reset-password', 'verify-email', 'accept-invite', 'auth-error',
  '403', 'dashboard', 'superadmin', 'devtools', 'docs', 'api', 'public', 'blog', 'support',
])

export async function proxyHook(request: NextRequest) {
  const [segment, ...rest] = request.nextUrl.pathname.split('/').filter(Boolean)
  // Only a single segment, with no dot (robots.txt, sitemap.xml, manifest.webmanifest, assets),
  // that is not another route.
  if (segment && rest.length === 0 && !segment.includes('.') && !NOT_PAGES.has(segment)
      && !(await isPublishedSlug(segment))) {
    const url = request.nextUrl.clone()
    url.pathname = NOT_FOUND_REWRITE.path
    return NextResponse.rewrite(url)
  }
  return NextResponse.next()
}
```

`NOT_FOUND_REWRITE.path` is written by `nextspark prepare` in `.nextspark/registries/root-files.ts` (#480), and `request.nextUrl.clone()` keeps the `basePath`. In most projects it is `/_ns/not-found`, a path no route matches, so Next answers it the way it answers any unknown URL: 404 with the project's not-found page, in `next start` and on Vercel alike. Its first segment starts with `_`, a [private folder](https://nextjs.org/docs/app/getting-started/project-structure#private-folders) in the App Router, so no page can claim it, and it has two segments, so the root item route (`[slug]`) does not match it either.

A project with a dynamic route of two or more segments at the root has no unmatched path: that route would answer `/_ns/not-found` itself. That is the root item route of a builder entity with basePath `/` and `allowNestedSlugs: true` (core generates `(public)/[...slug]` for it), a root catch-all of your own (`templates/(public)/[...slug]` or `[[...slug]]`), or two dynamic segments at the root (`[a]/[b]`). With legacy ISR (`cacheComponents: false`) the route's `notFound()` already answers 404, so the destination stays `/_ns/not-found`. Under Cache Components the route answers 200 with `noindex`, so prepare writes `/_not-found`, Next's own not-found route, which `next start` answers with 404 and the not-found page. **On Vercel, `/_not-found` is served as a static page with 200**, so in such a Cache Components project a page that does not exist answers **200 with `noindex`** there, recipe or not. For a real 404 on Vercel, give the nested entity a basePath with a prefix (`/p`, so its route is `(public)/p/[...slug]`), or set `allowNestedSlugs: false` on the entity at the root (its route is then `(public)/[slug]`), and have no root catch-all or `[a]/[b]` of your own. Do not hardcode either destination in the hook: import `NOT_FOUND_REWRITE` and use its `path`, which follows the routes on each prepare. A rewrite of your own in `next.config` that catches every path (`afterFiles` or `fallback` with `source: '/:path*'`) takes `/_ns/not-found` too, and prepare cannot see it, as with the root files list below; such a project gets the rewrite's answer, not the 404. The framework proxy uses the same destination for a missing docs page.

Keep the lookup cheap (the proxy runs on every request). The reserved list above is a starting point: add every top-level route your project defines (a page, a route handler, a metadata file), because anything that is not in the list and not a published slug becomes a 404. The recipe covers `/not-a-page` only; `/blog/[slug]` (two segments) is not covered, so give that route its own check in the same hook. This snippet is a recipe, not covered by the repository's tests: after adding it, confirm with `curl -I https://your-host/not-a-page` that the status is 404.

**Requests for files that do not exist.** The recipe skips any segment with a dot, so `/meta.json`, `/ads.txt` or `/wp-login.php` still reach the root item route, which renders the whole not-found page with a 200 each time (crawlers and scanners ask for such files all day). The framework proxy can answer them itself, with an empty 404 before any route renders (#480). It is off in `createProxy()` by default; the `src/proxy.ts` of a project created from 0.1.0-beta.211 on has it on, and an existing project turns it on with one line in `src/proxy.ts`:

```typescript
// src/proxy.ts
import { createProxy } from '@nextsparkjs/core/proxy'
export const proxy = createProxy({ rejectUnknownRootFiles: true })
export const config = { matcher: ['/((?!_next/static/|_next/image$|favicon\\.ico$).*)'] }
```

- It does not cover `/.env` (a name with no extension after the dot) or `.html` files: those reach the root item route as before.
- It covers one-segment paths with the extension of a static file (`.json`, `.txt`, `.xml`, `.webmanifest`, `.png`, `.jpg`, `.svg`, `.ico`, `.js`, `.css`, `.map`, `.woff2` and the others the item route treats as no item) or `.php`. Other extensions are left to the routes, because a slug may have a dot (`release-1.0`).
- What exists passes: the files directly in `public/` and the root routes whose URL has a dot (core's `robots.txt` and `sitemap.xml`, a `templates/manifest.ts`, a `templates/llms.txt/route.ts`). `nextspark prepare`, which `nextspark build` runs, lists them in `.nextspark/registries/root-files.ts`.
- The list is taken when `nextspark prepare` runs, before `next build`. A file added to `public/` later is not in it (in production Next serves only the files `public/` had at build time anyway). `next dev` serves `public/` as it is, so the option does nothing there.
- Only the site root: `/images/missing.png`, `/api/...` and any path of several segments go on as before. Under a `basePath`, the root is the base path (`/<base>/meta.json`).
- A request the project's hook (`config/hooks/proxy.ts`) redirects, rewrites or answers is not refused, so a hook can still serve a file of its own.
- A page whose slug ends in `.php` is not reachable with the option on.
- Leave it off if any of these serve a root file in your project, because the list cannot know them and they would get the 404:
  - a dynamic root route of your own (not the item route) that serves file names;
  - files written into `public/` during or after `next build`: a service worker from serwist or next-pwa (`/sw.js`, `/workbox-*.js`), or the sitemaps the `postbuild` of next-sitemap writes (`/sitemap-0.xml`);
  - the sources of `rewrites` in `next.config.extend.mjs` (an analytics proxy at `/script.js`, for example), since the proxy runs before them.

Check it after a build with `curl -I https://your-host/meta.json` (404, no body) and `curl -I https://your-host/robots.txt` (200).

**Why the route does not check the slug before its Suspense boundary.** Reading the cached item outside the boundary and calling `notFound()` there was evaluated against Next.js 16.4 and kept out of core (#423):

- The boundary of the item route is not the only one. The Cache Components root layout and the `(public)` group layout each put the page behind a Suspense boundary, for every public page and every project page of the group; without them the build fails. Taking the item route's boundary away changes nothing while those two stand.
- With no Suspense above the page at all, the build still refuses a route that reads `params` unless it sets `export const instant = false` (which also opts the route out of the instant-navigation check). Even then, a route without `generateStaticParams` is served from its prerendered fallback shell, so an unknown slug keeps its 200.
- With `generateStaticParams` as well (core would have to emit one for every item route, and the slugs it lists are read at build time), an unknown slug does answer 404 and an item published after a first visit answers 200 once `expirePublicEntity` expires its tag. But Next.js renders that 404 on demand and stores it as a page of its own in the server's route cache: one entry (three files) on disk per unknown slug, which tag expiry marks stale but does not remove, so every typo or scanner URL grows the cache without bound. The 404 body was also Next.js's error shell (`<html id="__next_error__">`) with the not-found page only in the RSC payload, so a visitor without JavaScript would still see a blank page; rendering the not-found page in place (above) avoids that while the status stays 200.

The proxy rewrite above avoids all three: it answers before any route renders, caches nothing per URL, and the not-found page is served with its HTML. Routes of several segments (`/blog/<slug>`, `[...slug]`) are in the same position and are covered the same way, by a check per basePath in the same hook.

The default public layout (the one a project without `templates/(public)/layout.tsx` gets) links only the routes core guarantees: `/docs`, sign-in and sign-up. It does not link `/features`, `/pricing`, `/support`, `/about`, `/blog` or `/contact`, since those pages exist only if the project writes them. A project that wants marketing navigation writes its own `templates/(public)/layout.tsx`, as the starter and blog templates do.

The legacy 404 holds while nothing between the root layout and the page is a Suspense boundary: a project `(public)/layout` that wraps `children` in `<Suspense>`, or a `templates/(public)/loading.tsx` (an implicit boundary), brings the 200 back, for `notFound()` and for `redirect()` alike. Put a `loading.tsx` only next to pages that never call `notFound()` or `redirect()`, not at the group level; on the `[slug]` route it brings the 200 back too.

## PageRenderer Component

**Location**: `app/components/page-renderer.tsx`

The PageRenderer iterates through blocks and renders each one:

```typescript
export function PageRenderer({ page }: PageRendererProps) {
  const blocks = Array.isArray(page.blocks) ? page.blocks : []

  if (blocks.length === 0) {
    return <EmptyPageMessage title={page.title} />
  }

  return (
    <div className="min-h-screen" data-page-id={page.id} data-page-slug={page.slug}>
      {blocks.map((block) => (
        <div key={block.id} data-block-id={block.id} data-block-slug={block.blockSlug}>
          <BlockRenderer block={block} />
        </div>
      ))}
    </div>
  )
}
```

### Block Component Mapping (Auto-Generated)

Block components are **dynamically generated** from `BLOCK_REGISTRY` at build time. The logic is centralized in `core/lib/blocks/loader.ts`:

```typescript
// core/lib/blocks/loader.ts

import { BLOCK_REGISTRY } from '@nextsparkjs/registries/block-registry'

// Singleton cache - initialized once on first access
let _blockComponents: Record<string, BlockComponent> | null = null

function createBlockComponents(): Record<string, BlockComponent> {
  const components: Record<string, BlockComponent> = {}

  for (const [slug, config] of Object.entries(BLOCK_REGISTRY)) {
    // Extract theme and blockSlug from componentPath
    const pathMatch = config.componentPath?.match(/themes\/([\w-]+)\/blocks\/([\w-]+)\/component/)

    if (pathMatch) {
      const [, theme, blockSlug] = pathMatch

      // Lazy load with code splitting
      components[slug] = lazy(() =>
        import(`@/blocks/${blockSlug}/component`).then(m => {
          const componentName = Object.keys(m).find(key =>
            key.endsWith('Block') || key === 'default'
          )
          return { default: componentName ? m[componentName] : m.default }
        })
      )
    }
  }
  return components
}

// Public API
export function getBlockComponent(slug: string): BlockComponent | undefined
export function getBlockComponents(): Record<string, BlockComponent>
export function normalizeBlockProps(props: Record<string, unknown>): Record<string, unknown>
```

**Module location**: `core/lib/blocks/loader.ts`

**Benefits:**
- Centralized block loading logic (used by both public renderer and dashboard preview)
- Singleton pattern avoids re-creating lazy components
- Zero filesystem I/O (uses `BLOCK_REGISTRY`)
- New blocks are available immediately after running `packages/core/scripts/build/registry.mjs`

### BlockRenderer

Individual blocks are rendered with error boundaries:

```typescript
import { getBlockComponent, normalizeBlockProps } from '@nextsparkjs/core/lib/blocks/loader'

function BlockRenderer({ block }: { block: BlockInstance }) {
  const BlockComponent = getBlockComponent(block.blockSlug)

  if (!BlockComponent) {
    console.warn(`Block component not found for slug: ${block.blockSlug}`)
    return <BlockError blockSlug={block.blockSlug} />
  }

  const normalizedProps = normalizeBlockProps(block.props)

  return (
    <Suspense fallback={<BlockSkeleton />}>
      <BlockComponent {...normalizedProps} />
    </Suspense>
  )
}
```

## Props Normalization

The form stores props with dot notation (e.g., `cta.text`). The renderer normalizes these to nested objects:

```typescript
// Input (from database)
{
  "title": "Welcome",
  "cta.text": "Learn More",
  "cta.link": "/about",
  "cta.target": "_self"
}

// Output (normalized)
{
  title: "Welcome",
  cta: {
    text: "Learn More",
    link: "/about",
    target: "_self"
  }
}
```

The `normalizeBlockProps` function handles this conversion and validates that CTA objects have both `text` and `link` before including them.

## SEO & Metadata

Metadata is generated dynamically based on page SEO fields:

```typescript
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const slug = (await params).entity

  const pageResult = await query<PageSEO>(
    'SELECT title, seo_title, seo_description FROM pages WHERE slug = $1 AND published = true',
    [slug]
  )

  if (pageResult.rows.length > 0) {
    const page = pageResult.rows[0]
    return {
      title: page.seo_title || `${page.title} | Site Name`,
      description: page.seo_description || undefined,
      openGraph: {
        title: page.seo_title || page.title,
        description: page.seo_description || undefined,
        type: 'website',
      },
    }
  }

  // Fall back to entity archive metadata...
}
```

## Incremental Static Regeneration (ISR)

**Cache Components (the default)** caches the public item pages for 1 hour (`cacheLife`) and expires them on every write (see below).

**Legacy ISR (`cacheComponents` off) does not cache them: the public item pages render dynamically on every request.** The generated route exports `revalidate = 3600`, but Next only caches a route with dynamic params (`[slug]`, `[...slug]`) when it also exports `generateStaticParams`, so without it `revalidate` has no effect (the build shows `ƒ`, the response is `no-store`).

NextSpark does not emit `generateStaticParams` for these routes on purpose. With it, Next would cache the not-found page of every slug that does not exist as a 404 for the whole hour (until a write through the app expires it), and each unknown URL a visitor or a bot asks for would leave its own cache file on the server, so the cache grows without bound. A template that reads `headers()` or `cookies()` would also fail with a 500 in a cached route.

If a project wants ISR caching anyway, it takes that on itself: its item template exports `generateStaticParams` (below), plus a CDN or WAF rule that keeps unknown slugs out of the cache.

**A template can export `generateStaticParams`.** An item template (`templates/(public)/<basePath>/[slug]/page.tsx`, `templates/(public)/<basePath>/[...slug]/page.tsx`, and at the root base path `templates/(public)/[slug]/page.tsx` or `templates/(public)/[entity]/page.tsx`) may export `generateStaticParams`; the generated route re-exports it, so Next.js prerenders the slugs it lists. This is what lets a project with Cache Components prerender its public pages instead of postponing their content behind the shell. Return `slug` as a string with the levels joined by `/` (the same value the template receives in `params`), or as an array: core adapts it to the generated route, which takes arrays on `[...slug]` and a string on `[slug]`, and keeps the other keys of each entry. `dynamicParams` stays true: slugs it does not list are still served on demand. The template must be a Server Component to export it (`'use client'` is refused at `nextspark prepare`); without the export, the route is generated as before.

### On-Demand Revalidation

Every write of an entity that has public pages (`access.basePath`) expires its cached pages at once: create, update (title, blocks, slug, status), delete and bulk delete, through the REST API, the page builder, the server actions and `GenericEntityService`. They all end in the `afterEntityCreate/Update/Delete` hooks, which call `expirePublicEntity` (`lib/cache/public-entity-cache.ts`); `deleteMany` without hooks calls it itself.

- **Cache Components:** the tag `entity:<entity>` is on every cached read of the entity's items, including the "not found" answer for a slug that did not exist yet, so one `revalidateTag` covers the old and the new slug of a rename, an unpublished item and a deleted one. The other items of the entity are read again by their next visit. Writing a pattern expires the `patterns` tag.
- **ISR (`cacheComponents` off):** `revalidatePath` with the route group the generator puts these routes in: `/(public)<basePath>` (layout: the item pages and the archive) or `/(public)/[slug]` / `/(public)/[...slug]` for an entity at `/`. Next tags a page by its route file path, group included, so a path without `(public)` expires nothing.

A deleted or unpublished item shows the not-found page on the next request, an edit shows the new content. A write outside a request (a script) has no cache to expire and is not affected. A project's own item template that reads the database itself is not cached by core and needs nothing. A project page that caches its own reads of a public entity (`'use cache'` with `cacheTag('entity:<entity>')`) is expired by the same writes, also for a public entity without a base path (`access.public: true`, no core route): the blog template's post page does this (#493).

## Pattern References Are Scoped to the Team of the Page

A pattern belongs to one team (`patterns."teamId"`) and a page can reference only the patterns of its own team. There is no flag that shares a pattern across teams; an explicit one would be a follow-up, not something today's rule assumes.

- **On save**, the generic handler and `PagesManagementService.create` (in the `pages` templates) keep only the references to patterns of the team the page is written to. A reference to a pattern of another team is dropped, even when the user belongs to both teams (row-level security alone would let it through, since it matches every team of the user). Deleted patterns are dropped the same way.
- **On render**, `PatternsResolverService.getByIds(ids, teamId)` reads the published patterns of the page's team only; a reference to any other pattern is skipped and the rest of the page renders. The check is in the resolver, so it holds for every caller, and the team is part of the key of the cached read (`readPatterns(ids, teamId)`), so a team never reads another's cached entry. After a user leaves a team nothing needs to be revalidated: what a page renders depends on its own team, not on who edited it.
- **Modes:** `teamId` is set on every record in every entity isolation mode (`private`, `shared`) and every teams mode, so the rule is the same: the team the record was written to.
- **The cached read as an entry point:** a `'use cache'` function is a server reference, so it can in principle be called with arbitrary arguments. `readPatterns` accepts only plain identifiers and returns the id and blocks of published patterns, which are public content wherever a page embeds them. It filters by the `teamId` it is given, so a caller needs both a pattern id and its team id to read it; it does not know which page asks, so it is not an access check by itself. Whatever can call it, the team check is inside (the resolver's own `WHERE`, with the published status), so the call needs no check from its caller; no `'use client'` or `'use server'` module imports it (a test verifies this). That a client cannot call a `'use cache'` function directly was not verified in a running build.
- **Pages saved before this rule** that still reference a pattern of another team stop rendering that pattern, and the reference is dropped the next time its blocks are saved.

## Error Handling

### Block Not Found

When a block slug doesn't have a component:

```typescript
function BlockError({ blockSlug }: { blockSlug: string }) {
  return (
    <div className="py-12 px-4 bg-destructive/10 border border-destructive/20">
      <div className="max-w-7xl mx-auto text-center">
        <p className="text-destructive">
          Block not found: <code>{blockSlug}</code>
        </p>
      </div>
    </div>
  )
}
```

### Empty Page

When a page has no blocks:

```typescript
if (blocks.length === 0) {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center">
        <h1 className="text-2xl font-bold">{page.title}</h1>
        <p className="text-muted-foreground">
          This page does not have any content yet.
        </p>
      </div>
    </div>
  )
}
```

### Page Not Found

When neither page nor entity exists:

```typescript
import { notFound } from 'next/navigation'

if (!pageFound && !entityFound) {
  notFound()  // Shows 404 page
}
```

## Data Attributes

The renderer adds data attributes for debugging:

```html
<div data-page-id="550e8400-..." data-page-slug="about-us">
  <div data-block-id="abc-123" data-block-slug="hero">
    <!-- Hero block content -->
  </div>
  <div data-block-id="def-456" data-block-slug="features-grid">
    <!-- Features grid content -->
  </div>
</div>
```

These attributes help with:
- Browser DevTools inspection
- E2E testing with Cypress
- Analytics and tracking

## Loading States

Each block has a skeleton loader during lazy loading:

```typescript
function BlockSkeleton() {
  return (
    <div className="w-full py-12 px-4 animate-pulse">
      <div className="max-w-7xl mx-auto">
        <div className="h-8 bg-muted rounded w-3/4 mb-4" />
        <div className="h-4 bg-muted rounded w-full mb-2" />
        <div className="h-4 bg-muted rounded w-5/6" />
      </div>
    </div>
  )
}
```

## Performance Considerations

### Lazy Loading

Block components are code-split and loaded on demand:

```typescript
// Only loads when this block type is used
const HeroBlock = lazy(() => import('.../hero/component'))
```

### Database Queries

Optimized queries with proper indexing:

```sql
-- GIN index enables efficient JSONB queries
CREATE INDEX idx_pages_blocks_gin ON pages USING GIN (blocks);

-- Partial index for published pages (most common query)
CREATE INDEX idx_pages_published_locale ON pages(published, locale)
  WHERE published = TRUE;
```

### Caching Strategy

| Layer | Duration | Invalidation |
|-------|----------|--------------|
| ISR | 1 hour | Auto or on-demand |
| Database | Persistent | On write |
| Browser | Varies | Cache headers |

## Customization

### Custom Page Layouts

Override the default layout using theme templates:

Add `templates/(public)/<basePath>/[...slug]/page.tsx` to your project: `nextspark prepare` composes it into the entity's generated route (see [Generated host](../01-fundamentals/08-generated-host.md)).

### Block Component Overrides

Add or replace block components:

```typescript
// Extend BLOCK_COMPONENTS
const BLOCK_COMPONENTS = {
  ...defaultComponents,
  'custom-hero': CustomHeroBlock,
}
```

## Next Steps

1. **[User Guide](./08-user-guide.md)** - Creating and publishing pages
2. **[Troubleshooting](./09-troubleshooting.md)** - Common issues
3. **[Creating Blocks](./04-creating-blocks.md)** - Building custom blocks

---

> **URL Strategy**: Pages take precedence over entity archives. If you have a `products` entity archive at `/products` but create a page with slug `products`, the page will be shown instead.

**Last Updated**: 2025-12-26
**Version**: 1.4.0
**Status**: Stable

**Changelog v1.5.0:**
- The runtime `(public)/[...slug]` catch-all and template lookups were replaced by per-entity generated routes (#203)

**Changelog v1.4.0:**
- Template resolution moved to a service layer (since replaced: see v1.5.0)

**Changelog v1.3.0:**
- Added a section documenting the catch-all `[...slug]` route (replaced by per-entity generated routes in v1.5.0)
- Added documentation for `access.basePath` configuration
- Added archive page support documentation
- Updated code examples to reflect new routing architecture
