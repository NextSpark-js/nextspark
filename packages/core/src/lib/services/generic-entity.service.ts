/**
 * Generic Entity Service
 *
 * Provides generic CRUD operations for any entity by slug.
 * Unlike BaseEntityService (which is abstract and extended per-entity),
 * this service allows operations on any registered entity dynamically.
 *
 * Used by Server Actions to perform entity operations without
 * needing entity-specific service classes.
 *
 * @example
 * ```typescript
 * // Create a school record
 * const school = await GenericEntityService.create('schools', userId, teamId, {
 *   name: 'MIT',
 *   status: 'active'
 * })
 *
 * // List campaigns with filtering
 * const result = await GenericEntityService.list('campaigns', userId, {
 *   where: { status: 'active' },
 *   limit: 20
 * })
 * ```
 */

import { queryWithRLS, queryOneWithRLS, mutateWithRLS, getTransactionClient } from '../db'
import { entityRegistry } from '../entities/registry'
import { expirePublicEntity } from '../cache/public-entity-cache'
import {
  beforeEntityCreate,
  afterEntityCreate,
  beforeEntityUpdate,
  afterEntityUpdate,
  beforeEntityDelete,
  afterEntityDelete,
} from '../entities/entity-hooks'
import type { EntityConfig, EntityField } from '../entities/types'
import { bindFieldValue, findInvalidRelationField } from '../entities/relation-references'
import { textValueIssue } from '../entities/portable/schema-generator'
import { hasRoleFieldRules, roleForFieldRules, hiddenFieldsForRole, deniedWriteFields, omitHiddenFields } from '../entities/field-access'
import { checkPermission, declaredPublishPermission, publishPermissionFor } from '../permissions/check'
import { LIKE_ESCAPE_CLAUSE, containsPattern, nullsLast } from '../utils/like-pattern'

// ============================================
// TYPES
// ============================================

export interface GenericListOptions {
  limit?: number
  offset?: number
  orderBy?: string
  orderDir?: 'asc' | 'desc'
  where?: Record<string, unknown>
  search?: string
  teamId?: string
}

export interface GenericListResult<T> {
  data: T[]
  total: number
  limit: number
  offset: number
}

// System fields that are always included in queries
const SYSTEM_FIELDS = ['id', 'userId', 'teamId', 'createdAt', 'updatedAt']

// Default pagination values
const DEFAULT_LIMIT = 20
/** Most rows one list call returns. */
const MAX_PAGE_SIZE = 100
const DEFAULT_ORDER_BY = 'createdAt'
const DEFAULT_ORDER_DIR = 'desc'

// SQL identifier validation regex - prevents SQL injection in table/field names
const SAFE_SQL_IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/

// ============================================
// VALIDATION TYPES
// ============================================

export interface ValidationResult {
  valid: boolean
  errors: string[]
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Validate that a SQL identifier (table name, field name) is safe
 * Prevents SQL injection through malicious identifier names
 */
function validateSqlIdentifier(name: string, type: string): void {
  if (!name || !SAFE_SQL_IDENTIFIER.test(name)) {
    throw new Error(`Invalid ${type} name: "${name}" contains unsafe characters`)
  }
}

/**
 * Get the database table name for an entity (with validation)
 */
function getTableName(entityConfig: EntityConfig): string {
  const tableName = entityConfig.tableName || entityConfig.slug
  validateSqlIdentifier(tableName, 'table')
  return tableName
}

/**
 * Get field names from EntityConfig.fields (with validation)
 */
function getFieldNames(entityConfig: EntityConfig): string[] {
  if (!entityConfig.fields || !Array.isArray(entityConfig.fields)) {
    return []
  }
  return entityConfig.fields.map((field: EntityField) => {
    validateSqlIdentifier(field.name, 'field')
    return field.name
  })
}

/** A relation is stored the way the check read it (single id, or JSONB for relation-multi); other fields go as given. */
function bindForWrite(entityConfig: EntityConfig, name: string, value: unknown): { cast: string; value: unknown } {
  const field = entityConfig.fields.find((f: EntityField) => f.name === name)
  return field && (field.type === 'relation' || field.type === 'relation-multi') ? bindFieldValue(field, value) : { cast: '', value }
}

/**
 * Get searchable field names from EntityConfig.fields
 */
function getSearchableFields(entityConfig: EntityConfig): string[] {
  if (!entityConfig.fields || !Array.isArray(entityConfig.fields)) {
    return []
  }
  return entityConfig.fields
    .filter((field: EntityField) => field.api?.searchable === true)
    .map((field: EntityField) => field.name)
}

/**
 * Quote a field name if needed (for camelCase or snake_case)
 */
function quoteField(field: string): string {
  return field.includes('_') || /[A-Z]/.test(field) ? `"${field}"` : field
}

/**
 * Build SELECT clause with all fields
 */
function buildSelectClause(fieldNames: string[]): string {
  const allFields = [...SYSTEM_FIELDS, ...fieldNames]
  return allFields.map(f => quoteField(f)).join(', ')
}

/**
 * Build WHERE clause from conditions
 * @param where - Filter conditions object
 * @param validFields - Array of valid field names (for SQL injection prevention)
 * @param startIndex - Starting parameter index
 */
function buildWhereClause(
  where: Record<string, unknown>,
  validFields: string[],
  startIndex: number = 1
): { clause: string; params: unknown[]; nextIndex: number } {
  const conditions: string[] = []
  const params: unknown[] = []
  let paramIndex = startIndex

  for (const [key, value] of Object.entries(where)) {
    if (value === undefined) continue

    // SECURITY: Validate that the key is a valid field to prevent SQL injection
    if (!validFields.includes(key)) {
      throw new Error(`Invalid filter field: "${key}"`)
    }

    const quotedKey = quoteField(key)

    if (value === null) {
      conditions.push(`${quotedKey} IS NULL`)
    } else if (Array.isArray(value)) {
      conditions.push(`${quotedKey} = ANY($${paramIndex})`)
      params.push(value)
      paramIndex++
    } else {
      conditions.push(`${quotedKey} = $${paramIndex}`)
      params.push(value)
      paramIndex++
    }
  }

  return {
    clause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
    nextIndex: paramIndex,
  }
}

/**
 * Build search condition for text search
 */
function buildSearchCondition(
  search: string,
  searchableFields: string[],
  paramIndex: number
): { condition: string; param: string } | null {
  if (!search || searchableFields.length === 0) {
    return null
  }

  const searchConditions = searchableFields
    .map(f => `${quoteField(f)} ILIKE $${paramIndex} ${LIKE_ESCAPE_CLAUSE}`)
    .join(' OR ')

  return {
    condition: `(${searchConditions})`,
    param: containsPattern(search),
  }
}

/**
 * Map database row to entity (null -> undefined conversion)
 */
function mapRowToEntity<T>(row: Record<string, unknown>): T {
  const entity: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    entity[key] = value === null ? undefined : value
  }
  return entity as T
}

/**
 * Validate field type matches expected type
 */
function validateFieldType(field: EntityField, value: unknown): string | null {
  switch (field.type) {
    case 'text':
    case 'textarea':
    case 'email':
    case 'url':
    case 'markdown':
    case 'richtext':
    case 'code':
    case 'phone':
      if (typeof value !== 'string') {
        return `Field "${field.name}" must be a string`
      }
      {
        // the same length and NUL rules as the API's generated schema
        const textIssue = textValueIssue(field, value.trim(), true)
        if (textIssue) return `Field "${field.name}": ${textIssue}`
      }
      break
    case 'number':
    case 'range':
    case 'rating':
      if (typeof value !== 'number') {
        return `Field "${field.name}" must be a number`
      }
      break
    case 'boolean':
      if (typeof value !== 'boolean') {
        return `Field "${field.name}" must be a boolean`
      }
      break
    case 'select':
    case 'radio':
    case 'buttongroup':
      if (field.options && !field.options.some(opt => opt.value === value)) {
        return `Field "${field.name}" has invalid option value`
      }
      break
    case 'multiselect':
    case 'tags':
      if (!Array.isArray(value)) {
        return `Field "${field.name}" must be an array`
      }
      if (field.options) {
        const invalidValues = (value as unknown[]).filter(
          v => !field.options!.some(opt => opt.value === v)
        )
        if (invalidValues.length > 0) {
          return `Field "${field.name}" contains invalid option values`
        }
      }
      break
    case 'date':
    case 'datetime':
      if (typeof value !== 'string' && !(value instanceof Date)) {
        return `Field "${field.name}" must be a date string or Date object`
      }
      break
    case 'json':
      // JSON can be any type, no validation needed
      break
  }
  return null
}

/**
 * Validate entity data against the entity configuration schema
 *
 * Validates field types, required fields, and selection options.
 * Can be used to pre-validate data before calling create/update actions.
 *
 * @param entityConfig - Entity configuration with field definitions
 * @param data - Data to validate
 * @param isUpdate - If true, required fields are not enforced (partial update)
 * @returns Validation result with { valid: boolean, errors: string[] }
 *
 * @example
 * ```typescript
 * import { entityRegistry } from '@nextsparkjs/core/entities'
 * import { validateEntityData } from '@nextsparkjs/core/services'
 *
 * const config = entityRegistry.get('schools')
 * const result = validateEntityData(config, formData, false)
 *
 * if (!result.valid) {
 *   console.error('Validation errors:', result.errors)
 * }
 * ```
 */
export function validateEntityData(
  entityConfig: EntityConfig,
  data: Record<string, unknown>,
  isUpdate: boolean = false
): ValidationResult {
  const errors: string[] = []

  for (const field of entityConfig.fields) {
    const value = data[field.name]

    // 1. Validate required fields: on create the value must be present, on update a value that is sent must not be
    //    empty; text of only whitespace is empty, as in the API's generated schema
    const isEmpty = value === null || value === '' || (typeof value === 'string' && !value.trim())
    if (field.required && (isUpdate ? isEmpty : value === undefined || isEmpty)) {
      errors.push(`Field "${field.name}" is required`)
      continue
    }

    // Skip further validation if value is not provided
    if (value === undefined || value === null) {
      continue
    }

    // 2. Validate with Zod schema if defined
    if (field.validation) {
      try {
        const result = field.validation.safeParse(value)
        if (!result.success) {
          const zodError = result.error.issues[0]
          errors.push(`Field "${field.name}": ${zodError?.message || 'Invalid value'}`)
          continue
        }
      } catch {
        // If Zod validation throws, continue with type validation
      }
    }

    // 3. Validate basic types
    const typeError = validateFieldType(field, value)
    if (typeError) {
      errors.push(typeError)
    }
  }

  return { valid: errors.length === 0, errors }
}

/** The fields `access.fieldVisibility` hides from the caller's team role (#325); none when the entity declares no rule. */
async function hiddenFieldsFor(entityConfig: EntityConfig, userId: string, teamId: string | null | undefined): Promise<Set<string>> {
  if (!entityConfig.access?.fieldVisibility?.length) return new Set()
  return hiddenFieldsForRole(entityConfig, await roleForFieldRules(entityConfig, userId, teamId))
}

/** The fields hidden from any role the user holds in any team. */
async function hiddenFieldsAcrossTeams(entityConfig: EntityConfig, userId: string): Promise<Set<string>> {
  const roles = await queryWithRLS<{ role: string }>('SELECT DISTINCT role FROM "team_members" WHERE "userId" = $1', [userId], userId)
  return new Set(roles.flatMap(({ role }) => [...hiddenFieldsForRole(entityConfig, role)]))
}

/** `access.ownershipFilter.fieldGuards` and `access.fieldVisibility`: throws when the caller's team role may not send a field in `data`. */
async function assertWritableFields(entityConfig: EntityConfig, userId: string, teamId: string | null | undefined, data: Record<string, unknown>): Promise<void> {
  if (!hasRoleFieldRules(entityConfig)) return
  const role = await roleForFieldRules(entityConfig, userId, teamId)
  const forbidden = deniedWriteFields(entityConfig, role, data)
  if (forbidden.length > 0) {
    throw new Error(`Role '${role}' is not allowed to modify field(s): ${forbidden.join(', ')}`)
  }
}

// ============================================
// GENERIC ENTITY SERVICE
// ============================================

export class GenericEntityService {
  /**
   * Get entity by ID
   *
   * @param entitySlug - The entity type slug (e.g., 'campaigns', 'schools')
   * @param id - Entity ID
   * @param userId - Current user ID for RLS
   * @param teamId - Team ID for team isolation (prevents cross-team access)
   * @returns Entity or null if not found
   */
  static async getById<T = unknown>(
    entitySlug: string,
    id: string,
    userId: string,
    teamId?: string
  ): Promise<T | null> {
    if (!id?.trim()) {
      throw new Error('Entity ID is required')
    }
    if (!userId?.trim()) {
      throw new Error('User ID is required for authentication')
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      throw new Error(`Entity "${entitySlug}" not found in registry`)
    }

    const tableName = getTableName(entityConfig)
    const fieldNames = getFieldNames(entityConfig)
    const selectClause = buildSelectClause(fieldNames)

    // SECURITY: Filter by teamId to prevent cross-team access for multi-team users
    const whereClause = teamId
      ? `WHERE id = $1 AND "teamId" = $2`
      : `WHERE id = $1`
    const params = teamId ? [id, teamId] : [id]

    const row = await queryOneWithRLS<Record<string, unknown>>(
      `SELECT ${selectClause} FROM ${tableName} ${whereClause}`,
      params,
      userId
    )

    if (!row) return null
    const hidden = await hiddenFieldsFor(entityConfig, userId, teamId ?? (row.teamId as string | undefined))
    return mapRowToEntity<T>(omitHiddenFields(row, hidden))
  }

  /**
   * List entities with pagination, filtering, and search
   *
   * @param entitySlug - The entity type slug
   * @param userId - Current user ID for RLS
   * @param options - List options (limit, offset, where, search, orderBy)
   * @returns Paginated result with data and total count
   */
  static async list<T = unknown>(
    entitySlug: string,
    userId: string,
    options: GenericListOptions = {}
  ): Promise<GenericListResult<T>> {
    if (!userId?.trim()) {
      throw new Error('User ID is required for authentication')
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      throw new Error(`Entity "${entitySlug}" not found in registry`)
    }

    const tableName = getTableName(entityConfig)
    const fieldNames = getFieldNames(entityConfig)
    const selectClause = buildSelectClause(fieldNames)

    const {
      limit: requestedLimit = DEFAULT_LIMIT,
      offset: requestedOffset = 0,
      orderBy = DEFAULT_ORDER_BY,
      orderDir = DEFAULT_ORDER_DIR,
      where = {},
      search,
      teamId,
    } = options

    // #325: a hidden field is not a field the caller can filter, sort or search by (it would tell them its values)
    // Without a team in the options the caller may hold different roles in different teams: nothing hidden from any of
    // them can be used to filter, sort or search
    const hidden = teamId || !entityConfig.access?.fieldVisibility?.length
      ? await hiddenFieldsFor(entityConfig, userId, teamId)
      : await hiddenFieldsAcrossTeams(entityConfig, userId)
    const searchableFields = getSearchableFields(entityConfig).filter(name => !hidden.has(name))
    const allFields = [...SYSTEM_FIELDS, ...fieldNames].filter(name => !hidden.has(name))

    // A window the database can serve: a whole number of at most MAX_PAGE_SIZE rows from a non-negative offset
    const limit = Number.isSafeInteger(requestedLimit) ? Math.min(MAX_PAGE_SIZE, Math.max(1, requestedLimit)) : DEFAULT_LIMIT
    const offset = Number.isSafeInteger(requestedOffset) ? Math.max(0, requestedOffset) : 0

    // Add teamId to where if provided
    const effectiveWhere = teamId ? { ...where, teamId } : where

    // Build WHERE clause (pass valid fields for SQL injection prevention)
    const { clause: whereClause, params, nextIndex } = buildWhereClause(effectiveWhere, allFields)

    // Add search condition if provided
    let fullWhereClause = whereClause
    const allParams = [...params]
    let paramIdx = nextIndex

    if (search) {
      const searchResult = buildSearchCondition(search, searchableFields, paramIdx)
      if (searchResult) {
        const connector = whereClause ? ' AND ' : 'WHERE '
        fullWhereClause = `${whereClause}${connector}${searchResult.condition}`
        allParams.push(searchResult.param)
        paramIdx++
      }
    }

    // Validate orderBy to prevent SQL injection
    const validOrderBy = allFields.includes(orderBy) ? orderBy : DEFAULT_ORDER_BY
    const validOrderDir = orderDir === 'asc' ? 'ASC' : 'DESC'
    const orderColumn = quoteField(validOrderBy)

    // Get total count
    const countResult = await queryWithRLS<{ count: string }>(
      `SELECT COUNT(*)::text as count FROM ${tableName} ${fullWhereClause}`,
      allParams,
      userId
    )
    const total = parseInt(countResult[0]?.count || '0', 10)

    // Get data
    const limitIdx = paramIdx
    const offsetIdx = paramIdx + 1
    const rows = await queryWithRLS<Record<string, unknown>>(
      `SELECT ${selectClause}
       FROM ${tableName}
       ${fullWhereClause}
       ORDER BY ${orderColumn} ${validOrderDir}${nullsLast(validOrderBy)}
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...allParams, limit, offset],
      userId
    )

    // Without a team in the options each row is read with the role the caller has in the row's own team
    const hiddenByTeam = new Map<unknown, Set<string>>(teamId ? [[teamId, hidden]] : [])
    for (const row of rows) {
      if (!hiddenByTeam.has(row.teamId)) hiddenByTeam.set(row.teamId, await hiddenFieldsFor(entityConfig, userId, row.teamId as string))
    }

    return {
      data: rows.map(row => mapRowToEntity<T>(omitHiddenFields(row, hiddenByTeam.get(row.teamId) ?? hidden))),
      total,
      limit,
      offset,
    }
  }

  /**
   * Create a new entity
   *
   * @param entitySlug - The entity type slug
   * @param userId - Current user ID for RLS and ownership
   * @param teamId - Team ID for team isolation
   * @param data - Entity data
   * @returns Created entity
   */
  static async create<T = unknown>(
    entitySlug: string,
    userId: string,
    teamId: string,
    data: Record<string, unknown>
  ): Promise<T> {
    if (!userId?.trim()) {
      throw new Error('User ID is required')
    }
    if (!teamId?.trim()) {
      throw new Error('Team ID is required')
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      throw new Error(`Entity "${entitySlug}" not found in registry`)
    }

    // fieldGuards apply to a create body as they do to an update (#325)
    await assertWritableFields(entityConfig, userId, teamId, data)

    // Execute beforeCreate hooks (can modify data, or throw to cancel the operation)
    const finalData = await beforeEntityCreate(entitySlug, data, userId)

    // Validate data against entity schema
    const validation = validateEntityData(entityConfig, finalData, false)
    if (!validation.valid) {
      throw new Error(`Validation failed: ${validation.errors.join(', ')}`)
    }

    const invalidRelation = await findInvalidRelationField(entityConfig.fields, finalData, userId, { includeReadOnly: true })
    if (invalidRelation) {
      throw new Error(`Validation failed: Field '${invalidRelation}' refers to a record that does not exist or is not available`)
    }

    // Creating a record as published also needs `<slug>.publish` when the entity declares it. Without a status the
    // field's configured default counts; without one either, the stored row is checked after the INSERT.
    const statusField = entityConfig.fields.find((f: EntityField) => f.name === 'status')
    const createStatus = finalData.status ?? statusField?.defaultValue
    const publish = publishPermissionFor(entitySlug, createStatus)
    if (publish && !(await checkPermission(userId, teamId, publish))) {
      throw new Error('Permission denied')
    }
    const storedPublish = createStatus === undefined && statusField ? declaredPublishPermission(entitySlug) : null

    const tableName = getTableName(entityConfig)
    const fieldNames = getFieldNames(entityConfig)
    const selectClause = buildSelectClause(fieldNames)

    // Build INSERT statement
    const fields: string[] = ['userId', 'teamId']
    const values: unknown[] = [userId, teamId]
    const placeholders: string[] = ['$1', '$2']
    let paramIndex = 3

    for (const field of fieldNames) {
      if (field in finalData && finalData[field] !== undefined) {
        const bound = bindForWrite(entityConfig, field, finalData[field])
        fields.push(field)
        values.push(bound.value)
        placeholders.push(`$${paramIndex}${bound.cast}`)
        paramIndex++
      }
    }

    const quotedFields = fields.map(f => quoteField(f)).join(', ')

    const insertQuery = `INSERT INTO ${tableName} (${quotedFields})
       VALUES (${placeholders.join(', ')})
       RETURNING ${selectClause}`

    // Without a status to check up front, the INSERT and the check of the status it stored share one transaction: a
    // row the database's default made published is rolled back unless the caller may publish.
    let result: { rows: Record<string, unknown>[]; rowCount: number }
    if (storedPublish) {
      const tx = await getTransactionClient(userId)
      let denied = false
      try {
        result = await tx.mutate<Record<string, unknown>>(insertQuery, values)
        denied = result.rows[0]?.status === 'published' && !(await checkPermission(userId, teamId, storedPublish))
        if (denied) await tx.rollback()
        else await tx.commit()
      } catch (error) {
        await tx.rollback().catch(() => {})
        throw error
      }
      if (denied) throw new Error('Permission denied')
    } else {
      result = await mutateWithRLS<Record<string, unknown>>(insertQuery, values, userId)
    }

    if (!result.rows[0]) {
      throw new Error('Failed to create entity')
    }

    const createdEntity = mapRowToEntity<T>(result.rows[0])

    // Execute afterCreate hooks (fire-and-forget, don't block response)
    afterEntityCreate(entitySlug, createdEntity, userId).catch(err => {
      console.error(`[GenericEntityService] afterCreate hook error for ${entitySlug}:`, err)
    })

    return omitHiddenFields(createdEntity, await hiddenFieldsFor(entityConfig, userId, teamId))
  }

  /**
   * Update an existing entity
   *
   * @param entitySlug - The entity type slug
   * @param id - Entity ID
   * @param userId - Current user ID for RLS
   * @param data - Fields to update
   * @param teamId - Team ID for team isolation (prevents cross-team access)
   * @returns Updated entity
   */
  static async update<T = unknown>(
    entitySlug: string,
    id: string,
    userId: string,
    data: Record<string, unknown>,
    teamId?: string
  ): Promise<T> {
    if (!id?.trim()) {
      throw new Error('Entity ID is required')
    }
    if (!userId?.trim()) {
      throw new Error('User ID is required')
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      throw new Error(`Entity "${entitySlug}" not found in registry`)
    }

    const tableName = getTableName(entityConfig)
    const fieldNames = getFieldNames(entityConfig)
    const selectClause = buildSelectClause(fieldNames)

    // SECURITY: Filter by teamId to prevent cross-team access for multi-team users
    const fetchWhereClause = teamId
      ? `WHERE id = $1 AND "teamId" = $2`
      : `WHERE id = $1`
    const fetchParams = teamId ? [id, teamId] : [id]

    // Fetch current entity for previousData in hooks
    const currentEntity = await queryOneWithRLS<Record<string, unknown>>(
      `SELECT ${selectClause} FROM ${tableName} ${fetchWhereClause}`,
      fetchParams,
      userId
    )

    if (!currentEntity) {
      throw new Error('Entity not found or not authorized')
    }

    const roleTeamId = teamId ?? (currentEntity.teamId as string | undefined)
    await assertWritableFields(entityConfig, userId, roleTeamId, data)

    // Execute beforeUpdate hooks (can modify data, or throw to cancel the operation)
    const finalData = await beforeEntityUpdate(entitySlug, id, data, userId)

    // Validate data against entity schema (isUpdate=true allows partial data)
    const validation = validateEntityData(entityConfig, finalData, true)
    if (!validation.valid) {
      throw new Error(`Validation failed: ${validation.errors.join(', ')}`)
    }

    const invalidRelation = await findInvalidRelationField(entityConfig.fields, finalData, userId, { includeReadOnly: true })
    if (invalidRelation) {
      throw new Error(`Validation failed: Field '${invalidRelation}' refers to a record that does not exist or is not available`)
    }

    // Moving a record into or out of published also needs `<slug>.publish` when the entity declares it.
    const publish = 'status' in finalData ? publishPermissionFor(entitySlug, finalData.status, currentEntity.status) : null
    if (publish && !(await checkPermission(userId, (teamId ?? currentEntity.teamId) as string, publish))) {
      throw new Error('Permission denied')
    }

    // Build UPDATE statement
    const setClauses: string[] = []
    const values: unknown[] = []
    let paramIndex = 1

    for (const field of fieldNames) {
      if (field in finalData) {
        const bound = bindForWrite(entityConfig, field, finalData[field])
        setClauses.push(`${quoteField(field)} = $${paramIndex}${bound.cast}`)
        values.push(bound.value)
        paramIndex++
      }
    }

    if (setClauses.length === 0) {
      throw new Error('No fields to update')
    }

    // Add updatedAt
    setClauses.push(`"updatedAt" = now()`)

    // Add id parameter (and teamId if provided)
    values.push(id)
    const idParamIndex = paramIndex
    paramIndex++

    let updateWhereClause = `WHERE id = $${idParamIndex}`
    if (teamId) {
      values.push(teamId)
      updateWhereClause += ` AND "teamId" = $${paramIndex}`
      paramIndex++
    }
    // The status the publish check saw: a publish that lands in between fails the UPDATE instead of being undone
    if ('status' in finalData && declaredPublishPermission(entitySlug)) {
      values.push(currentEntity.status)
      updateWhereClause += ` AND "status" IS NOT DISTINCT FROM $${paramIndex}`
    }

    const result = await mutateWithRLS<Record<string, unknown>>(
      `UPDATE ${tableName}
       SET ${setClauses.join(', ')}
       ${updateWhereClause}
       RETURNING ${selectClause}`,
      values,
      userId
    )

    if (!result.rows[0]) {
      throw new Error('Update failed')
    }

    const updatedEntity = mapRowToEntity<T>(result.rows[0])

    // Execute afterUpdate hooks (fire-and-forget)
    afterEntityUpdate<Record<string, unknown>>(entitySlug, id, updatedEntity as Record<string, unknown>, data, userId).catch(err => {
      console.error(`[GenericEntityService] afterUpdate hook error for ${entitySlug}:`, err)
    })

    return omitHiddenFields(updatedEntity, await hiddenFieldsFor(entityConfig, userId, roleTeamId))
  }

  /**
   * Delete an entity
   *
   * @param entitySlug - The entity type slug
   * @param id - Entity ID
   * @param userId - Current user ID for RLS
   * @param teamId - Team ID for team isolation (prevents cross-team access)
   * @returns true if deleted, false if not found
   */
  static async delete(
    entitySlug: string,
    id: string,
    userId: string,
    teamId?: string
  ): Promise<boolean> {
    if (!id?.trim()) {
      throw new Error('Entity ID is required')
    }
    if (!userId?.trim()) {
      throw new Error('User ID is required')
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      throw new Error(`Entity "${entitySlug}" not found in registry`)
    }

    const tableName = getTableName(entityConfig)
    const fieldNames = getFieldNames(entityConfig)
    const selectClause = buildSelectClause(fieldNames)

    // SECURITY: Filter by teamId to prevent cross-team access for multi-team users
    // A row the API already soft-deleted is not there any more: deleting it again would count it twice
    const notDeleted = entityConfig.table?.softDelete ? ' AND "deletedAt" IS NULL' : ''
    const whereClause = (teamId ? `WHERE id = $1 AND "teamId" = $2` : `WHERE id = $1`) + notDeleted
    const params = teamId ? [id, teamId] : [id]

    // Fetch entity before delete for hooks (previousData)
    const entityToDelete = await queryOneWithRLS<Record<string, unknown>>(
      `SELECT ${selectClause} FROM ${tableName} ${whereClause}`,
      params,
      userId
    )

    if (!entityToDelete) {
      return false // Entity not found or not accessible
    }

    // Execute beforeDelete hooks (can cancel operation, via return value or by throwing)
    const allowDelete = await beforeEntityDelete(entitySlug, id, userId)
    if (!allowDelete) {
      throw new Error('Operation cancelled by hook')
    }

    const result = await mutateWithRLS(
      `DELETE FROM ${tableName} ${whereClause}`,
      params,
      userId
    )

    const deleted = result.rowCount > 0

    if (deleted) {
      // Execute afterDelete hooks (fire-and-forget)
      afterEntityDelete(entitySlug, id, userId).catch(err => {
        console.error(`[GenericEntityService] afterDelete hook error for ${entitySlug}:`, err)
      })
    }

    return deleted
  }

  /**
   * Check if an entity exists
   *
   * @param entitySlug - The entity type slug
   * @param id - Entity ID
   * @param userId - Current user ID for RLS
   * @param teamId - Team ID for team isolation (prevents cross-team access)
   * @returns true if exists and accessible
   */
  static async exists(
    entitySlug: string,
    id: string,
    userId: string,
    teamId?: string
  ): Promise<boolean> {
    if (!id?.trim() || !userId?.trim()) {
      return false
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      return false
    }

    const tableName = getTableName(entityConfig)

    // SECURITY: Filter by teamId to prevent cross-team access for multi-team users
    const whereClause = teamId
      ? `WHERE id = $1 AND "teamId" = $2`
      : `WHERE id = $1`
    const params = teamId ? [id, teamId] : [id]

    const result = await queryOneWithRLS<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM ${tableName} ${whereClause}) as exists`,
      params,
      userId
    )

    return result?.exists ?? false
  }

  /**
   * Count entities with optional filtering
   *
   * @param entitySlug - The entity type slug
   * @param userId - Current user ID for RLS
   * @param where - Filter conditions
   * @returns Count of matching entities
   */
  static async count(
    entitySlug: string,
    userId: string,
    where: Record<string, unknown> = {}
  ): Promise<number> {
    if (!userId?.trim()) {
      throw new Error('User ID is required')
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      throw new Error(`Entity "${entitySlug}" not found in registry`)
    }

    const tableName = getTableName(entityConfig)
    const fieldNames = getFieldNames(entityConfig)
    const hidden = await hiddenFieldsFor(entityConfig, userId, typeof where.teamId === 'string' ? where.teamId : null)
    const allFields = [...SYSTEM_FIELDS, ...fieldNames].filter(name => !hidden.has(name))

    // Build WHERE clause (pass valid fields for SQL injection prevention)
    const { clause, params } = buildWhereClause(where, allFields)

    const result = await queryWithRLS<{ count: string }>(
      `SELECT COUNT(*)::text as count FROM ${tableName} ${clause}`,
      params,
      userId
    )

    return parseInt(result[0]?.count || '0', 10)
  }

  /**
   * Delete multiple entities in a single query (batch operation)
   *
   * More efficient than calling delete() in a loop.
   *
   * @param entitySlug - The entity type slug
   * @param ids - Array of entity IDs to delete
   * @param userId - Current user ID for RLS
   * @param options - Optional configuration
   * @param options.executeHooks - If true, executes hooks for each entity (less efficient). Default: false
   * @param options.teamId - Team ID for team isolation (prevents cross-team access)
   * @param options.onDeleted - With executeHooks, called after each record deleted, so a batch that fails halfway can be counted
   * @returns Number of entities deleted
   *
   * @note When executeHooks is false (default), uses a single atomic DELETE query.
   * When executeHooks is true, deletes are performed sequentially and are NOT transactional.
   * If one delete fails mid-batch, previous deletes remain committed.
   */
  static async deleteMany(
    entitySlug: string,
    ids: string[],
    userId: string,
    options: { executeHooks?: boolean; teamId?: string; onDeleted?: () => void } = {}
  ): Promise<number> {
    if (!ids?.length) {
      throw new Error('At least one ID is required')
    }
    if (!userId?.trim()) {
      throw new Error('User ID is required')
    }

    const entityConfig = entityRegistry.get(entitySlug)
    if (!entityConfig) {
      throw new Error(`Entity "${entitySlug}" not found in registry`)
    }

    const tableName = getTableName(entityConfig)
    const { executeHooks, teamId, onDeleted } = options

    // If hooks are enabled, use individual deletes to respect hooks
    if (executeHooks) {
      let deletedCount = 0
      for (const id of ids) {
        const deleted = await GenericEntityService.delete(entitySlug, id, userId, teamId)
        if (deleted) {
          deletedCount++
          onDeleted?.()
        }
      }
      return deletedCount
    }

    // SECURITY: Filter by teamId to prevent cross-team access for multi-team users
    const whereClause = teamId
      ? `WHERE id = ANY($1) AND "teamId" = $2`
      : `WHERE id = ANY($1)`
    const params = teamId ? [ids, teamId] : [ids]

    // Single query to delete all matching entities (no hooks)
    const result = await mutateWithRLS(
      `DELETE FROM ${tableName} ${whereClause}`,
      params,
      userId
    )

    if (result.rowCount > 0) expirePublicEntity(entityConfig)
    return result.rowCount
  }
}
