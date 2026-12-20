/**
 * Registry Build Module
 *
 * Main entry point for the registry build process.
 * Orchestrates discovery, generation, and post-build tasks.
 *
 * @module core/scripts/build/registry
 */

// Configuration
export { CONFIG, CONTENT_TYPES, rootDir } from './config.mjs'

// Discovery functions
export {
  discoverPlugins,
  discoverRouteFiles,
  discoverEntities,
  discoverNestedEntities,
  discoverThemes,
  discoverThemeRouteFiles,
  discoverBlocks,
  discoverMiddlewares,
  discoverPermissionsConfig,
  discoverAuthConfig,
  discoverParentChildRelations
} from './discovery/index.mjs'

// Generators
export {
  generatePluginRegistry,
  generatePluginRegistryClient,
  generatePluginCatalog,
  generateEntityRegistry,
  generateEntityRegistryClient,
  generateThemeRegistry,
  generateThemeRegistryClient,
  generateAppConfigClient,
  generateBlockRegistry,
  generateMiddlewareRegistry,
  generateTranslationRegistry,
  generateRouteHandlersRegistry,
  generateScopeRegistry,
  generateNamespaceRegistry,
  generateBillingRegistry,
  generatePermissionsRegistry,
  generateEntityTypes,
  generateAuthRegistry,
  generateUnifiedRegistry
} from './generators/index.mjs'

// Post-build tasks
export {
  displayTreeStructure,
  generateTestEntitiesJson,
  extractEntityTestData
} from './post-build/index.mjs'

// Validation
export { validateEntityConfigurations } from './validation/entity-validator.mjs'
