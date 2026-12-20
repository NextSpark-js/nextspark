/**
 * The custom fields of the page editor (#614): a list of `{ key, value }` text pairs kept in one entity meta,
 * `customFields`, of a builder entity. The editor sends them in `settings` (or a client in `metas`); the handler checks
 * them before it writes the row and stores them after it.
 */

import { queryWithRLS } from '../db'
import { MetaService, type MetaTransaction } from '../services/meta.service'
import { getEntityMetaConfig } from '../../types/meta.types'

export const CUSTOM_FIELDS_META = 'customFields'
export const CUSTOM_FIELDS_MAX = 50
export const CUSTOM_FIELD_KEY_MAX = 64
export const CUSTOM_FIELD_VALUE_MAX = 2000

/** What is wrong with the `customFields` meta of a payload, as a validation issue; null when it is fine or absent. */
export function customFieldsIssue(metas: unknown): { code: 'custom'; path: string[]; message: string; params?: { reason: 'noMetaTable' } } | null {
  if (!metas || typeof metas !== 'object' || !(CUSTOM_FIELDS_META in metas)) return null
  const issue = (message: string) => ({ code: 'custom' as const, path: ['metas', CUSTOM_FIELDS_META], message })
  const list = (metas as Record<string, unknown>)[CUSTOM_FIELDS_META]
  if (list === null || list === undefined) return null
  if (!Array.isArray(list)) return issue('customFields must be a list of { key, value } pairs')
  if (list.length > CUSTOM_FIELDS_MAX) return issue(`customFields takes at most ${CUSTOM_FIELDS_MAX} entries`)
  const keys = new Set<string>()
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return issue('Each custom field must be a { key, value } pair')
    const { key, value, ...rest } = entry as Record<string, unknown>
    if (Object.keys(rest).length > 0) return issue('A custom field has only a key and a value')
    if (typeof key !== 'string' || typeof value !== 'string') return issue('The key and the value of a custom field must be text')
    if (key.trim() === '' || key !== key.trim()) return issue('The key of a custom field cannot be empty or start or end with spaces')
    if (key.length > CUSTOM_FIELD_KEY_MAX) return issue(`The key of a custom field cannot exceed ${CUSTOM_FIELD_KEY_MAX} characters`)
    if (value.length > CUSTOM_FIELD_VALUE_MAX) return issue(`The value of a custom field cannot exceed ${CUSTOM_FIELD_VALUE_MAX} characters`)
    if (key.includes('\0') || value.includes('\0')) return issue('A custom field cannot contain NUL characters')
    if (keys.has(key)) return issue(`The custom field "${key}" appears twice`)
    keys.add(key)
  }
  return null
}

type CustomField = { key: string; value: string }
type Issue = NonNullable<ReturnType<typeof customFieldsIssue>>

/**
 * The custom fields a save carries: the `customFields` meta when the payload has it, otherwise the editor's
 * `settings.customFields` with the rows without a key dropped and the keys trimmed. undefined when there are none to write.
 */
export function customFieldsOfSave(metas: unknown, settings: unknown): unknown {
  // `null` clears them, as the docs say: an empty list removes the meta (#653)
  if (metas && typeof metas === 'object' && CUSTOM_FIELDS_META in metas) return (metas as Record<string, unknown>)[CUSTOM_FIELDS_META] ?? []
  const list = (settings as { customFields?: unknown } | null | undefined)?.customFields
  if (!Array.isArray(list)) return undefined
  return list
    .filter(field => !(typeof field?.key === 'string' && field.key.trim() === ''))
    .map(field => (typeof field?.key === 'string' ? { ...field, key: field.key.trim() } : field))
}

// ponytail: positive results only, so a metas table created while the server runs is found on the next save
const metaTables = new Set<string>()
export async function hasMetaTable(entityType: string): Promise<boolean> {
  const table = getEntityMetaConfig(entityType)?.metaTableName
  if (!table) return false
  if (metaTables.has(table)) return true
  const [row] = await queryWithRLS<{ found: boolean }>('SELECT to_regclass($1) IS NOT NULL AS "found"', [`"${table}"`], null)
  if (row?.found) metaTables.add(table)
  return Boolean(row?.found)
}

/**
 * Checks the custom fields of a save of a builder entity before anything is written: `{ issue }` for a malformed list
 * or for fields on an entity without a metas table to keep them in, `{ list }` to store after the row, null for nothing to do.
 */
export async function customFieldsToStore(entityType: string, metas: unknown, settings: unknown): Promise<{ issue: Issue } | { list: CustomField[] } | null> {
  const list = customFieldsOfSave(metas, settings)
  if (list === undefined) return null
  const issue = customFieldsIssue({ [CUSTOM_FIELDS_META]: list })
  if (issue) return { issue }
  if (await hasMetaTable(entityType)) return { list: list as CustomField[] }
  if ((list as unknown[]).length === 0) return null
  return { issue: { code: 'custom', path: ['metas', CUSTOM_FIELDS_META], message: `This entity has no ${entityType}_metas table to keep custom fields in`, params: { reason: 'noMetaTable' } } }
}

/** Stores the list as the entity's `customFields` meta (public, so a template can read it); an empty list removes the meta. */
export async function storeCustomFields(entityType: string, entityId: string, list: CustomField[], userId: string, tx?: MetaTransaction): Promise<void> {
  if (list.length > 0) await MetaService.setEntityMeta(entityType, entityId, CUSTOM_FIELDS_META, list, userId, { isPublic: true, dataType: 'json' }, tx)
  else await MetaService.deleteEntityMeta(entityType, entityId, CUSTOM_FIELDS_META, userId, tx)
}
