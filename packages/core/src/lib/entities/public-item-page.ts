import type { EntityConfig } from './types'

/**
 * Whether the entity's items have a public page: a builder entity with a base path (core serves `<basePath>/<slug>`), or one
 * that says so with `ui.public.hasSinglePage` (a project's own page at that URL, #551). Anything else answers 404 there, so
 * nothing links to it. No imports beyond a type: client components use it too.
 */
export function hasPublicItemPage(entity: EntityConfig): boolean {
  const basePath = entity.access?.basePath ?? entity.builder?.public?.basePath
  return (entity.builder?.enabled === true && basePath !== undefined) || entity.ui?.public?.hasSinglePage === true
}
