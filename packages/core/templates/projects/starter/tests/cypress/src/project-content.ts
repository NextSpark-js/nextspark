/**
 * What the project has, read from the entity registry the build generates (fixtures/entities.json).
 *
 * The starter's pages and posts entities are optional: `create-nextspark-app` leaves them out of a project that
 * chose no content, and with them go their dashboard entries, their blocks and the page builder. A spec that
 * needs one picks `it` with these (or defines its `describe` only where `hasEntity` says so, as a skipped `describe` still
 * runs its body), so it runs where the entity exists and shows as skipped where it does not, instead of failing on a
 * screen the project never had (#662).
 *
 * The same goes for the topbar features the project turned off in `config/dashboard.config.ts` (the wizard leaves Global
 * Search and Notifications off unless they are ticked, and lets you untick the others): `itWithTopbar` runs a spec only
 * where the feature is on (#668).
 */
import entitiesConfig from '../fixtures/entities.json'
import { DASHBOARD_CONFIG } from '../../../config/dashboard.config'

const entities = (entitiesConfig as { entities: Record<string, unknown> }).entities

/** Whether the project has the entity `slug`. */
export const hasEntity = (slug: string): boolean => slug in entities

/** `it` when the project has the entity, `it.skip` when it does not. */
export const itWithEntity = (slug: string): Mocha.TestFunction | Mocha.PendingTestFunction => (hasEntity(slug) ? it : it.skip)

/** What core uses for a topbar feature the project's config leaves out (`topbar` of core's `lib/config/dashboard.config.ts`). */
const TOPBAR_DEFAULTS = { search: false, notifications: false, themeToggle: true, support: true, superadminAccess: true, devtoolsAccess: true }

/** `it` when the project has the topbar feature enabled in `config/dashboard.config.ts`, `it.skip` when it does not. */
export const itWithTopbar = (feature: keyof typeof TOPBAR_DEFAULTS): Mocha.TestFunction | Mocha.PendingTestFunction =>
  ((DASHBOARD_CONFIG.topbar as Record<string, { enabled?: boolean } | undefined>)[feature]?.enabled ?? TOPBAR_DEFAULTS[feature]) ? it : it.skip
