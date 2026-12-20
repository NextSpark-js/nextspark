/**
 * The dashboard create page of one entity without a builder (#586): entity-create-route with the form view that holds no
 * block editor code. The generated host writes it for an entity whose config does not say `builder.enabled: true`.
 */

import type { ComponentType } from 'react'
import { notFound } from 'next/navigation'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { isManageableEntity } from './entity-dashboard'
import { EntityCreateFormView } from './entity-create-form-view'

/** Props a project's create template receives. */
export interface EntityCreateTemplateProps {
  params: Promise<{ entity: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

/**
 * @param config - the entity's config
 * @param Template - the project's create page for this entity, when it has one: it replaces the generic form, and
 *   runs only after core's checks (the entity is enabled and shown in the dashboard)
 */
export function createEntityCreateRoute(config: EntityConfig, Template?: ComponentType<EntityCreateTemplateProps>) {
  return async function EntityCreateRoute({ searchParams }: { searchParams: EntityCreateTemplateProps['searchParams'] }) {
    if (!isManageableEntity(config)) notFound()
    if (Template) return <Template params={Promise.resolve({ entity: config.slug })} searchParams={searchParams} />
    return <EntityCreateFormView entity={config.slug} />
  }
}
