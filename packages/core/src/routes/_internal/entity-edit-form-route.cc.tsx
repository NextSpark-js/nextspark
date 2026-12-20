/**
 * The dashboard edit page of one entity without a builder (#586) for a host with `cacheComponents` on: the route of
 * entity-edit-form-route behind a Suspense boundary (see suspended-route.tsx).
 */
import { behindSuspense } from './suspended-route'
import { createEntityEditRoute as createRoute } from './entity-edit-form-route'

export type { EntityEditTemplateProps } from './entity-edit-form-route'

export function createEntityEditRoute(...args: Parameters<typeof createRoute>) {
  return behindSuspense(createRoute(...args))
}
