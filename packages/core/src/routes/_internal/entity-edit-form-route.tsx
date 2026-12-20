/**
 * The dashboard edit page of one entity without a builder (#586): entity-edit-route with the form view that holds no
 * block editor code. The generated host writes it for an entity whose config does not say `builder.enabled: true`.
 */

import type { ComponentType } from 'react'
import { notFound } from 'next/navigation'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { isManageableEntity } from './entity-dashboard'
import { EntityEditFormView } from './entity-edit-form-view'

/** Props a project's edit template receives. */
export interface EntityEditTemplateProps {
  params: Promise<{ entity: string; id: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

/**
 * @param config - the entity's config
 * @param Template - the project's edit page for this entity, when it has one: it replaces the generic form, and
 *   runs only after core's checks (the entity is enabled and shown in the dashboard)
 */
export function createEntityEditRoute(config: EntityConfig, Template?: ComponentType<EntityEditTemplateProps>) {
  return async function EntityEditRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: EntityEditTemplateProps['searchParams'] }) {
    const { id } = await params
    if (!isManageableEntity(config)) notFound()
    if (Template) return <Template params={Promise.resolve({ entity: config.slug, id })} searchParams={searchParams} />
    return <EntityEditFormView entity={config.slug} id={id} />
  }
}
