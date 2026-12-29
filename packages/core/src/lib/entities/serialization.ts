import type { EntityConfig, ChildEntityDefinition, SupportedLocale, TranslationLoader } from './types'
import { Box, type LucideIcon } from 'lucide-react'
import { getIconName, resolveIcon } from '../icons'

// `hooks` is excluded from both serializable shapes below: it holds live
// functions (EntityConfig.hooks / ChildEntityDefinition.hooks), and this
// config crosses a Server -> Client Component boundary (DashboardShell etc.)
// on every request. React can't serialize a function prop — passing one
// through crashes rendering for every entity, not just the one that
// declared hooks, since callers pass the whole entity list as one array.
// Hooks are a server-only lifecycle concern anyway: the real firing path
// (ensureConfigHooksRegistered in entity-hooks.ts) reads the server-side
// registry directly, never this serialized/deserialized round-trip.
export interface SerializableEntityConfig extends Omit<EntityConfig, 'icon' | 'i18n' | 'hooks'> {
  iconName: string
  i18nFallbackLocale: string
}

export interface SerializableChildEntityConfig extends Omit<ChildEntityDefinition, 'icon' | 'i18n' | 'hooks'> {
  iconName: string
  i18nFallbackLocale: string
}

export type SerializableConfig = SerializableEntityConfig | SerializableChildEntityConfig

function isEntityConfig(config: EntityConfig | ChildEntityDefinition): config is EntityConfig {
  return 'ui' in config && typeof config.ui === 'object' && config.ui !== null && 'dashboard' in config.ui
}

function isChildEntityConfig(config: EntityConfig | ChildEntityDefinition): config is ChildEntityDefinition {
  return 'parent' in config && typeof config.parent === 'string'
}

/** `validation` is a Zod schema: it cannot be sent to the browser, and only the server checks it. */
function withoutSchemas<T extends { validation?: unknown }>(fields: T[]): T[] {
  return fields?.map(({ validation, ...field }) => field as T)
}

export function serializeEntityConfig(config: EntityConfig): SerializableEntityConfig {
  const iconName = getIconName(config.icon)

  const { icon, i18n, hooks, childEntities, ...rest } = config

  return {
    ...rest,
    fields: withoutSchemas(config.fields),
    ...(childEntities && {
      childEntities: Object.fromEntries(Object.entries(childEntities).map(([name, { hooks, ...child }]) => [name, { ...child, fields: withoutSchemas(child.fields) }])),
    }),
    iconName,
    i18nFallbackLocale: i18n?.fallbackLocale || 'en'
  } as SerializableEntityConfig
}

export function serializeChildEntityConfig(config: ChildEntityDefinition): SerializableChildEntityConfig {
  // ChildEntityDefinition doesn't have icon or i18n properties, but may
  // declare `hooks` — stripped for the same reason as serializeEntityConfig.
  const { hooks, ...rest } = config

  return {
    ...rest,
    fields: withoutSchemas(config.fields),
    iconName: 'Box', // Default icon for child entities
    i18nFallbackLocale: 'en' // Default locale
  } as SerializableChildEntityConfig
}

export function serializeConfig(config: EntityConfig | ChildEntityDefinition): SerializableConfig {
  if (isChildEntityConfig(config)) {
    return serializeChildEntityConfig(config)
  } else {
    return serializeEntityConfig(config)
  }
}

/**
 * A child declared as a `...ChildConfig` (it has no `slug`) as the entity config the browser's registry holds, under the
 * child's registry name: its parent's detail page reads its fields and title there. Disabled, so no menu, search or
 * quick-create lists it.
 */
export function childAsEntityConfig(name: string, child: ChildEntityDefinition): EntityConfig {
  const title = child.display?.title ?? name
  return {
    slug: name,
    enabled: false,
    names: { singular: title, plural: title },
    icon: Box,
    access: { public: false, api: false, metadata: false, shared: true },
    ui: {
      dashboard: { showInMenu: false, showInTopbar: false },
      public: { hasArchivePage: false, hasSinglePage: false },
      features: { searchable: false, sortable: false, filterable: false, bulkOperations: false, importExport: false },
    },
    fields: child.fields as EntityConfig['fields'],
  }
}

export function deserializeEntityConfig(config: SerializableEntityConfig): EntityConfig {
  const icon = resolveIcon(config.iconName) as LucideIcon
  const { iconName, i18nFallbackLocale, ...rest } = config

  return {
    ...rest,
    icon,
    i18n: {
      fallbackLocale: i18nFallbackLocale as SupportedLocale,
      loaders: {} as Record<SupportedLocale, TranslationLoader> // Loaders are not serializable, will be handled separately
    }
  }
}

export function deserializeChildEntityConfig(config: SerializableChildEntityConfig): ChildEntityDefinition {
  const { iconName, i18nFallbackLocale, ...rest } = config

  // ChildEntityDefinition doesn't have icon or i18n properties
  // Return only the properties that exist on ChildEntityDefinition
  return {
    ...rest
  } as ChildEntityDefinition
}

export function serializeEntities(entities: (EntityConfig | ChildEntityDefinition)[]): SerializableConfig[] {
  return entities.map(serializeConfig)
}

export function deserializeEntities(entities: SerializableConfig[]): (EntityConfig | ChildEntityDefinition)[] {
  return entities.map(config => {
    if ('parent' in config && typeof config.parent === 'string') {
      return deserializeChildEntityConfig(config as SerializableChildEntityConfig)
    } else {
      return deserializeEntityConfig(config as SerializableEntityConfig)
    }
  })
}