/**
 * Permission Denied Page
 *
 * Server page that reads search params and renders the existing NoPermission component.
 * This page is displayed when a user attempts to access a resource they don't have permission for.
 */
import { Suspense } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import { NoPermission } from '@nextsparkjs/core/components/permissions/NoPermission'
import { ENTITY_REGISTRY } from '@nextsparkjs/registries/entity-registry'
import { entityNameInText, localizeEntityConfig, type EntityTextTranslator, type LocalizableEntity } from '@nextsparkjs/core/lib/entities/entity-text'

interface PermissionDeniedPageProps {
  searchParams: Promise<{
    entity?: string
    action?: string
  }>
}

async function DeniedMessage({
  searchParams
}: PermissionDeniedPageProps) {
  const { entity, action } = await searchParams
  // The sentence names the entity as the interface does ("páginas"), not by its slug; a slug that is no entity is shown as written
  const [t, locale] = await Promise.all([getTranslations(), getLocale()])
  const registry: Record<string, { config: Required<Pick<LocalizableEntity, 'slug' | 'names'>> }> = ENTITY_REGISTRY
  const config = entity && Object.hasOwn(registry, entity) ? registry[entity].config : undefined
  const entityName = config ? entityNameInText(localizeEntityConfig(config, t as unknown as EntityTextTranslator).names.plural, locale) : entity

  return (
    <NoPermission
      entityName={entityName}
      action={action as 'list' | 'read' | 'create' | 'update' | 'delete'}
      showBackButton={true}
      showHomeButton={true}
    />
  )
}

// The search parameters are request data: read behind a boundary of their own, the page's shell does not wait for them
function PermissionDeniedPage({ searchParams }: PermissionDeniedPageProps) {
  return (
    <Suspense fallback={null}>
      <DeniedMessage searchParams={searchParams} />
    </Suspense>
  )
}

export default PermissionDeniedPage
