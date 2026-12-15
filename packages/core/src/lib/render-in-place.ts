/**
 * Pages that render in their place in the HTML (#724, #725).
 *
 * With Cache Components, the root layout and the group layouts put every page behind a Suspense boundary, so a page that
 * reads `params`, cookies or headers can stream while the layout around it stays in the prerendered shell. When the content
 * of a boundary is over 12.8 kB (React's `progressiveChunkSize`) React writes it at the end of the document, as
 * `<div hidden id="S:N">`, and a script moves it into place: the text is in the HTML, but a reader that runs no JavaScript
 * finds it hidden. A page registered here has no boundary of its own from those layouts, so its content is where the page puts it.
 *
 * Opt in by route, never by default: a page that reads cookies, headers or `searchParams` needs its boundary and stays out.
 * A page that is registered must be complete without request data; one that reads `params` also needs `generateStaticParams`
 * (Next.js builds no route that awaits `params` outside a boundary without it).
 *
 * ```ts
 * import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'
 * renderInPlace('/posts/[slug]') // the route as Next.js names it: no route group, dynamic segments as written
 * ```
 *
 * The route of the request in progress is read from Next.js's work store, the one internal this relies on. Without it (the
 * module or the field is not there in a Next.js version) no page is in place, and every page keeps its boundary, as before.
 */
const inPlaceRoutes = new Set<string>()

/** Registers a route (`/posts/[slug]`) to render in place. Call it when the page module loads. */
export function renderInPlace(route: string): void {
  inPlaceRoutes.add(route)
}

/** The route Next.js is rendering (`/posts/[slug]`), or undefined where it cannot be read. */
function currentRoute(): string | undefined {
  try {
    // A `require` in a `try`: a bundler treats a module that is not there as optional, instead of failing the build
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { workAsyncStorage } = require('next/dist/server/app-render/work-async-storage.external') as {
      workAsyncStorage?: { getStore?: () => { route?: unknown } | undefined }
    }
    const route = workAsyncStorage?.getStore?.()?.route
    return typeof route === 'string' ? route : undefined
  } catch {
    return undefined
  }
}

/** Whether the page being rendered asked to render in place. */
export function isRenderedInPlace(): boolean {
  const route = currentRoute()
  return route !== undefined && inPlaceRoutes.has(route)
}
