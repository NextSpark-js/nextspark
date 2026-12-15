import { Suspense, type ReactNode } from 'react'
import { isRenderedInPlace } from '@nextsparkjs/core/lib/render-in-place'

/**
 * The boundary the layouts put around a page: a page that reads runtime data (params, cookies, headers) streams behind it
 * while the layout around it stays in the prerendered shell. A page registered with `renderInPlace` (lib/render-in-place) has
 * none, so React does not move its content into a hidden segment when it is large.
 */
export function PageBoundary({ children }: { children: ReactNode }) {
  return isRenderedInPlace() ? <>{children}</> : <Suspense fallback={null}>{children}</Suspense>
}
