# SEO guide

What a NextSpark project does for search engines out of the box, and how to take it further: page metadata, Open Graph images, JSON-LD, the sitemap and `robots.txt`, and the Core Web Vitals practices of the starter.

Everything here is code you write in your project (`templates/`, `lib/`, `nextspark.config.ts`). `src/app` is generated: do not edit it.

## What you get without writing anything

| Piece | Where it comes from |
|-------|---------------------|
| `/robots.txt` | Core's `robots` route. Public pages are allowed; `/dashboard`, `/superadmin`, `/devtools` and `/api` are disallowed. It names the sitemap. |
| `/sitemap.xml` | Core's `sitemap` route, composed by `nextspark prepare` with your static public pages and your `sitemap` settings. |
| `<title>` and Open Graph tags of a page-builder item | `generateMetadata` of the public item route: `seoTitle`, `seoDescription` and `ogImage` (or `featuredImage`) of the entry. |
| `noindex` on a missing public page | Under Cache Components the not-found page of a public item carries `<meta name="robots" content="noindex">` (see [Public rendering](../18-page-builder/07-public-rendering.md)). |

## Metadata

Next.js reads `metadata` (a constant) or `generateMetadata` (a function of the route's params) from a page or layout. In a project, export them from the template that renders the route.

```tsx
// templates/(public)/support/page.tsx
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Support',
  description: 'Talk to the team, or browse the answers to the common questions.',
  alternates: { canonical: '/support' },
}

export default function SupportPage() {
  return <main>...</main>
}
```

Relative URLs in metadata (`canonical`, `openGraph.images`) resolve against `metadataBase`. Set it once, in the root layout template, from the same variable the sitemap uses (`NEXT_PUBLIC_APP_URL`):

```tsx
// templates/layout.tsx
import type { Metadata } from 'next'

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'),
  title: { default: 'My App', template: '%s | My App' },
  description: 'What the app does, in one sentence.',
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
```

A template that exports its own `metadata` replaces core's default (`NextSpark App`); one that exports none keeps it. The root layout composed by the host wraps your `children` with the providers, so `templates/layout.tsx` returns them as they are.

A dynamic route computes it from its data. This is the starter's blog template, which also shows the `notFound` case (do not index what does not exist):

```tsx
// templates/(public)/blog/[slug]/page.tsx
import type { Metadata } from 'next'
import { PostsService } from '@/entities/posts/posts.service'

interface PageProps {
  params: Promise<{ slug: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const post = await PostsService.getPublishedMetadata(slug)
  if (!post) return { title: 'Not Found', robots: { index: false } }

  return {
    title: post.seoTitle || post.title,
    description: post.seoDescription || post.excerpt || undefined,
    alternates: { canonical: `/blog/${slug}` },
    openGraph: {
      title: post.seoTitle || post.title,
      description: post.seoDescription || post.excerpt || undefined,
      images: post.ogImage ? [post.ogImage] : post.featuredImage ? [post.featuredImage] : [],
      type: 'article',
    },
  }
}
```

Under a Next `basePath`, `canonical` and the metadata files are served with the prefix by Next; build any URL you write by hand with `withBasePath` from `@nextsparkjs/core/lib/base-path`.

## Dynamic Open Graph images

Next.js turns an `opengraph-image` file into the `og:image` tag of its route, and `next/og` draws the image.

A static page gets one next to its `page`:

```tsx
// templates/(public)/support/opengraph-image.tsx
import { ImageResponse } from 'next/og'

export const alt = 'Support'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0f172a', color: '#fff', fontSize: 72 }}>
        Support
      </div>
    ),
    size
  )
}
```

A route per entry (one image per post) is a Route Handler. Serve it **outside `/api`**: `robots.txt` disallows `/api`, and the crawlers that read your pages' Open Graph tags obey it.

```tsx
// templates/og/[slug]/route.tsx  ->  /og/<slug>
import { ImageResponse } from 'next/og'
import { PostsService } from '@/entities/posts/posts.service'

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const post = await PostsService.getPublishedMetadata(slug)
  if (!post) return new Response('Not found', { status: 404 })

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', padding: 80, background: '#0f172a', color: '#fff', fontSize: 64 }}>
        {post.title}
      </div>
    ),
    { width: 1200, height: 630 }
  )
}
```

Point the entry at it from `generateMetadata`: `openGraph: { images: [`/og/${slug}`] }`. An image set on the entry (`ogImage`) in the page builder wins in the default route; use `post.ogImage ?? `/og/${slug}`` to keep that.

A top-level `og` segment is a route of its own: a page-builder page with the slug `og` would be shadowed by it, as by any top-level route (core's reserved slugs are listed in `lib/constants/reserved-slugs`).

## JSON-LD

Structured data goes in a `<script type="application/ld+json">` in the page. Core ships the element, `JsonLd` from `@nextsparkjs/core/lib/seo/json-ld`, which writes `<`, `>`, `&` and the line separators as `\uXXXX` escapes, so a title or a bio cannot close the tag:

```tsx
import { JsonLd } from '@nextsparkjs/core/lib/seo/json-ld'

<JsonLd data={{ '@context': 'https://schema.org', '@type': 'Person', name: 'Ada' }} />
```

The blog template does this for every post (`BlogPosting`: `headline`, `description`, `image`, `datePublished`, `dateModified`, `author` and `mainEntityOfPage`) and for every author page (`Person`), with the data built in its `lib/json-ld.ts`. The post page in short:

```tsx
// templates/(public)/posts/[slug]/page.tsx (excerpt)
import { JsonLd } from '@nextsparkjs/core/lib/seo/json-ld'
import { postJsonLd } from '@/lib/json-ld'

// inside the post component, once `post` and `author` are read
<JsonLd data={postJsonLd({ post, author, origin: resolveAppUrl(), basePath })} />
```

The same page passes `type: 'article'`, `image`, `publishedTime` and `modifiedTime` to `pageMetadata` for `og:image`, `og:type` and the large Twitter card.

A page-builder page uses `@type: 'WebPage'` with `name` and `url`. Describe the organization once, in the home page. Check the result with Google's Rich Results Test; the markup must match what a visitor sees on the page.

## Sitemap and robots.txt

### What the sitemap lists

`/sitemap.xml` lists, once per URL:

1. **Static public pages**: the `(public)` pages of your `templates/` and of your plugins whose URL has no dynamic segment (`templates/(public)/support/page.tsx` is `/support`; the home is `/` once `templates/(public)/page.tsx` exists). Core's own public pages are not listed: its default home only redirects to the dashboard, and the docs are not your content.
2. **Public entity entries**: for every entity with `access.public: true`, its archive page when `ui.public.hasArchivePage` is set, and, for one with `access.basePath` that is a builder entity (`builder.enabled: true`) or has `ui.public.hasSinglePage: true` (the project's own page at `<basePath>/<slug>`, as the blog template's posts; its slugs are one segment) and whose table has the `slug` and `status` columns, each **published** row. The archive is at the base path when the items have a page. For any other public entity (the starter's `tasks`: no base path, no item page) it is the page the host serves at `/<slug>`, listed alone, with no row read, provided the entity is `enabled` (that page answers 404 otherwise, and a 404 is not listed). An archive at the root is the home page and is not listed twice. Posts, page-builder pages and any entity you declare this way are covered with no per-entity code.
3. **Your extra URLs** (`sitemap.urls`).

Each entry has `lastmod` from the row's `updatedAt`.

A row is listed exactly when its public page renders it. The sitemap reads the same table with the same rule as the page (`status = 'published'`, as the service role, since the page is public), so a draft, a scheduled or an archived row never appears and a deleted row is gone. A slug the route answers not found for (`logo.png`, a name with a space) is dropped. Entities that are private or team-scoped (`access.public` not `true`) are not listed at all, and one without a base path or a page for its items has no row queried.

### One URL per page

The app chooses the language of a visitor from a cookie, the account and `Accept-Language`, not from the URL: there is no `/es/` prefix and every locale is served at the same URL. So an entry is one `<url>` (a repeated `<loc>` is invalid) and the sitemap carries no `hreflang` alternates: they would all name the same URL. If your project serves localized URLs (a locale prefix of your own), replace the sitemap with your own `templates/sitemap.ts` and list the real URLs with their alternates.

Under a Next `basePath`, every URL carries the prefix.

### Configure it

In `nextspark.config.ts`, validated when the project is built (an unknown field or a malformed path fails `nextspark prepare` with the field named):

```ts
import { defineConfig } from '@nextsparkjs/core/lib/config'

export default defineConfig({
  sitemap: {
    enabled: true,                          // false: no /sitemap.xml and no Sitemap line in robots.txt
    urls: ['/pricing', '/changelog'],       // extra paths, from the app root
    exclude: ['/legal/*', '/blog/draft-*'], // exact paths, or prefixes ending in * (`/legal/*` does not exclude `/legal`)
  },
})
```

`exclude` removes matching paths from everything above, the extra URLs included. To drop one entry from the sitemap but keep it published, exclude its path.

Replace the whole sitemap with `templates/sitemap.ts` (default export returning Next's `MetadataRoute.Sitemap`), and `/robots.txt` with `templates/robots.ts`, as with any route: your file wins over core's.

### robots.txt

```
User-Agent: *
Allow: /
Disallow: /dashboard$
Disallow: /dashboard/
Disallow: /dashboard?
Disallow: /superadmin$
Disallow: /superadmin/
Disallow: /superadmin?
Disallow: /devtools$
Disallow: /devtools/
Disallow: /devtools?
Disallow: /api$
Disallow: /api/
Disallow: /api?

Sitemap: https://example.com/sitemap.xml
```

Each area is listed three times, `/api$` for the path itself, `/api/` for its subpaths and `/api?` for its query URLs, so `/apiary` stays crawlable. The sitemap URL is absolute, built from `NEXT_PUBLIC_APP_URL` and the base path. **Set `NEXT_PUBLIC_APP_URL` to your public origin in production**: without it the URLs say `http://localhost:3000`. Crawlers read only the host root: under a Next `basePath` the file is served at `/<base>/robots.txt` and the one at the root is the deployment's concern.

### Caching and size

The sitemap is built at most once an hour per server process; requests in that hour, and requests that arrive while it is being built, share the result (no database query per request). If a refresh fails the last good document keeps being served, and an entity that cannot be read is left out and tried again after a minute. A new post therefore shows up in the sitemap within the hour. It works the same with Cache Components and with legacy ISR, and answers `application/xml`.

One sitemap file holds 50,000 URLs, the protocol's limit. Past that the list is cut (entries ordered by slug) and a warning is logged. Past 50,000 published entries, use `templates/sitemap.ts` with Next's [`generateSitemaps`](https://nextjs.org/docs/app/api-reference/functions/generate-sitemaps) to split it into several files.

### RSS feed (blog template)

The blog template adds `/feed.xml`, an RSS 2.0 feed of the latest 50 published posts, in `templates/feed.xml/route.ts`. It applies the sitemap's rule (`status = 'published'` and a `publishedAt` that has come or is empty), is rendered on the server with no client JavaScript, and is announced to readers by a `<link rel="alternate" type="application/rss+xml">` in the public layout. Like the sitemap it reads at request time (nothing at build); the read is cached under the `entity:posts` tag, so a published or edited post shows up in it at once, and the response may be cached by a CDN for an hour.

## Core Web Vitals in the starter

[Core Web Vitals](../13-performance/07-core-web-vitals.md) has the metrics and the tools. These are the practices the starter is built on, and what to keep when you change it:

- **Ship static HTML for public pages.** Cache Components with partial prerendering is the default mode: the shell of a public page is prerendered and only what reads the request streams in. Keep request-dependent code (`cookies()`, `headers()`, `searchParams`) behind its own `<Suspense>` boundary, as the archive pages do, instead of at the top of the page. Do not wrap the `(public)` layout's `children` in Suspense, and put a `loading.tsx` only next to pages that never call `notFound()` or `redirect()` ([why](../18-page-builder/07-public-rendering.md)).
- **LCP: mark the hero image `priority`, and give every image its size.** Use `OptimizedImage` (`@nextsparkjs/core/components/ui/optimized-image`, a `next/image` wrapper) with `width` and `height`, or `fill` inside a container with an aspect ratio, so the browser reserves the space (CLS) and loads the right file size. Only the image above the fold is `priority`; the rest lazy-load.
- **INP and bundle size: keep public routes server-rendered.** A `'use client'` component sends its JavaScript to every visitor of every page that imports it. NextSpark's own repository measures the JavaScript of each starter route against a budget (`scripts/performance/verify-route-js-budget.mjs`); keep your public routes lean the same way, and import client components only in the routes that render them.
- **CLS: reserve space for what loads late.** Fonts come from `next/font` (self-hosted, with a size-adjusted fallback); use it rather than a `<link>` to a font CDN. Give embeds, ads and late banners a fixed height.
- **Third-party scripts last.** Load analytics and chat widgets with `next/script` and `strategy="lazyOnload"`; they are the most common cause of a slow INP.
- **Measure on production builds**, with the field data of Search Console and `next build && next start` locally, never `next dev`.

## Checklist

- `NEXT_PUBLIC_APP_URL` is your public origin.
- `metadataBase` is set; every public page has a unique `title` and `description` and a canonical URL.
- Posts and pages have a `seoTitle`, `seoDescription` and an `ogImage` in the page builder.
- `curl -I https://your-host/sitemap.xml` answers `200` with `application/xml`, and `/robots.txt` names it.
- Content that must stay private is not `published`.
