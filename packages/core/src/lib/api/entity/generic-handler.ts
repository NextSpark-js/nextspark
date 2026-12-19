/**
 * Generic Entity Handler
 *
 * Unified CRUD handler for all entities with dual authentication support.
 * Used by catch-all routes /api/v1/[entity]/ and /api/v1/[entity]/[id]/
 *
 * Phase 2 - Two-Layer Security Model:
 * - RLS (Database): Team isolation only - IDENTICAL for all entities
 * - App (Endpoints): User isolation based on access.shared config
 *
 * Team context is required for all entity operations via x-team-id header.
 */

import { publishedAtClause } from '../../entities/published-at'
import { NextRequest, NextResponse } from 'next/server'
import { authenticateRequest, createAuthFailureResponse, canBypassTeamContext, type DualAuthResult } from '../auth/dual-auth'
import type { EntityField, EntityConfig, TaxonomyTypeConfig } from '../../entities/types'
import { resolveEntityFromUrl, validateEntityOperation } from './resolver'
import { isApiOperationEnabled, allowedMethods, type ApiOperation, type ApiRouteKind } from '../../entities/api-access'
import { generateEntitySchemas } from '../../entities/schema-generator'
import { validationTranslatorFor } from './validation-locale'
import { publicSlugIssue, otherBasePathSegments } from '../../entities/public-slug'
import { getAllEntityConfigs } from '../../entities/registry'
import { bindFieldValue, findInvalidRelationField } from '../../entities/relation-references'
import { getChildEntities } from '../../entities/queries'
import { hasRoleFieldRules, roleForFieldRules, hiddenFieldsForRole, anonymousHiddenFields, ANONYMOUS_SORT_COLUMNS, deniedWriteFields, omitHiddenFields } from '../../entities/field-access'
import { customFieldsToStore, storeCustomFields } from '../../entities/custom-fields'
import { builderSeoColumns, entityResponseSystemColumns, taxonomyResponseFields } from '../../entities/portable/response-shape'
import { queryWithRLS, mutateWithRLS, queryOneWithRLS, getTransactionClient } from '../../db'
import {
  createApiResponse,
  createApiError,
  parsePaginationParams,
  createPaginationMeta,
  parseMetaParams,
  parseChildParams,
  includeEntityMetadata,
  includeEntityChildren,
  processEntityMetadata,
  handleEntityMetadataInResponse,
  addCorsHeaders,
  handleCorsPreflightRequest,
  readJsonObject
} from '../helpers'
import { beforeEntityCreate, afterEntityCreate, beforeEntityUpdate, afterEntityUpdate, beforeEntityDelete, afterEntityDelete, beforeEntityRead, afterEntityRead } from '../../entities/entity-hooks'
import { logGenericHandlerUsage, type AuditContext } from './audit-log'
import { checkPermission, declaredPublishPermission, publishPermissionFor } from '../../permissions/check'
import type { Permission } from '../../permissions/types'
import { filterPatternReferencesToTeam } from '../../blocks/team-pattern-references'
import { SubscriptionService } from '../../services/subscription.service'
import { UsageService } from '../../services/usage.service'
import { LIKE_ESCAPE_CLAUSE, MAX_SEARCH_TERM_LENGTH, containsPattern, nullsLast, searchTermLength } from '../../utils/like-pattern'
import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { debugLog } from '../../utils/debug-log'

// ==========================================
// NAME FIELD XSS GUARD
// ==========================================

/**
 * Regexp that detects the presence of an HTML tag angle bracket in a string.
 * Matching either `<` or `>` is sufficient to catch all tag variants:
 * - opening tags:            <script>
 * - closing tags:            </script>
 * - self-closing tags:       <br/>
 * - attribute-only payloads: <img src=x onerror=alert(1)>
 * - broken/partial tags:     <b
 */
const HTML_TAG_CHARS_RE = /[<>]/

/**
 * Field names that are checked for HTML injection on POST / PATCH.
 * Add more names here if other free-text display fields need protecting.
 */
const SAFE_TEXT_FIELDS = new Set(['name', 'title'])

/**
 * Validate that no `name` / `title` field in the validated data contains HTML.
 *
 * Returns the offending field name if a violation is found, or `null` if clean.
 * Applies to any entity whose field config declares one of SAFE_TEXT_FIELDS
 * as a text / textarea type.
 */
function checkNameFieldXss(
  entityConfig: EntityConfig,
  validatedData: Record<string, unknown>
): string | null {
  for (const field of entityConfig.fields) {
    if (!SAFE_TEXT_FIELDS.has(field.name)) continue
    if (field.type !== 'text' && field.type !== 'textarea') continue
    const value = validatedData[field.name]
    if (typeof value === 'string' && HTML_TAG_CHARS_RE.test(value)) {
      return field.name
    }
  }
  return null
}

// ==========================================
// ROLE-BASED FIELD ACCESS (#325)
// ==========================================

/**
 * `access.ownershipFilter.fieldGuards` and `access.fieldVisibility` on a create or update body: 403 when the caller's team
 * role may not send a field in it (a guarded field, or one hidden from that role). Runs for session and API-key auth alike, keyed on the identity's real team role. Returns null when
 * allowed (and without a query when the entity declares no guard).
 */
async function rejectDeniedFields(
  request: NextRequest,
  entityConfig: EntityConfig,
  userId: string,
  teamId: string,
  body: Record<string, unknown>
): Promise<NextResponse | null> {
  if (!hasRoleFieldRules(entityConfig)) return null
  const role = await roleForFieldRules(entityConfig, userId, teamId)
  const forbidden = deniedWriteFields(entityConfig, role, body)
  if (forbidden.length === 0) return null
  return addCorsHeaders(
    createApiError(
      `Role '${role}' is not allowed to modify field(s): ${forbidden.join(', ')}`,
      403,
      { fields: forbidden },
      'FIELD_MODIFICATION_DENIED'
    ),
    request
  )
}

/**
 * The fields this caller may not use to filter, sort or search, nor receive: for a member, what `access.fieldVisibility`
 * hides from their team role; for a public request, what is not in `access.publicFields`. None for an admin bypass.
 */
async function hiddenFieldsFor(
  entityConfig: EntityConfig,
  userId: string | null,
  teamId: string | null,
  isBypass: boolean
): Promise<Set<string>> {
  if (isBypass) return new Set()
  if (userId === null) return anonymousHiddenFields(entityConfig)
  if (!entityConfig.access?.fieldVisibility?.length) return new Set()
  return hiddenFieldsForRole(entityConfig, await roleForFieldRules(entityConfig, userId, teamId))
}

// ==========================================
// PUBLIC FIELD FILTER
// ==========================================

/**
 * Filter entity data to only include publicFields when request is unauthenticated.
 * If entityConfig.access.publicFields is defined and userId is null (public request),
 * strips all fields not in the whitelist from the response data.
 * Authenticated requests (userId !== null) always receive full data.
 */
function filterPublicFields<T>(
  data: T,
  entityConfig: EntityConfig,
  userId: string | null
): T {
  const publicFields = entityConfig.access?.publicFields
  if (!publicFields || publicFields.length === 0 || userId !== null) {
    return data
  }

  const allowedSet = new Set(publicFields)

  const filterItem = (item: Record<string, unknown>): Record<string, unknown> => {
    const filtered: Record<string, unknown> = {}
    for (const key of allowedSet) {
      if (key in item) {
        filtered[key] = item[key]
      }
    }
    return filtered
  }

  if (Array.isArray(data)) {
    return data.map(item => filterItem(item as Record<string, unknown>)) as T
  }

  return filterItem(data as Record<string, unknown>) as T
}

// ==========================================
// TAXONOMY HELPER FUNCTIONS
// ==========================================

/**
 * Include taxonomies in entity data based on EntityConfig.taxonomies
 * Queries entity_taxonomy_relations and joins with taxonomies table
 */
async function includeTaxonomiesInData<T extends { id: string }>(
  entityConfig: EntityConfig,
  items: T[],
  userId: string | null
): Promise<T[]> {
  // Skip if taxonomies not enabled or no items
  if (!entityConfig.taxonomies?.enabled || !entityConfig.taxonomies?.types?.length || items.length === 0) {
    return items
  }

  const entityIds = items.map(item => item.id)
  const entityType = entityConfig.slug

  // Build a map of entityId -> taxonomies grouped by field
  const taxonomyMap: Record<string, Record<string, Array<{ id: string; name: string; slug: string; color?: string; icon?: string }>>> = {}

  // Query all taxonomy relations for these entities
  const placeholders = entityIds.map((_, i) => `$${i + 2}`).join(', ')
  const taxonomyQuery = `
    SELECT
      etr."entityId",
      etr."order",
      t.id,
      t.name,
      t.slug,
      t.type,
      t.color,
      t.icon
    FROM entity_taxonomy_relations etr
    JOIN taxonomies t ON etr."taxonomyId" = t.id
    WHERE etr."entityType" = $1
      AND etr."entityId" IN (${placeholders})
      AND t."isActive" = true
      AND t."deletedAt" IS NULL
    ORDER BY etr."order" ASC
  `

  const taxonomyResults = await queryWithRLS<{
    entityId: string
    order: number
    id: string
    name: string
    slug: string
    type: string
    color?: string
    icon?: string
  }>(taxonomyQuery, [entityType, ...entityIds], userId)

  // Group taxonomies by entityId and taxonomy type
  for (const row of taxonomyResults) {
    if (!taxonomyMap[row.entityId]) {
      taxonomyMap[row.entityId] = {}
    }

    // Find which field this taxonomy type belongs to
    const taxonomyTypeConfig: TaxonomyTypeConfig | undefined = entityConfig.taxonomies.types.find(tc => tc.type === row.type)
    if (taxonomyTypeConfig) {
      const fieldName = taxonomyTypeConfig.field
      if (!taxonomyMap[row.entityId][fieldName]) {
        taxonomyMap[row.entityId][fieldName] = []
      }
      taxonomyMap[row.entityId][fieldName].push({
        id: row.id,
        name: row.name,
        slug: row.slug,
        color: row.color,
        icon: row.icon,
      })
    }
  }

  // Add taxonomy fields to each item
  return items.map(item => {
    const itemTaxonomies = taxonomyMap[item.id] || {}

    // Initialize all taxonomy fields with empty arrays
    const taxonomyFields: Record<string, unknown[]> = {}
    for (const field of taxonomyResponseFields(entityConfig)) {
      taxonomyFields[field] = itemTaxonomies[field] || []
    }

    return {
      ...item,
      ...taxonomyFields,
    }
  })
}

/**
 * Process taxonomy relations for create/update operations
 * Handles inserting/updating entity_taxonomy_relations. Only taxonomies of the record's team, or without a team,
 * are linked; an id of another team's taxonomy is skipped.
 */
async function processTaxonomyRelations(
  entityConfig: EntityConfig,
  entityId: string,
  data: Record<string, unknown>,
  userId: string,
  teamId: string,
  isUpdate: boolean = false
): Promise<void> {
  // Skip if taxonomies not enabled
  if (!entityConfig.taxonomies?.enabled || !entityConfig.taxonomies?.types?.length) {
    return
  }

  const entityType = entityConfig.slug

  for (const taxonomyType of entityConfig.taxonomies.types) {
    const fieldName = taxonomyType.field
    const taxonomyIds = data[fieldName]

    // Skip if field not provided in request
    if (taxonomyIds === undefined) continue

    // For updates, delete existing relations first
    if (isUpdate) {
      await mutateWithRLS(
        `DELETE FROM entity_taxonomy_relations
         WHERE "entityType" = $1 AND "entityId" = $2
         AND "taxonomyId" IN (SELECT id FROM taxonomies WHERE type = $3)`,
        [entityType, entityId, taxonomyType.type],
        userId
      )
    }

    // Insert new relations
    if (Array.isArray(taxonomyIds) && taxonomyIds.length > 0) {
      for (let i = 0; i < taxonomyIds.length; i++) {
        const taxonomyId = typeof taxonomyIds[i] === 'object' && taxonomyIds[i] !== null
          ? (taxonomyIds[i] as { id: string }).id
          : taxonomyIds[i]

        await mutateWithRLS(
          `INSERT INTO entity_taxonomy_relations ("entityType", "entityId", "taxonomyId", "order")
           SELECT $1, $2, id, $4 FROM taxonomies
           WHERE id = $3 AND type = $5 AND ("teamId" IS NULL OR "teamId" = $6)`,
          [entityType, entityId, taxonomyId, i + 1, taxonomyType.type, teamId],
          userId
        )
      }
    }
  }
}

/**
 * Parse taxonomy filter parameters from URL
 * Supports both ?categoryId=xxx and ?taxonomy[type]=xxx formats
 */
function parseTaxonomyFilterParams(url: URL, entityConfig: EntityConfig): { taxonomyId?: string; taxonomyType?: string } | null {
  if (!entityConfig.taxonomies?.enabled) return null

  // Check for categoryId (legacy/convenience parameter)
  const categoryId = url.searchParams.get('categoryId')
  if (categoryId) {
    // Find the category taxonomy type
    const categoryType = entityConfig.taxonomies.types.find(t => t.type.includes('category'))
    if (categoryType) {
      return { taxonomyId: categoryId, taxonomyType: categoryType.type }
    }
  }

  // Check for taxonomyId parameter
  const taxonomyId = url.searchParams.get('taxonomyId')
  if (taxonomyId) {
    return { taxonomyId, taxonomyType: url.searchParams.get('taxonomyType') || undefined }
  }

  return null
}

/**
 * Get the database table name for an entity
 * Uses tableName if specified, otherwise falls back to slug
 */
function getTableName(entityConfig: EntityConfig): string {
  return entityConfig.tableName || entityConfig.slug
}

/**
 * Whether `fieldName` is a declared field of the entity.
 *
 * Every place that turns a caller-supplied name into a SQL identifier
 * (`?fields=`, `?fields=X&distinct=true`, `?sortBy=`, custom filters) MUST go
 * through this check first — an unvalidated name lands inside a quoted
 * identifier position and becomes a SQL injection vector (#96).
 */
function isEntityField(entityConfig: EntityConfig, fieldName: string): boolean {
  return entityConfig.fields.some((field: EntityField) => field.name === fieldName)
}

// ==========================================
// LIST PARAMETER VALIDATION (#97)
// ==========================================

/**
 * Query-string keys the list handler (or the helpers it delegates to)
 * consumes itself. Anything else is treated as a custom field filter and MUST
 * name a declared entity field — unknown keys are rejected with 400 instead
 * of being silently dropped.
 *
 * Legacy / client-side keys that existing callers send and that this handler
 * does not act on — reserved so they keep working instead of becoming 400s:
 * - `meta`, `includeMeta`, `userId`: sent by EntityApiClient.list
 *   (lib/api/entities.ts) and older clients; metadata is requested via `metas`.
 * - `userFiltered`: sent by SimpleRelationSelect for distinct lookups.
 * - `sort` / `order`: aliases of `sortBy` / `sortOrder` (PublicEntityGrid).
 */
const LIST_RESERVED_PARAMS = new Set([
  'page', 'limit', 'fields', 'distinct', 'ids', 'parentId', 'search', 'searchField',
  'sortBy', 'sortOrder', 'sort', 'order', 'child', 'meta', 'metas',
  'includeMeta', 'userId', 'from', 'to', 'dateField', 'userFiltered',
])

/** Taxonomy filter params, accepted only when the entity has taxonomies enabled. */
const TAXONOMY_FILTER_PARAMS = ['categoryId', 'taxonomyId', 'taxonomyType']

/** Fields `?search=` matches against (any that the entity declares). */
export const SEARCHABLE_FIELDS = ['name', 'title', 'slug', 'content']

/** Most fields one request may list in `?searchField=`. */
const MAX_SEARCH_FIELDS = 5

/** Field types whose value is text a person types: the ones `?searchField=` may add to the search. */
const SEARCHABLE_TEXT_TYPES = ['text', 'textarea', 'email', 'url', 'phone', 'markdown', 'richtext']

/**
 * The fields `?searchField=` may name: text fields of the entity (declared, `api.searchable` not false), and the
 * default search fields it declares. It comes only from the entity's own config; the caller's value is compared with
 * it and never reaches SQL otherwise.
 */
export function searchFieldAllowlist(entityConfig: EntityConfig): string[] {
  return entityConfig.fields
    .filter((field: EntityField) => SEARCHABLE_FIELDS.includes(field.name) || (SEARCHABLE_TEXT_TYPES.includes(field.type) && field.api?.searchable !== false))
    .map((field: EntityField) => field.name)
}

/** Base columns every entity table has that may be used for `?sortBy=`. */
const SORTABLE_BASE_FIELDS = ['id', 'createdAt', 'updatedAt', 'teamId']

/** A bare calendar day (no time component), e.g. `2026-01-15`. */
const BARE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ==========================================
// BODY HANDLING (#97)
// ==========================================

/**
 * Keys of a create/update body that the handler consumes itself rather than
 * through the entity schema: the row owner/team (stamped from auth), and the
 * taxonomy relation arrays (persisted via processTaxonomyRelations). They are
 * removed before Zod validation so the strict entity schema only judges the
 * caller's field payload.
 */
function omitHandlerManagedKeys(
  entityConfig: EntityConfig,
  data: Record<string, unknown>
): Record<string, unknown> {
  const managed = new Set(['userId', 'teamId'])
  if (entityConfig.taxonomies?.enabled) {
    for (const taxonomyType of entityConfig.taxonomies.types ?? []) {
      managed.add(taxonomyType.field)
    }
  }
  return Object.fromEntries(Object.entries(data).filter(([key]) => !managed.has(key)))
}

/**
 * Human-readable summary for a failed body validation. Unknown keys get
 * called out by name so a typo'd field is obvious from the message alone.
 */
function validationErrorMessage(issues: Array<{ code: string; keys?: string[] }>): string {
  const unknownKeys = issues
    .filter(issue => issue.code === 'unrecognized_keys')
    .flatMap(issue => issue.keys ?? [])
  return unknownKeys.length > 0
    ? `Unknown field(s): ${unknownKeys.join(', ')}`
    : 'Validation error'
}

// ==========================================
// DATABASE CONSTRAINT ERRORS (#97)
// ==========================================

interface PgConstraintError {
  code: string
  constraint?: string
  detail?: string
  table?: string
}

function asPgError(error: unknown): PgConstraintError | null {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string') {
    return error as PgConstraintError
  }
  return null
}

/**
 * Map a PostgreSQL integrity-constraint error (SQLSTATE class 23) to a
 * client-facing response, or null when the error is not one of those.
 *
 * - 23505 unique_violation      → 409 UNIQUE_CONSTRAINT_VIOLATION
 * - 23514 check_violation       → 422 CHECK_CONSTRAINT_VIOLATION
 * - 23503 foreign_key_violation → 409 on delete (row still referenced),
 *                                 422 on create/update (dangling reference)
 *
 * Anything else falls through to the generic 500 in the caller. A CHECK
 * violation is an application-level rule the caller can satisfy by changing
 * the input, so it must not be reported as a server fault.
 */
function mapConstraintViolation(
  error: unknown,
  operation: 'create' | 'update' | 'delete'
): ReturnType<typeof createApiError> | null {
  const pgError = asPgError(error)
  if (!pgError) return null
  const { constraint, detail, table } = pgError

  switch (pgError.code) {
    case '23505': {
      // The columns name what to change. pg's detail is `Key (slug)=(my-post) already exists.`, but it leaves the detail out
      // when the conflicting row is one the caller's RLS cannot read (another team's), so the name pg gives the index,
      // `<table>_<columns>_key` or `_idx`, is the second source
      const columns = /^Key \(([^)]+)\)=/.exec(detail ?? '')?.[1]
        ?? (table && constraint?.startsWith(`${table}_`) && /_(?:key|idx)$/.test(constraint) ? constraint.slice(table.length + 1, constraint.lastIndexOf('_')).replace(/_/g, ', ') : undefined)
      return createApiError(
        columns ? `A record with this ${columns} already exists` : 'A record with this value already exists',
        409,
        { constraint, detail },
        'UNIQUE_CONSTRAINT_VIOLATION'
      )
    }
    case '23514':
      // `detail` for a CHECK violation echoes the whole failing row; only the
      // constraint identity is useful (and safe) to return.
      return createApiError(
        constraint
          ? `Value rejected by check constraint "${constraint}"`
          : 'Value rejected by a database check constraint',
        422,
        { constraint, table },
        'CHECK_CONSTRAINT_VIOLATION'
      )
    case '23503':
      // `detail` names the other table and the key; it goes to the server log, not to the caller
      console.error(`[generic-handler] foreign key violation on ${operation}:`, { constraint, table, detail })
      if (operation === 'delete') {
        return createApiError(
          'Cannot delete: this record is referenced by other records',
          409,
          undefined,
          'FOREIGN_KEY_VIOLATION'
        )
      }
      return createApiError('Referenced record does not exist', 422, { constraint }, 'FOREIGN_KEY_VIOLATION')
    default:
      return null
  }
}

/**
 * HTTP status to use when a `before_*` entity hook rejects a write by
 * throwing. A hook may attach a numeric 4xx `status` (or `statusCode`) to the
 * error to pick the response code (e.g. 403 for an ownership violation);
 * anything else is reported as a 400 — never a 500, since a hook rejection is
 * a validation outcome the caller can act on, not a server fault.
 */
function hookRejectionStatus(error: unknown): number {
  if (error && typeof error === 'object') {
    const candidate = (error as { status?: unknown; statusCode?: unknown }).status
      ?? (error as { statusCode?: unknown }).statusCode
    if (typeof candidate === 'number' && candidate >= 400 && candidate < 500) {
      return candidate
    }
  }
  return 400
}

/**
 * Get team ID from request headers
 * Team context is required for entity operations (Phase 2)
 */
function getTeamIdFromRequest(request: NextRequest): string | null {
  return request.headers.get('x-team-id')
}

/**
 * Check if request comes from the builder interface
 * Used to allow blocks field for builder-enabled entities
 */
function isBuilderRequest(request: NextRequest): boolean {
  return request.headers.get('x-builder-source') === 'true'
}

// ==========================================
// OWNERSHIP FILTER (role-based record scoping)
// ==========================================

/**
 * Result of ownership filter resolution.
 *
 * - `{ applies: false }` — the current user's role is NOT restricted; they see
 *   all records.
 * - `{ applies: true, field, value }` — the query must add `WHERE field = value`
 *   to scope results to the user's own records.
 * - `{ applies: true, field, value: null }` — the user has a restricted role but
 *   no linked record was found; return an empty result set to avoid leaking data.
 */
type OwnershipFilterResult =
  | { applies: false }
  | { applies: true; field: string; value: string | null }

/**
 * Resolve the ownership filter for the current request.
 *
 * Checks whether the authenticated identity's team role is one of the roles
 * listed in `entityConfig.access.ownershipFilter.roles`.  If so, looks up the
 * linked record (resolved via `linkedBy` config where `userField = userId`)
 * and returns the filter value to append to the query.
 *
 * Runs identically for session and API-key auth — both resolve to a real
 * `team_members` role for `userId`/`teamId`, and there is nothing
 * auth-type-specific about the ownership check itself. Only an admin bypass
 * skips it (a superadmin/service-context request is not scoped by any single
 * team role).
 */
async function resolveOwnershipFilter(
  entityConfig: EntityConfig,
  userId: string,
  teamId: string,
  isBypass: boolean
): Promise<OwnershipFilterResult> {
  const ownershipFilter = entityConfig.access?.ownershipFilter
  if (!ownershipFilter) return { applies: false }

  // Admin bypass: no role-based restriction.
  if (isBypass) return { applies: false }

  // Get the user's team role
  const memberRow = await queryOneWithRLS<{ role: string }>(
    'SELECT role FROM "team_members" WHERE "teamId" = $1 AND "userId" = $2',
    [teamId, userId],
    userId
  )

  if (!memberRow) return { applies: false }

  const userRole = memberRow.role
  if (!ownershipFilter.roles.includes(userRole)) {
    // Role is not restricted — unrestricted access
    return { applies: false }
  }

  // Direct-field ownership: the entity row already carries the owner id, so the
  // filter value is simply the current user's id — no linked lookup needed.
  if (!ownershipFilter.linkedBy) {
    return { applies: true, field: ownershipFilter.field, value: userId }
  }

  // Linked ownership: resolve the filter value from a linked record.
  // `deletedAt IS NULL` is only appended when the linked table is soft-deletable
  // (softDelete !== false). Entities without a `deletedAt` column set
  // `softDelete: false` to avoid a 42703 (undefined column) error.
  const { table, userField, valueField, softDelete } = ownershipFilter.linkedBy
  const softDeleteClause = softDelete === false ? '' : ' AND "deletedAt" IS NULL'
  const linkedRow = await queryOneWithRLS<Record<string, string>>(
    `SELECT "${valueField}" FROM "${table}" WHERE "${userField}" = $1 AND "teamId" = $2${softDeleteClause}`,
    [userId, teamId],
    userId
  )

  const filterValue = linkedRow ? linkedRow[valueField] ?? null : null
  return { applies: true, field: ownershipFilter.field, value: filterValue }
}

/**
 * The WHERE conditions (on alias `t`) and bound values that select record `id` only when the caller may read it:
 * the team, the owner for a non-shared entity, the role-based ownership filter and soft delete — what a by-id
 * read applies. `null` when an ownership filter applies and the caller has no linked record (nothing is visible).
 */
async function visibleRecordScope(
  entityConfig: EntityConfig,
  id: string,
  { userId, teamId, isBypass }: { userId: string | null; teamId: string | null; isBypass: boolean }
): Promise<{ where: string[]; params: unknown[] } | null> {
  const params: unknown[] = [id]
  const where = ['t.id = $1']

  // Team isolation (Phase 2)
  if (teamId) where.push(`t."teamId" = $${params.push(teamId)}`)

  // Private to its owner unless shared; an admin bypass sees every user's records
  if (userId && !entityConfig.access?.shared && !isBypass) where.push(`t."userId" = $${params.push(userId)}`)

  if (userId && teamId) {
    const ownership = await resolveOwnershipFilter(entityConfig, userId, teamId, isBypass)
    if (ownership.applies) {
      if (ownership.value === null) return null
      where.push(`t."${ownership.field}" = $${params.push(ownership.value)}`)
    }
  }

  if (entityConfig.table?.softDelete && !isBypass) where.push(`t."deletedAt" IS NULL`)

  return { where, params }
}

/**
 * A relation id must name a record the caller can see (#343); the check lives in `relation-references` and is shared
 * with GenericEntityService. Here it becomes the 400 `INVALID_REFERENCE`. An API key (`external`) is told the same
 * about any id of an entity closed to external callers, so the answer never says whether such an id exists (#346).
 */
async function rejectInvisibleRelations(
  fields: EntityField[],
  data: Record<string, unknown>,
  userId: string,
  request: NextRequest,
  external: boolean
): Promise<NextResponse | null> {
  const field = await findInvalidRelationField(fields, data, userId, { external })
  return !field ? null : addCorsHeaders(
    createApiError(`Field '${field}' refers to a record that does not exist or is not available`, 400, undefined, 'INVALID_REFERENCE'),
    request
  )
}

/**
 * An `access.api` object turns generic operations off (#376): the route answers 405 with an `Allow` header that
 * lists the methods still enabled. It runs before authentication, the body and the data layer, so a session and an
 * API key get the same answer. Returns null when the operation is served. Method-to-operation mapping and the
 * child-route rule live in lib/entities/api-access.
 */
async function rejectDisabledOperation(
  entityConfig: EntityConfig,
  operation: ApiOperation,
  route: ApiRouteKind,
  request: NextRequest
): Promise<NextResponse | null> {
  if (isApiOperationEnabled(entityConfig, operation)) return null
  const response = createApiError('Operation not supported for this entity', 405, undefined, 'METHOD_NOT_ALLOWED')
  response.headers.set('Allow', allowedMethods(entityConfig, route).join(', '))
  return addCorsHeaders(response, request)
}

/**
 * `access.api: false` closes the entity to external callers: a request that
 * authenticated with an API key (even one that then failed scope enforcement)
 * gets the same 404 as a slug that does not exist, for every route of this handler.
 * `code` is the error code the caller's own "not found" answer carries.
 * Session requests (the dashboard) are unaffected. Returns null when allowed.
 */
async function rejectApiKeyOnClosedEntity(
  authResult: DualAuthResult,
  entityConfig: EntityConfig,
  request: NextRequest,
  code?: string
): Promise<NextResponse | null> {
  if (authResult.type !== 'api-key' || entityConfig.access?.api !== false) return null
  return addCorsHeaders(createApiError('Entity not found', 404, undefined, code), request)
}

/**
 * Check entity-level, team-role-based permissions for the authenticated
 * identity — session user, or API-key owner (API keys carry the same real
 * `users.id` a session would, resolved to a `team_members` role the same
 * way). This runs IN ADDITION to the coarse `<slug>:read/write/delete` scope
 * check the auth entry point already performs — each handler declares the
 * entity scope via `authenticateRequest(request, { requiredScope })`, which
 * fails closed for API keys (#93) — so API-key auth gets both layers,
 * matching what session auth always had.
 * Returns null if allowed, or a NextResponse with 403 if denied.
 */
async function checkAuthPermission(
  authResult: DualAuthResult,
  entitySlug: string,
  action: string,
  teamId: string,
  request: NextRequest
): Promise<NextResponse | null> {
  if (!authResult.user?.id) return null

  const permission = `${entitySlug}.${action}` as Permission
  try {
    const allowed = await checkPermission(authResult.user.id, teamId, permission)
    if (!allowed) {
      const response = createApiError(
        `Permission denied: insufficient permissions for ${entitySlug}.${action}`,
        403,
        undefined,
        'PERMISSION_DENIED'
      )
      return addCorsHeaders(response, request)
    }
  } catch (error) {
    // FAIL CLOSED. A thrown error here is a genuine failure (e.g. a DB outage):
    // `checkPermission` returns `false` (it does not throw) for unregistered
    // permissions, so this catch only fires on real errors — which must NEVER
    // grant access. Surface a 500-class code so a transient DB failure is not
    // mislabeled as a clean authorization denial.
    console.error(`[GenericHandler] Permission check errored for ${entitySlug}.${action}:`, error)
    const response = createApiError(
      `Permission check failed for ${entitySlug}.${action}`,
      500,
      undefined,
      'PERMISSION_CHECK_FAILED'
    )
    return addCorsHeaders(response, request)
  }
  return null
}

/**
 * Validate that user is a member of the specified team
 * Returns true if user is a member, false otherwise
 */
async function validateTeamMembership(userId: string, teamId: string): Promise<boolean> {
  try {
    const member = await queryOneWithRLS<{ id: string }>(
      // A membership of a deleted team (a join that raced its deletion) grants nothing
      `SELECT id FROM "team_members" WHERE "teamId" = $1 AND "userId" = $2
         AND EXISTS (SELECT 1 FROM "teams" WHERE id = $1 AND "deletedAt" IS NULL)`,
      [teamId, userId],
      userId
    )
    return !!member
  } catch (error) {
    console.error('[GenericHandler] Error validating team membership:', error)
    return false
  }
}

/**
 * Validate team context with admin bypass support
 * Returns { valid: true, teamId, isBypass } or { valid: false, error: NextResponse }
 *
 * Admin bypass allows:
 * - If teamId provided: filter by that team (no membership check, skip userId filter)
 * - If teamId not provided: cross-team access (all teams, skip userId filter)
 *
 * The isBypass flag is used to skip userId filter in query building,
 * enabling admins to see all records regardless of ownership.
 */
async function validateTeamContextWithBypass(
  request: NextRequest,
  authResult: DualAuthResult,
  userId: string
): Promise<{ valid: true; teamId: string | null; isBypass: boolean } | { valid: false; error: NextResponse }> {
  const teamId = getTeamIdFromRequest(request)

  // Check if user can bypass team validation
  const canBypass = await canBypassTeamContext(authResult, request)

  if (canBypass) {
    // Admin bypass: teamId is optional
    // - If provided: filter by that team (no membership check)
    // - If not provided: cross-team access (all teams)
    // isBypass = true means skip userId filter too (see all records)
    return { valid: true, teamId, isBypass: true }
  }

  // Normal flow: require teamId and membership
  if (!teamId) {
    const response = createApiError(
      'Team context required. Include x-team-id header.',
      400,
      undefined,
      'TEAM_CONTEXT_REQUIRED'
    )
    return { valid: false, error: await addCorsHeaders(response) }
  }

  const isMember = await validateTeamMembership(userId, teamId)
  if (!isMember) {
    const response = createApiError(
      'Access denied: You are not a member of this team',
      403,
      undefined,
      'TEAM_ACCESS_DENIED'
    )
    return { valid: false, error: await addCorsHeaders(response) }
  }

  return { valid: true, teamId, isBypass: false }
}

// ==========================================
// AUDIT LOGGING (#105)
// ==========================================

/**
 * Run a handler implementation and record the outcome in api_audit_log.
 *
 * The implementation receives a mutable AuditContext and stores the
 * DualAuthResult in it as soon as the request is authenticated; whatever
 * status the handler ends up returning (200, 403, 429, 500…) is logged against
 * that principal. Unauthenticated requests are not logged (no principal).
 *
 * Logging is fire-and-forget: it is started before the response is returned
 * but never awaited, and logGenericHandlerUsage swallows its own errors, so a
 * failing audit write can never turn a successful response into an error.
 */
async function runWithAuditLog(
  request: NextRequest,
  run: (audit: AuditContext) => Promise<NextResponse>
): Promise<NextResponse> {
  const startedAt = Date.now()
  const audit: AuditContext = { auth: null }
  let statusCode = 500
  try {
    const response = await run(audit)
    statusCode = response.status
    return response
  } finally {
    logGenericHandlerUsage(audit.auth, request, statusCode, Date.now() - startedAt).catch(error => {
      console.error('[generic-handler:audit] unexpected audit failure:', error)
    })
  }
}

/**
 * Generic LIST handler (GET /api/v1/[entity])
 */
export async function handleGenericList(request: NextRequest): Promise<NextResponse> {
  return runWithAuditLog(request, audit => handleGenericListImpl(request, audit))
}

async function handleGenericListImpl(request: NextRequest, audit: AuditContext): Promise<NextResponse> {
  try {
    // Resolve entity from URL
    const resolution = await resolveEntityFromUrl(request.nextUrl.pathname)

    if (!resolution.isValidEntity || !resolution.entityConfig) {
      const response = createApiError('Entity not found', 404)
      return addCorsHeaders(response, request)
    }

    // Check if entity supports list operation
    if (!validateEntityOperation(resolution.entityConfig, 'list')) {
      const response = createApiError('List operation not supported for this entity', 405)
      return addCorsHeaders(response, request)
    }

    const listDisabled = await rejectDisabledOperation(resolution.entityConfig, 'read', 'collection', request)
    if (listDisabled) return listDisabled

    // Authenticate request. The entity's `:read` scope is declared at the entry
    // point, which rejects an API key lacking it (fail closed, #93).
    const authResult = await authenticateRequest(request, { requiredScope: `${resolution.entityConfig.slug}:read` })
    audit.auth = authResult
    const apiClosed = await rejectApiKeyOnClosedEntity(authResult, resolution.entityConfig, request)
    if (apiClosed) return apiClosed
    let userId: string | null = null
    let teamId: string | null = null
    let isBypass = false  // Track if admin bypass is active (skip userId filter)

    // A presented API key that failed scope enforcement never degrades to
    // public access — it gets the entry point's 403.
    if (!authResult.success && authResult.type === 'api-key') {
      return addCorsHeaders(createAuthFailureResponse(authResult), request)
    }

    // For public entities, allow read access without authentication
    if (!authResult.success && resolution.entityConfig.access?.public) {
      // userId remains null for public access (no RLS filtering)
      teamId = request.headers.get('x-team-id') ?? null
    } else if (!authResult.success) {
      return createAuthFailureResponse(authResult)
    } else {
      // Authenticated request - check rate limits
      if (authResult.rateLimitResponse) {
        return authResult.rateLimitResponse as NextResponse
      }

      userId = authResult.user!.id

      // Validate team context with admin bypass support
      const teamValidation = await validateTeamContextWithBypass(request, authResult, userId)
      if (teamValidation.valid === false) {
        return teamValidation.error
      }
      teamId = teamValidation.teamId
      isBypass = teamValidation.isBypass

      // Entity-level, team-role-based permission check — runs for both
      // session and API-key auth, in addition to the coarse `:read` scope
      // check above. Skipped for admin bypass (superadmin/developer), who
      // are authorized at the platform level. A member without `entity.list`
      // → 403.
      if (!isBypass && teamId) {
        const permDenied = await checkAuthPermission(authResult, resolution.entityConfig.slug, 'list', teamId, request)
        if (permDenied) return permDenied
      }
    }

    // Read the page with the same rules the dashboard's server read uses (listEntityRecords)
    const page = await listEntityRecords({ entityConfig: resolution.entityConfig, entityName: resolution.entityName, url: new URL(request.url), userId, teamId, isBypass, request })
    if (!('meta' in page)) return page
    return addCorsHeaders(createApiResponse(page.data, page.meta), request)
  } catch (error) {
    console.error('Error in generic list handler:', error)
    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, request)
  }
}

/** One page of a list, as `GET /api/v1/<slug>` answers it (`data`, and `info` without its timestamp). */
export interface ListEntityPage {
  data: unknown[]
  meta: ReturnType<typeof createPaginationMeta>
}

/**
 * The read behind `GET /api/v1/<slug>` once the caller is known: the list parameters of `url` (pagination, filters,
 * search, sort, `fields`, `distinct`, `ids`), the fields the caller's role may not see (#325), the read hooks, and the
 * team, owner, ownership, soft-delete and published-only filters. The handler resolves who asks (session or API key,
 * team context, bypass, the `<slug>.list` permission) and then calls this; the dashboard list page reads its first page
 * through the same function (readEntityListFirstPage, #574), so both answer with one set of rules.
 *
 * Returns the page, or the response a rejected parameter gets (`request` only sets its CORS headers).
 */
export async function listEntityRecords({ entityConfig, entityName, url, userId, teamId, isBypass, request }: {
  entityConfig: EntityConfig
  entityName: string
  url: URL
  userId: string | null
  teamId: string | null
  isBypass: boolean
  request?: NextRequest
}): Promise<ListEntityPage | NextResponse> {
  const params = { url: url.href }

  // Parse request parameters
  const pagination = parsePaginationParams(params)
  const metaParams = parseMetaParams(params)

  // Parse field filtering and distinct parameters
  const fieldsParam = url.searchParams.get('fields')
  const distinctParam = url.searchParams.get('distinct') === 'true'

  // Handle both comma-separated and multiple query params for IDs
  // Example: ?ids=id1,id2,id3 OR ?ids=id1&ids=id2&ids=id3
  const idsFromParams = url.searchParams.getAll('ids')
  const specificIds = idsFromParams.length > 0
      ? idsFromParams.flatMap(param => param.split(',').map(id => id.trim())).filter(Boolean)
      : null

  // Parse custom filters (any searchParam that isn't a known param)
  // Supports both repeated params (?status=a&status=b) and comma-separated (?status=a,b)
  const customFilters: Record<string, string[]> = {}
  url.searchParams.forEach((value, key) => {
    if (!LIST_RESERVED_PARAMS.has(key) && value) {
      if (!customFilters[key]) {
        customFilters[key] = []
      }
      // Support comma-separated values (e.g., "draft,published" -> ['draft', 'published'])
      const values = value.includes(',') ? value.split(',').map(v => v.trim()) : [value]
      customFilters[key].push(...values)
    }
  })

  // Build dynamic query from entity configuration

  // #325: the fields this caller's role may not see. They are also not usable to filter, sort or search, which
  // would tell the caller their values (the checks below treat them as fields that do not exist).
  const hiddenFields = await hiddenFieldsFor(entityConfig, userId, teamId, isBypass)
  const userFilterKeys = Object.keys(customFilters)

  // #114: let plugins / declared EntityConfig.hooks add extra filter
  // key/value pairs to the effective query (e.g. a business-rule scoping
  // filter) before the parameter validation below runs. Read hooks shape
  // the query rather than reject it, so any key one adds flows through the
  // SAME isEntityField/INVALID_FILTER validation as a user-supplied param.
  const shapedQuery = await beforeEntityRead(entityConfig.slug, { ...customFilters }, userId ?? undefined)
  for (const [key, value] of Object.entries(shapedQuery)) {
    customFilters[key] = Array.isArray(value) ? value.map(String) : [String(value)]
  }

  // ── #97: reject unknown / unsupported list parameters up front ─────────
  // Each of these used to degrade silently into a plausible-looking 200
  // (filter dropped, search ignored, default sort) — indistinguishable from
  // a correct answer for an automated caller.

  // Custom filter keys must be declared entity fields (or, for
  // taxonomy-enabled entities, the taxonomy filter params).
  // Without a session, only the taxonomies whose field is public count: the parameters need one of them, and the filter below is narrowed to them
  const anonymous = userId === null
  const taxonomyTypes = entityConfig.taxonomies?.enabled ? entityConfig.taxonomies.types ?? [] : []
  const visibleTaxonomyTypes = anonymous ? taxonomyTypes.filter(type => !hiddenFields.has(type.field)).map(type => type.type) : []
  const narrowTaxonomies = anonymous && visibleTaxonomyTypes.length < taxonomyTypes.length
  const taxonomyFilterParams = entityConfig.taxonomies?.enabled && !(narrowTaxonomies && visibleTaxonomyTypes.length === 0) ? TAXONOMY_FILTER_PARAMS : []
  const invalidFilterKeys = Object.keys(customFilters).filter(
    key => !isEntityField(entityConfig, key) && !taxonomyFilterParams.includes(key)
      || (userFilterKeys.includes(key) && hiddenFields.has(key))
  )
  if (anonymous && url.searchParams.get('parentId') && hiddenFields.has('parentId')) invalidFilterKeys.push('parentId')
  if (invalidFilterKeys.length > 0) {
    const response = createApiError(
      `Unknown filter parameter(s) for ${entityConfig.slug}: ${invalidFilterKeys.join(', ')}`,
      400,
      {
        invalidKeys: invalidFilterKeys,
        allowedKeys: [...entityConfig.fields.map((f: EntityField) => f.name).filter(name => !hiddenFields.has(name)), ...taxonomyFilterParams],
      },
      'INVALID_FILTER'
    )
    return addCorsHeaders(response, request)
  }

  // `search` matches name/title/slug/content, and the fields `searchField` names (a relation select asks for its
  // titleField, a people list for first name, last name and email): a comma-separated list and/or a repeated
  // parameter, at most MAX_SEARCH_FIELDS. Every name is checked against the entity's own fields, and an entity with
  // nothing to search says so instead of returning every row.
  const searchParam = url.searchParams.get('search')
  const searchFieldParams = [...new Set(url.searchParams.getAll('searchField').flatMap(value => value.split(',')).map(name => name.trim()).filter(Boolean))]
  const allowedSearchFields = searchFieldAllowlist(entityConfig).filter(name => !hiddenFields.has(name))
  if (searchFieldParams.length > MAX_SEARCH_FIELDS) {
    const response = createApiError(
      `searchField accepts at most ${MAX_SEARCH_FIELDS} fields, got ${searchFieldParams.length}`,
      400,
      { maxFields: MAX_SEARCH_FIELDS, allowedKeys: allowedSearchFields },
      'TOO_MANY_SEARCH_FIELDS'
    )
    return addCorsHeaders(response, request)
  }
  // the names written into SQL are the config's own, found by the caller's string, never the caller's string
  const invalidSearchFields = searchFieldParams.filter(name => !allowedSearchFields.includes(name))
  if (invalidSearchFields.length > 0) {
    const response = createApiError(
      `Unknown search field for ${entityConfig.slug}: ${invalidSearchFields.join(', ')}`,
      400,
      { invalidKeys: invalidSearchFields, allowedKeys: allowedSearchFields },
      'INVALID_SEARCH_FIELD'
    )
    return addCorsHeaders(response, request)
  }
  const extraSearchFields = allowedSearchFields.filter(name => searchFieldParams.includes(name))
  const searchableFields = [...new Set([...SEARCHABLE_FIELDS.filter(name => isEntityField(entityConfig, name) && !hiddenFields.has(name)), ...extraSearchFields])]
  if (searchParam && searchTermLength(searchParam.trim()) > MAX_SEARCH_TERM_LENGTH) {
    const response = createApiError(
      `The search term is too long: at most ${MAX_SEARCH_TERM_LENGTH} characters`,
      400,
      { maxLength: MAX_SEARCH_TERM_LENGTH },
      'SEARCH_TERM_TOO_LONG'
    )
    return addCorsHeaders(response, request)
  }
  if (searchParam && searchParam.trim() !== '' && searchableFields.length === 0) {
    const response = createApiError(
      `Entity ${entityConfig.slug} has no searchable field (${SEARCHABLE_FIELDS.join(', ')}); the search parameter is not supported`,
      400,
      { searchableFields: SEARCHABLE_FIELDS },
      'SEARCH_NOT_SUPPORTED'
    )
    return addCorsHeaders(response, request)
  }

  // `sortBy` (alias `sort`) must be an entity field or a base column — it is
  // interpolated as an identifier, so this check is also the SQL-injection guard.
  const sortByParam = url.searchParams.get('sortBy') || url.searchParams.get('sort')
  const sortHidden = (name: string) => hiddenFields.has(name) && !(anonymous && ANONYMOUS_SORT_COLUMNS.includes(name))
  if (sortByParam && (sortHidden(sortByParam) || !isEntityField(entityConfig, sortByParam) && !SORTABLE_BASE_FIELDS.includes(sortByParam))) {
    const response = createApiError(
      `Invalid sortBy field for ${entityConfig.slug}: ${sortByParam}`,
      400,
      { allowedFields: [...SORTABLE_BASE_FIELDS, ...entityConfig.fields.map((f: EntityField) => f.name)].filter(name => !sortHidden(name)) },
      'INVALID_SORT_FIELD'
    )
    return addCorsHeaders(response, request)
  }

  // Determine which fields to select
  let fields: string
  if (fieldsParam && distinctParam) {
    // For distinct field queries (like relation-prop), handle specially
    const fieldName = fieldsParam

    // #96: the name is interpolated as a SQL identifier below (and inside
    // handleDistinctJsonbField), so it must be a declared entity field.
    if (!isEntityField(entityConfig, fieldName) || hiddenFields.has(fieldName)) {
      const response = createApiError(
        `Invalid field for distinct query: ${fieldName}`,
        400,
        undefined,
        'INVALID_FIELD'
      )
      return addCorsHeaders(response, request)
    }

    const isJsonbField = fieldName === 'contentLanguages' || fieldName === 'brandValues' || fieldName === 'hashtags'

    if (isJsonbField) {
      // JSONB array field - extract elements and return distinct values
      return handleDistinctJsonbField(entityConfig, fieldName, url, userId, parsePaginationParams(params, 50).limit)
    } else {
      // Regular field - return distinct values
      fields = `DISTINCT "${fieldName}" as value, "${fieldName}" as label, '${entityConfig.slug}' as "entityType"`
    }
  } else if (fieldsParam) {
    // Specific fields requested
    const requestedFields = fieldsParam.split(',').map(f => f.trim())
    const validFields = requestedFields.filter(fieldName => isEntityField(entityConfig, fieldName) && !hiddenFields.has(fieldName))

    fields = ['id', ...validFields]
        .map(fieldName => {
          const columnName = /[A-Z]/.test(fieldName) ? `"${fieldName}"` : fieldName
          return `t.${columnName}`
        })
        .join(', ')
  } else {
    // All fields (default behavior)
    // Always include system fields (id, userId, teamId, createdAt, updatedAt) even if not in entity fields config
    // (blocks for builder entities, the soft-delete markers when table.softDelete is on: described once in
    // portable/response-shape, which the generated API contracts read too)
    const systemFields = entityResponseSystemColumns(entityConfig, { includeSoftDelete: true })

    const configFields = entityConfig.fields
        .map((field: EntityField) => {
          // Add quotes for camelCase fields (any field with uppercase letters)
          const columnName = /[A-Z]/.test(field.name) ? `"${field.name}"` : field.name
          return `t.${columnName}`
        })

    const systemFieldsFormatted = systemFields.map(fieldName => {
      const columnName = /[A-Z]/.test(fieldName) ? `"${fieldName}"` : fieldName
      return `t.${columnName}`
    })

    fields = [...systemFieldsFormatted, ...configFields].join(', ')

    // Add usageCount for patterns entity (computed field)
    if (entityConfig.slug === 'patterns') {
      fields += ', COALESCE(pu.usage_count, 0)::int as "usageCount"'
    }
  }

  // Build query based on access type and request type
  let query: string
  let queryParams: unknown[]
  let paramIndex = 1

  // Extract date range parameters early so they're available for both main query and count query
  const fromDate = url.searchParams.get('from')
  const toDate = url.searchParams.get('to')
  const dateFieldName = url.searchParams.get('dateField')

  // ===================================================================================
  // PUBLIC ACCESS LOGIC FOR PUBLISHED CONTENT
  // ===================================================================================
  // For public entities (access.public: true) with status=published filter:
  // - Skip userId filter to allow cross-user access
  // - Enables blog-style viewing where anyone can read published posts
  // - Dashboard access (without status=published) still filters by userId
  //
  // Security: Only LIST operations with explicit status=published filter skip the filter
  // - READ by ID still requires userId match (prevents accessing unpublished content)
  // - CREATE/UPDATE/DELETE always require userId match
  // ===================================================================================
  const isPublicEntity = entityConfig.access?.public === true
  const requestingPublishedOnly = customFilters['status']?.includes('published')
  const skipUserFilter = isPublicEntity && requestingPublishedOnly

  if (skipUserFilter && process.env.NODE_ENV === 'development') {
    debugLog(`[GenericHandler] Public access mode: skipping userId filter for ${entityConfig.slug} (status=published)`)
  }

  // Anonymous requests to a public entity have no userId to gate on (the
  // filter above only ever applies `if (userId && ...)`), so requestingPublishedOnly
  // was never actually enforced server-side — it only decided whether to skip
  // an ownership filter that already didn't apply. An unauthenticated caller
  // could omit `status=published` entirely (or ask for `status=draft`) and see
  // every row regardless of status, team, or owner (#171). Force the
  // constraint here instead of trusting the caller's own filter intent.
  const forcePublishedOnly = isPublicEntity
    && userId === null
    && entityConfig.fields.some((f: EntityField) => f.name === 'status')
  // ...and, for an entity that schedules its items, only those whose publishedAt has come (#542)
  const publishedAtRule = forcePublishedOnly ? publishedAtClause(entityConfig, 't.') : ''

  // Get table name (uses tableName if specified, otherwise slug)
  const tableName = getTableName(entityConfig)

  // Parse taxonomy filter early so it's available for all query branches
  const taxonomyFilter = parseTaxonomyFilterParams(url, entityConfig)

  // Resolve ownership filter early so it's available for all query branches.
  // Only applies when userId and teamId are both present (authenticated, non-bypass).
  let ownershipFilter: OwnershipFilterResult = { applies: false }
  if (userId && teamId) {
    ownershipFilter = await resolveOwnershipFilter(
      entityConfig,
      userId,
      teamId,
      isBypass
    )
  }

  // If ownership filter applies but no linked record exists, return empty list immediately
  // to avoid leaking records that belong to other linked entities.
  if (ownershipFilter.applies && ownershipFilter.value === null) {
    return { data: [], meta: createPaginationMeta(pagination.page, pagination.limit, 0) }
  }

  if (specificIds && specificIds.length > 0) {
    // Query specific IDs - for getting details of selected items
    const idPlaceholders = specificIds.map(() => `$${paramIndex++}`).join(', ')
    query = `SELECT ${fields} FROM "${tableName}" t WHERE t.id IN (${idPlaceholders})`
    queryParams = [...specificIds]

    // Add team filter if team context provided (Phase 2)
    // Skip for public entities requesting published content (allows cross-team public access)
    if (teamId) {
      query += ` AND t."teamId" = $${paramIndex++}`
      queryParams.push(teamId)
    }

    // Anonymous public access: force published-only regardless of caller's filters (#171)
    if (forcePublishedOnly) {
      query += ` AND t."status" = 'published'${publishedAtRule}`
    }

    // Add user filter if authenticated and not shared (CASE 1 only)
    // Skip for public entities requesting published content (e.g., viewing blog posts)
    // Skip when admin bypass is active (allows cross-team/cross-user access)
    if (userId && !entityConfig.access?.shared && !skipUserFilter && !isBypass) {
      query += ` AND t."userId" = $${paramIndex++}`
      queryParams.push(userId)
    }

    // Apply role-based ownership filter if configured
    if (ownershipFilter.applies && ownershipFilter.value !== null) {
      query += ` AND t."${ownershipFilter.field}" = $${paramIndex++}`
      queryParams.push(ownershipFilter.value)
    }

    // Soft delete filter: hide deleted rows for non-bypass users
    if (entityConfig.table?.softDelete && !isBypass) {
      query += ` AND t."deletedAt" IS NULL`
    }
  } else if (fieldsParam && distinctParam) {
    // Distinct field values query
    const fieldName = fieldsParam
    const parentId = url.searchParams.get('parentId')

    query = `SELECT ${fields} FROM "${tableName}" t WHERE 1=1`
    queryParams = []

    // Add team filter if team context provided (Phase 2)
    // Skip for public entities requesting published content
    if (teamId) {
      query += ` AND t."teamId" = $${paramIndex++}`
      queryParams.push(teamId)
    }

    // Add parent filter if provided (for child entities)
    // Convention: child entities use "parentId" column as FK to parent
    if (parentId) {
      query += ` AND t."parentId" = $${paramIndex++}`
      queryParams.push(parentId)
    }

    // Add user filter if authenticated and not shared (CASE 1 only)
    // Skip for public entities requesting published content (e.g., viewing blog posts)
    // Skip when admin bypass is active (allows cross-team/cross-user access)
    if (userId && !entityConfig.access?.shared && !skipUserFilter && !isBypass) {
      query += ` AND t."userId" = $${paramIndex++}`
      queryParams.push(userId)
    }

    // Apply role-based ownership filter if configured
    if (ownershipFilter.applies && ownershipFilter.value !== null) {
      query += ` AND t."${ownershipFilter.field}" = $${paramIndex++}`
      queryParams.push(ownershipFilter.value)
    }

    // Soft delete filter: hide deleted rows for non-bypass users
    if (entityConfig.table?.softDelete && !isBypass) {
      query += ` AND t."deletedAt" IS NULL`
    }

    // Anonymous public access: force published-only regardless of caller's filters (#171)
    if (forcePublishedOnly) {
      query += ` AND t."status" = 'published'${publishedAtRule}`
    }

    query += ` ORDER BY "${fieldName}" ASC LIMIT $${paramIndex++}`
    queryParams.push(pagination.limit)
  } else {
    // Regular list query - combine both logics
    const whereConditions: string[] = []
    queryParams = []
    paramIndex = 1

    // Add team filter if team context provided (Phase 2 - Team Isolation)
    // This is the PRIMARY isolation mechanism - all entities are isolated by team
    // Skip for public entities requesting published content (allows cross-team public access)
    if (teamId) {
      whereConditions.push(`t."teamId" = $${paramIndex++}`)
      queryParams.push(teamId)
    }

    // Add user filter if authenticated AND not shared (secondary filter)
    // Exception: For public entities with status=published filter, allow cross-user access
    // This enables blog-style public viewing where anyone can read published posts
    // Skip when admin bypass is active (allows cross-team/cross-user access)
    if (userId && !entityConfig.access?.shared && !skipUserFilter && !isBypass) {
      // CASE 1: Private data - filter by user within team
      whereConditions.push(`t."userId" = $${paramIndex++}`)
      queryParams.push(userId)
    }
    // else: CASE 2/3 - Public or shared, no user filter (but still team-filtered)
    // else: CASE 4 - Admin bypass active, no user filter (see all records)

    // Apply role-based ownership filter if configured
    if (ownershipFilter.applies && ownershipFilter.value !== null) {
      whereConditions.push(`t."${ownershipFilter.field}" = $${paramIndex++}`)
      queryParams.push(ownershipFilter.value)
    }

    // Soft delete filter: hide deleted rows for non-bypass users
    if (entityConfig.table?.softDelete && !isBypass) {
      whereConditions.push(`t."deletedAt" IS NULL`)
    }

    // Anonymous public access: force published-only regardless of caller's filters (#171)
    if (forcePublishedOnly) {
      whereConditions.push(`t."status" = 'published'${publishedAtRule}`)
    }

    // Add search filter (name, title, slug and content, and the validated `searchField`).
    // Support for the entity was validated above (SEARCH_NOT_SUPPORTED, INVALID_SEARCH_FIELD): every name here is a field of the entity.
    if (searchParam && searchParam.trim() !== '' && searchableFields.length > 0) {
      const searchTerm = searchParam.trim()
      const searchConditions = searchableFields.map(name => `t."${name.replace(/"/g, '""')}" ILIKE $${paramIndex} ${LIKE_ESCAPE_CLAUSE}`)
      whereConditions.push(`(${searchConditions.join(' OR ')})`)
      queryParams.push(containsPattern(searchTerm))
      paramIndex++
    }

    // Add date range filters (from/to) for specified date field
    if (dateFieldName && !hiddenFields.has(dateFieldName) && (fromDate || toDate)) {
      const field = entityConfig.fields.find((f: EntityField) => f.name === dateFieldName)

      // Validate field exists and is a date/datetime type
      if (field && (field.type === 'datetime' || field.type === 'date')) {
        if (fromDate) {
          whereConditions.push(`t."${dateFieldName}" >= $${paramIndex++}`)
          queryParams.push(fromDate)
        }
        if (toDate) {
          whereConditions.push(`t."${dateFieldName}" <= $${paramIndex++}`)
          queryParams.push(toDate)
        }
      }
    }

    // Add custom filters (keys were validated against entityConfig.fields
    // above; taxonomy params are not fields and are handled separately)
    Object.entries(customFilters).forEach(([key, values]) => {
      const field = entityConfig.fields.find((f: EntityField) => f.name === key)
      if (field && values.length > 0) {
        // Use quoted column name for camelCase fields
        const columnName = `"${key}"`

        // Special handling for JSONB array fields (e.g., socialPlatformId)
        if (field.type === 'relation-multi' || key === 'socialPlatformId') {
          // Multiple values = OR logic: platform = A OR platform = B
          const orConditions = values.map(() => {
            const condition = `t.${columnName}::jsonb @> $${paramIndex++}::jsonb`
            return condition
          })
          values.forEach(value => {
            queryParams.push(JSON.stringify([value]))
          })
          whereConditions.push(`(${orConditions.join(' OR ')})`)
        } else if (field.type === 'date' || field.type === 'datetime') {
          // #97: a bare calendar day compared with `=` against a
          // timestamp(tz) column never matches (the column carries a
          // time-of-day). Treat `?field=YYYY-MM-DD` as the whole day:
          // `>= day AND < day + 1`. Values with a time component keep
          // exact equality — the caller asked for a precise instant.
          const orConditions = values.map(value => {
            if (BARE_DATE_RE.test(value)) {
              const lower = paramIndex++
              const upper = paramIndex++
              queryParams.push(value, value)
              return `(t.${columnName} >= $${lower}::date AND t.${columnName} < $${upper}::date + 1)`
            }
            queryParams.push(value)
            return `t.${columnName} = $${paramIndex++}`
          })
          whereConditions.push(`(${orConditions.join(' OR ')})`)
        } else {
          // Multiple values = OR logic: field = A OR field = B
          const orConditions = values.map(() => {
            const condition = `t.${columnName} = $${paramIndex++}`
            return condition
          })
          values.forEach(value => {
            queryParams.push(value)
          })
          whereConditions.push(`(${orConditions.join(' OR ')})`)
        }
      }
    })

    // Add taxonomy filter if applicable (e.g., ?categoryId=xxx or ?taxonomyId=xxx)
    if (taxonomyFilter?.taxonomyId) {
      whereConditions.push(`EXISTS (
        SELECT 1 FROM entity_taxonomy_relations etr
        WHERE etr."entityId" = t.id::text
          AND etr."entityType" = '${entityConfig.slug}'
          AND etr."taxonomyId" = $${paramIndex++}${narrowTaxonomies ? `
          AND etr."taxonomyId" IN (SELECT id FROM taxonomies WHERE type = ANY($${paramIndex++}::text[]))` : ''}
      )`)
      queryParams.push(taxonomyFilter.taxonomyId)
      if (narrowTaxonomies) queryParams.push(visibleTaxonomyTypes)
    }

    const whereClause = whereConditions.length > 0
        ? `WHERE ${whereConditions.join(' AND ')}`
        : ''

    // Add LEFT JOIN for patterns entity to include usageCount
    let joinClause = ''
    if (entityConfig.slug === 'patterns') {
      joinClause = `
        LEFT JOIN (
          SELECT "patternId", COUNT(*) as usage_count
          FROM pattern_usages
          GROUP BY "patternId"
        ) pu ON t.id = pu."patternId"
      `
    }

    // sortBy was validated against entity fields / base columns above
    // (INVALID_SORT_FIELD) — that check is what makes this interpolation safe.
    const sortOrderRaw = url.searchParams.get('sortOrder') || url.searchParams.get('order')
    const sortOrderParam = sortOrderRaw?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC'
    const orderByClause = sortByParam
      ? `t."${sortByParam}" ${sortOrderParam}${nullsLast(sortByParam)}`
      : 't."createdAt" DESC'

    // Use COUNT(*) OVER() window function to get total count in single query
    // This eliminates a separate COUNT query, saving ~230ms per request
    query = `
      SELECT ${fields}, COUNT(*) OVER() as total_count
      FROM "${tableName}" t
      ${joinClause}
      ${whereClause}
      ORDER BY ${orderByClause}
      LIMIT $${paramIndex++} OFFSET $${paramIndex++}
    `
    queryParams.push(pagination.limit, pagination.offset)
  }

  const rawData = await queryWithRLS(query, queryParams, userId)

  // Extract total count from first row (window function includes it in every row)
  // If no results, total is 0
  const total = rawData.length > 0 ? Number((rawData[0] as Record<string, unknown>).total_count) || 0 : 0

  // Remove total_count from data (it was only needed for pagination)
  const data = (rawData as Record<string, unknown>[]).map((row) => {
    const { total_count, ...rest } = row
    return rest
  })
  const paginationMeta = createPaginationMeta(pagination.page, pagination.limit, total)

  // Handle metadata inclusion (only for authenticated users)
  let dataWithMeta = data
  if (metaParams.includeMetadata && userId) {
    dataWithMeta = await includeEntityMetadata(
        entityName,
        data as Array<{ id: string }>,
        metaParams,
        userId
    )
  }

  // Handle child entities inclusion (only for authenticated users)
  const childParams = parseChildParams(params)
  let dataWithChild = dataWithMeta
  if (childParams.includeChildren && userId) {
    dataWithChild = await includeEntityChildren(
        entityName,
        dataWithMeta as Array<{ id: string }>,
        childParams,
        userId,
        entityConfig
    )
  }

  // Handle taxonomy inclusion (for entities with taxonomies.enabled)
  let dataWithTaxonomies = dataWithChild
  if (entityConfig.taxonomies?.enabled) {
    dataWithTaxonomies = await includeTaxonomiesInData(
      entityConfig,
      dataWithChild as Array<{ id: string }>,
      userId
    )
  }

  // Filter public fields for unauthenticated requests
  // (the rows of a `distinct` list are value/label pairs of a field already checked above, not records)
  const finalData = fieldsParam && distinctParam ? dataWithTaxonomies : filterPublicFields(dataWithTaxonomies, entityConfig, userId)

  // #114: let plugins / declared EntityConfig.hooks shape or redact the
  // final result set before it's returned.
  const shapedData = await afterEntityRead(entityConfig.slug, finalData, { ...customFilters }, userId ?? undefined)

  return { data: omitHiddenFields(shapedData, hiddenFields), meta: paginationMeta }
}

/**
 * Generic CREATE handler (POST /api/v1/[entity])
 */
export async function handleGenericCreate(request: NextRequest): Promise<NextResponse> {
  return runWithAuditLog(request, audit => handleGenericCreateImpl(request, audit))
}

/**
 * Reads or writes the row of a save and, when the save carries custom fields (`store`), writes them in the same transaction
 * once the row is there (#653): a failure of the meta write leaves the row as it was. Without custom fields it is `read` as before.
 */
async function inRowTransaction<T>(
  userId: string,
  store: ((tx: Awaited<ReturnType<typeof getTransactionClient>>) => Promise<void>) | null,
  read: (tx: Awaited<ReturnType<typeof getTransactionClient>> | null) => Promise<T[]>
): Promise<T[]> {
  if (!store) return read(null)
  const tx = await getTransactionClient(userId)
  try {
    const rows = await read(tx)
    if (rows.length > 0) await store(tx)
    await tx.commit()
    return rows
  } catch (error) {
    await tx.rollback()
    throw error
  }
}

/** The metas of a payload without `customFields` when the handler stores those itself (#614). */
function withoutCustomFields(metas: unknown, customFields: unknown): unknown {
  if (!customFields || !metas || typeof metas !== 'object') return metas
  const { customFields: _stored, ...rest } = metas as Record<string, unknown>
  return rest
}

async function handleGenericCreateImpl(request: NextRequest, audit: AuditContext): Promise<NextResponse> {
  try {
    // Resolve entity from URL
    const resolution = await resolveEntityFromUrl(request.nextUrl.pathname)

    if (!resolution.isValidEntity || !resolution.entityConfig) {
      const response = createApiError('Entity not found', 404)
      return addCorsHeaders(response, request)
    }

    // Check if entity supports create operation
    if (!validateEntityOperation(resolution.entityConfig, 'create')) {
      const response = createApiError('Create operation not supported for this entity', 405)
      return addCorsHeaders(response, request)
    }

    const createDisabled = await rejectDisabledOperation(resolution.entityConfig, 'create', 'collection', request)
    if (createDisabled) return createDisabled

    // Authenticate request. The entity's `:write` scope is declared at the
    // entry point, which rejects an API key lacking it (fail closed, #93).
    const authResult = await authenticateRequest(request, { requiredScope: `${resolution.entityConfig.slug}:write` })
    audit.auth = authResult
    const apiClosed = await rejectApiKeyOnClosedEntity(authResult, resolution.entityConfig, request)
    if (apiClosed) return apiClosed

    if (!authResult.success) {
      return createAuthFailureResponse(authResult)
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse
    }

    // Parse request body
    const parsedBody = await readJsonObject(request)
    if (parsedBody.error) return addCorsHeaders(parsedBody.error, request)
    const body = parsedBody.data

    // Separate metadata from entity data
    const { metas, ...entityData } = body

    // Extract userId from raw body BEFORE validation (for shared entities)
    const rawUserId = entityData.userId

    // Generate validation schema from entity configuration
    const entityConfig = resolution.entityConfig
    const tableName = getTableName(entityConfig)
    const translate = await validationTranslatorFor(request)
    const schemas = generateEntitySchemas(entityConfig, translate && { translate })
    const validation = schemas.create.safeParse(omitHandlerManagedKeys(entityConfig, entityData))

    if (!validation.success) {
      console.error(`[${entityConfig.slug}] Validation failed:`, {
        errors: validation.error.issues
      })
      const response = createApiError(
        validationErrorMessage(validation.error.issues),
        400,
        validation.error.issues,
        'VALIDATION_ERROR'
      )
      return addCorsHeaders(response, request)
    }

    let validatedData = validation.data as Record<string, unknown>

    const slugIssue = publicSlugIssue(entityConfig, validatedData as Record<string, unknown>, otherBasePathSegments(entityConfig, getAllEntityConfigs()))
    if (slugIssue) {
      return addCorsHeaders(createApiError(slugIssue.message, 400, [slugIssue], 'VALIDATION_ERROR'), request)
    }

    // Reject HTML markup in name/title fields (stored-XSS prevention)
    const xssField = checkNameFieldXss(entityConfig, validatedData as Record<string, unknown>)
    if (xssField) {
      const xssResponse = createApiError(
        `Field '${xssField}' must not contain HTML markup`,
        400,
        undefined,
        'INVALID_FIELD_VALUE'
      )
      return addCorsHeaders(xssResponse, request)
    }

    // Determine ID generation strategy (default: uuid)
    const idStrategy = entityConfig.idStrategy?.type || 'uuid'

    // Build dynamic INSERT based on validated fields and ID strategy
    let insertFields: string[]
    let placeholders: string[]
    let values: unknown[]
    let paramCount: number

    // Determine the userId stored on the new row.
    //
    // For NON-shared entities the row is owned by its creator, so we always
    // stamp the authenticated user's id.
    //
    // For SHARED (team-scoped) entities the `userId` column is not an
    // ownership marker — callers may link the row to a *different* user, or to
    // no user at all (an unlinked / walk-in row). The legacy behaviour
    // (`isSharedEntity && rawUserId`) coerced an explicit `null` back to the
    // creator's id, which made it impossible to insert an unlinked row — fatal
    // for shared entities carrying a UNIQUE constraint on (teamId, userId),
    // where every creator-stamped row after the first collides.
    //
    // The change here is deliberately minimal and backward compatible — only
    // the explicit-`null` case changes:
    //   • userId absent           → creator  (legacy, unchanged)
    //   • userId === null         → null     (NEW: explicit unlinked row)
    //   • userId is non-empty str → that id  (legacy, unchanged)
    //   • userId === "" / falsy   → creator  (legacy, unchanged — never a
    //                                          deliberate value, kept as-is to
    //                                          avoid inserting an empty FK)
    const isSharedEntity = entityConfig.access?.shared === true
    let userIdToUse: string | null = authResult.user!.id
    if (isSharedEntity && Object.prototype.hasOwnProperty.call(entityData, 'userId')) {
      if (rawUserId === null) {
        userIdToUse = null
      } else if (typeof rawUserId === 'string' && rawUserId.trim() !== '') {
        userIdToUse = rawUserId
      }
      // any other value (empty string, etc.) keeps the creator fallback
    }

    // Validate team context with admin bypass support
    // Note: CREATE always requires teamId (even with bypass) to know where to store the entity
    const teamValidation = await validateTeamContextWithBypass(request, authResult, authResult.user!.id)
    if (teamValidation.valid === false) {
      return teamValidation.error
    }
    const teamId = teamValidation.teamId
    if (!teamId) {
      // Even with bypass, CREATE needs a target team
      const response = createApiError('Team context required for create operations. Include x-team-id header.', 400, undefined, 'TEAM_CONTEXT_REQUIRED')
      return addCorsHeaders(response, request)
    }

    // Entity-level, team-role-based permission check — runs for both session
    // and API-key auth, in addition to the coarse `:write` scope check above.
    const permDenied = await checkAuthPermission(authResult, entityConfig.slug, 'create', teamId, request)
    if (permDenied) return permDenied

    // fieldGuards apply to a create body as they do to an update (#325)
    const deniedCreate = await rejectDeniedFields(request, entityConfig, authResult.user!.id, teamId, entityData)
    if (deniedCreate) return deniedCreate

    // The editor's custom fields (#614), checked before the row is written and after the caller is known to be allowed to
    // create it (#653), so a caller who may not create it is not told what is wrong with its fields
    const customFields = entityConfig.builder?.enabled ? await customFieldsToStore(resolution.entityName, metas, entityData.settings) : null
    if (customFields && 'issue' in customFields) {
      return addCorsHeaders(createApiError(customFields.issue.message, 400, [customFields.issue], 'VALIDATION_ERROR'), request)
    }
    const customList = customFields && 'list' in customFields && customFields.list.length > 0 ? customFields.list : null

    // #118: pre-write extension point, mirroring the beforeEntityUpdate
    // contract. Plugins registered on `entity.<slug>.before_create` receive the
    // validated payload — plus the resolved `userId`/`teamId` for context (both
    // are stamped by the handler below and ignored if the hook changes them) —
    // and may return a modified payload, or throw to reject the create before
    // anything is persisted.
    try {
      validatedData = await beforeEntityCreate(
        entityConfig.slug,
        { ...validatedData, userId: userIdToUse, teamId },
        authResult.user!.id
      )
    } catch (hookError) {
      console.error(`[generic-handler] beforeEntityCreate rejected ${entityConfig.slug} create:`, hookError)
      const response = createApiError(
        hookError instanceof Error && hookError.message
          ? hookError.message
          : `Create rejected by ${entityConfig.slug} before_create hook`,
        hookRejectionStatus(hookError),
        undefined,
        'BEFORE_CREATE_REJECTED'
      )
      return addCorsHeaders(response, request)
    }

    // Creating a record as published also needs `<slug>.publish` when the entity declares it. Without a status in
    // the payload the field's configured default counts; without one either, the stored row is checked below.
    const createStatusField = entityConfig.fields.find((f: EntityField) => f.name === 'status')
    const createStatus = (validatedData as Record<string, unknown>).status ?? createStatusField?.defaultValue
    if (publishPermissionFor(entityConfig.slug, createStatus)) {
      const publishDenied = await checkAuthPermission(authResult, entityConfig.slug, 'publish', teamId, request)
      if (publishDenied) return publishDenied
    }
    const checkStoredStatus = createStatus === undefined && !!createStatusField && !!declaredPublishPermission(entityConfig.slug)

    const invalidCreateReference = await rejectInvisibleRelations(entityConfig.fields, validatedData as Record<string, unknown>, authResult.user!.id, request, authResult.type === 'api-key')
    if (invalidCreateReference) return invalidCreateReference

    if (idStrategy === 'serial') {
      // SERIAL: Let database generate ID via DEFAULT/SERIAL
      // Always include userId to track who created the record (even for shared entities)
      insertFields = ['"userId"', '"teamId"']
      placeholders = ['$1', '$2']
      values = [userIdToUse, teamId]
      paramCount = 3
    } else {
      // UUID: Generate ID and include in INSERT
      // Always include userId to track who created the record (even for shared entities)
      const newEntityId = globalThis.crypto.randomUUID()
      insertFields = ['id', '"userId"', '"teamId"']
      placeholders = ['$1', '$2', '$3']
      values = [newEntityId, userIdToUse, teamId]
      paramCount = 4
    }

    // Handle blocks field for builder-enabled entities
    // Blocks are only saved when: entity has builder.enabled AND request comes from builder
    const builderRequest = isBuilderRequest(request)
    const entityHasBuilder = entityConfig.builder?.enabled === true

    if (builderRequest && entityHasBuilder && 'blocks' in (validatedData as Record<string, unknown>)) {
      let blocksValue = (validatedData as Record<string, unknown>).blocks as unknown[]

      // Keep only references to patterns of this record's team (this also drops deleted ones)
      blocksValue = await filterPatternReferencesToTeam(blocksValue, authResult.user!.id, teamId)

      insertFields.push('"blocks"')
      placeholders.push(`$${paramCount++}::jsonb`)
      values.push(JSON.stringify(blocksValue))
      // Remove blocks from validatedData to avoid processing in loop
      delete (validatedData as Record<string, unknown>).blocks
    }

    const seoColumns = builderSeoColumns(entityConfig)
    // Add validated fields dynamically
    Object.entries(validatedData as Record<string, unknown>).forEach(([key, value]) => {
      // Skip userId and teamId as they're already handled above
      if (key === 'userId' || key === 'teamId') return

      const field = entityConfig.fields.find((f: EntityField) => f.name === key)
      // Skip read-only fields (e.g., createdAt, updatedAt with database defaults)
      if (field && !field.api?.readOnly) {
        // Always quote column names to handle reserved keywords (e.g., "order", "user", "type")
        const columnName = `"${key}"`
        insertFields.push(columnName)
        const bound = bindFieldValue(field, value)
        placeholders.push(`$${paramCount++}${bound.cast}`)
        values.push(bound.value)
      }
      // The SEO panel's columns, which the entity did not declare as fields
      if (!field && seoColumns.includes(key)) {
        insertFields.push(`"${key}"`)
        placeholders.push(`$${paramCount++}`)
        values.push(value)
      }
    })

    // ── Billing quota check ──────────────────────────────────────────
    // If the billing config has a limit mapping for "{entity}.create",
    // verify the team hasn't exceeded its plan quota before inserting.
    const createAction = `${entityConfig.slug}.create`
    const limitSlug = BILLING_REGISTRY?.actionMappings?.limits?.[createAction]

    if (limitSlug) {
      const actionResult = await SubscriptionService.canPerformAction(
        authResult.user!.id,
        teamId,
        createAction
      )
      if (!actionResult.allowed) {
        const statusCode = actionResult.reason === 'quota_exceeded' ? 429 : 403
        const response = createApiError(
          // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
          actionResult.message || `Quota exceeded for ${entityConfig.slug}`,
          statusCode,
          undefined,
          actionResult.reason === 'quota_exceeded' ? 'QUOTA_EXCEEDED' : 'FEATURE_NOT_IN_PLAN'
        )
        return addCorsHeaders(response, request)
      }
    }

    const insertQuery = `
      INSERT INTO "${tableName}" (${insertFields.join(', ')})
      VALUES (${placeholders.join(', ')}) RETURNING *
    `

    // Without a status to check up front, the INSERT and the check of the status it stored share one transaction: a
    // row the database's default made published is rolled back unless the caller may publish.
    let insertResult: { rows: Record<string, unknown>[]; rowCount: number }
    // The custom fields are written in that same transaction (#653): a failure of theirs leaves no row behind
    if (checkStoredStatus || customList) {
      const tx = await getTransactionClient(authResult.user!.id)
      try {
        insertResult = await tx.mutate<Record<string, unknown>>(insertQuery, values)
        if (insertResult.rows[0]?.status === 'published') {
          const publishDenied = await checkAuthPermission(authResult, entityConfig.slug, 'publish', teamId, request)
          if (publishDenied) {
            await tx.rollback()
            return publishDenied
          }
        }
        if (customList) await storeCustomFields(resolution.entityName, String(insertResult.rows[0]?.id), customList, authResult.user!.id, tx)
        await tx.commit()
      } catch (error) {
        await tx.rollback().catch(() => {})
        throw error
      }
    } else {
      insertResult = await mutateWithRLS<Record<string, unknown>>(insertQuery, values, authResult.user!.id)
    }

    // Extract the generated ID from the insert result
    const createdEntityId = String(insertResult.rows[0]?.id)

    // ── Usage tracking (fire-and-forget) ──────────────────────────────
    // After the insert is committed (and its status checked), increment the usage counter for this entity.
    if (limitSlug) {
      UsageService.track({
        teamId,
        userId: authResult.user!.id,
        limitSlug,
        delta: 1,
        action: createAction,
        resourceType: entityConfig.slug,
        resourceId: createdEntityId,
      }).catch(() => {}) // Silent — never break entity creation
    }

    // Get the created item with full data (include all fields for read operations)
    // Always include system fields (id, userId, teamId, createdAt, updatedAt)
    // userId is always included to track ownership even for shared entities
    // teamId is always included for team context in hooks
    const systemFields = entityResponseSystemColumns(entityConfig, { includeSoftDelete: false })

    const configFields = entityConfig.fields
        .map((field: EntityField) => {
          // Add quotes for camelCase fields (any field with uppercase letters)
          const columnName = /[A-Z]/.test(field.name) ? `"${field.name}"` : field.name
          return `t.${columnName}`
        })

    const systemFieldsFormatted = systemFields.map(fieldName => {
      const columnName = /[A-Z]/.test(fieldName) ? `"${fieldName}"` : fieldName
      return `t.${columnName}`
    })

    const fields = [...systemFieldsFormatted, ...configFields].join(', ')

    const selectQuery = `
      SELECT ${fields}
      FROM "${tableName}" t
      WHERE t.id = $1
    `

    const createdItems = await queryWithRLS(selectQuery, [createdEntityId], authResult.user!.id)
    const createdItem = createdItems[0] as Record<string, unknown>

    // Handle taxonomy relations if entity has taxonomies enabled
    if (entityConfig.taxonomies?.enabled) {
      await processTaxonomyRelations(entityConfig, createdEntityId, body, authResult.user!.id, teamId, false)
    }

    // Handle metadata if provided
    const metadataWasProvided = Boolean(metas && typeof metas === 'object' && Object.keys(metas).length > 0)
    if (metadataWasProvided) {
      await processEntityMetadata(
          resolution.entityName,
          createdEntityId,
          withoutCustomFields(metas, customFields),
          authResult.user!.id
      )
    }

    // Include taxonomies in response if applicable
    let responseItem = createdItem
    if (entityConfig.taxonomies?.enabled) {
      const itemsWithTaxonomies = await includeTaxonomiesInData(
        entityConfig,
        [createdItem as { id: string }],
        authResult.user!.id
      )
      responseItem = itemsWithTaxonomies[0] || createdItem
    }

    // Create response with metadata if provided in payload
    const responseData = await handleEntityMetadataInResponse(
        resolution.entityName,
        responseItem as { id: string },
        metadataWasProvided,
        authResult.user!.id
    )

    // Fire entity hooks for plugins to react
    try {
      await afterEntityCreate(entityConfig.slug, responseItem, authResult.user!.id)
    } catch (hookError) {
      console.error(`[generic-handler] Error in afterEntityCreate hook for ${entityConfig.slug}:`, hookError)
      // Don't fail the request if hooks fail
    }

    const hiddenFields = await hiddenFieldsFor(entityConfig, authResult.user!.id, teamId, teamValidation.isBypass)
    const response = createApiResponse(omitHiddenFields(responseData, hiddenFields), { created: true }, 201)
    return addCorsHeaders(response, request)

  } catch (error) {
    console.error('Error in generic create handler:', error)

    // Unique / check / foreign-key violations are caller-fixable → 4xx
    const constraintResponse = mapConstraintViolation(error, 'create')
    if (constraintResponse) {
      return addCorsHeaders(constraintResponse, request)
    }

    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, request)
  }
}

/**
 * Generic READ handler (GET /api/v1/[entity]/[id])
 */
export async function handleGenericRead(request: NextRequest, { params }: { params: Promise<{ entity: string; id: string }> }): Promise<NextResponse> {
  return runWithAuditLog(request, audit => handleGenericReadImpl(request, audit, { params }))
}

async function handleGenericReadImpl(request: NextRequest, audit: AuditContext, { params }: { params: Promise<{ entity: string; id: string }> }): Promise<NextResponse> {
  try {
    const { id } = await params

    // Resolve entity from URL
    const resolution = await resolveEntityFromUrl(request.nextUrl.pathname)

    if (!resolution.isValidEntity || !resolution.entityConfig) {
      const response = createApiError('Entity not found', 404)
      return addCorsHeaders(response, request)
    }

    // Check if entity supports read operation
    if (!validateEntityOperation(resolution.entityConfig, 'read')) {
      const response = createApiError('Read operation not supported for this entity', 405)
      return addCorsHeaders(response, request)
    }

    const readDisabled = await rejectDisabledOperation(resolution.entityConfig, 'read', 'item', request)
    if (readDisabled) return readDisabled

    // Authenticate request. The entity's `:read` scope is declared at the entry
    // point, which rejects an API key lacking it (fail closed, #93).
    const authResult = await authenticateRequest(request, { requiredScope: `${resolution.entityConfig.slug}:read` })
    audit.auth = authResult
    const apiClosed = await rejectApiKeyOnClosedEntity(authResult, resolution.entityConfig, request)
    if (apiClosed) return apiClosed
    let userId: string | null = null
    let teamId: string | null = null
    let isBypass = false  // Track if admin bypass is active (skip userId filter)

    // A presented API key that failed scope enforcement never degrades to
    // public access — it gets the entry point's 403.
    if (!authResult.success && authResult.type === 'api-key') {
      return addCorsHeaders(createAuthFailureResponse(authResult), request)
    }

    // For public entities, allow read access without authentication
    if (!authResult.success && resolution.entityConfig.access?.public) {
      debugLog(`[GenericHandler] Public access allowed for ${resolution.entityConfig.slug} read`)
      // userId remains null for public access (no RLS filtering)
    } else if (!authResult.success) {
      return createAuthFailureResponse(authResult)
    } else {
      // Authenticated request - check rate limits
      if (authResult.rateLimitResponse) {
        return authResult.rateLimitResponse as NextResponse
      }

      userId = authResult.user!.id

      // Validate team context with admin bypass support
      const teamValidation = await validateTeamContextWithBypass(request, authResult, userId)
      if (teamValidation.valid === false) {
        return teamValidation.error
      }
      teamId = teamValidation.teamId
      isBypass = teamValidation.isBypass

      // Entity-level, team-role-based permission check — runs for both
      // session and API-key auth, in addition to the coarse `:read` scope check
      // above. Skipped for admin bypass; a member without `entity.read` → 403.
      if (!isBypass && teamId) {
        const permDenied = await checkAuthPermission(authResult, resolution.entityConfig.slug, 'read', teamId, request)
        if (permDenied) return permDenied
      }
    }

    // Build dynamic query (include all fields for read operations)
    const entityConfig = resolution.entityConfig
    const tableName = getTableName(entityConfig)
    // Always include system fields (id, userId, teamId, createdAt, updatedAt)
    const systemFields = entityResponseSystemColumns(entityConfig, { includeSoftDelete: true })

    const configFields = entityConfig.fields
        .map((field: EntityField) => {
          // Add quotes for camelCase fields (any field with uppercase letters)
          const columnName = /[A-Z]/.test(field.name) ? `"${field.name}"` : field.name
          return `t.${columnName}`
        })

    const systemFieldsFormatted = systemFields.map(fieldName => {
      const columnName = /[A-Z]/.test(fieldName) ? `"${fieldName}"` : fieldName
      return `t.${columnName}`
    })

    const fields = [...systemFieldsFormatted, ...configFields].join(', ')

    // Anonymous requests to a public entity have no userId to gate on below (the
    // ownership filter only ever applies `if (userId && ...)`), so nothing was
    // enforcing published-only for a direct-by-ID read — an unauthenticated
    // caller who knew/guessed a draft's id could read it in full (#171).
    const forcePublishedOnly = entityConfig.access?.public === true
      && userId === null
      && entityConfig.fields.some((f: EntityField) => f.name === 'status')
    const publishedAtRule = forcePublishedOnly ? publishedAtClause(entityConfig, 't.') : ''

    const scope = await visibleRecordScope(entityConfig, id, { userId, teamId, isBypass })
    if (!scope) {
      // No linked record found → deny access
      const response = createApiError('Item not found', 404)
      return addCorsHeaders(response, request)
    }

    let query = `
      SELECT ${fields}
      FROM "${tableName}" t
      WHERE ${scope.where.join(' AND ')}
    `

    // Anonymous public access: force published-only, ignoring nothing the
    // caller sent since there's no filter param on a by-id read to trust (#171)
    if (forcePublishedOnly) {
      query += ` AND t."status" = 'published'${publishedAtRule}`
    }

    const items = await noRowOnMalformedId(queryWithRLS(query, scope.params, userId))

    if (!items[0]) {
      const response = createApiError('Item not found', 404)
      return addCorsHeaders(response, request)
    }

    const item = items[0] as Record<string, unknown>

    // Handle metadata inclusion (only for authenticated users)
    const metaParams = parseMetaParams(request)
    let itemWithMeta = item
    if (metaParams.includeMetadata && userId) {
      const itemsWithMeta = await includeEntityMetadata(
          resolution.entityName,
          [item as { id: string }],
          metaParams,
          userId
      )
      itemWithMeta = itemsWithMeta[0] || item
    }

    // Handle child entities inclusion (only for authenticated users)
    const childParams = parseChildParams(request)
    let itemWithChild = itemWithMeta
    if (childParams.includeChildren && userId) {
      const itemsWithChild = await includeEntityChildren(
          resolution.entityName,
          [itemWithMeta as { id: string }],
          childParams,
          userId,
          resolution.entityConfig
      )
      itemWithChild = itemsWithChild[0] || itemWithMeta
    }

    // Handle taxonomy inclusion (for entities with taxonomies.enabled)
    let itemWithTaxonomies = itemWithChild
    if (entityConfig.taxonomies?.enabled) {
      const itemsWithTaxonomies = await includeTaxonomiesInData(
        entityConfig,
        [itemWithChild as { id: string }],
        userId
      )
      itemWithTaxonomies = itemsWithTaxonomies[0] || itemWithChild
    }

    // Filter public fields for unauthenticated requests
    const finalItem = filterPublicFields(itemWithTaxonomies, entityConfig, userId)

    // #114: let plugins / declared EntityConfig.hooks shape or redact the item.
    const [shapedItem] = await afterEntityRead(entityConfig.slug, [finalItem], { id }, userId ?? undefined)

    const hiddenFields = await hiddenFieldsFor(entityConfig, userId, teamId, isBypass)
    const response = createApiResponse(omitHiddenFields(shapedItem ?? finalItem, hiddenFields))
    return addCorsHeaders(response, request)

  } catch (error) {
    console.error('Error in generic read handler:', error)
    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, request)
  }
}

/**
 * Generic UPDATE handler (PATCH /api/v1/[entity]/[id])
 */
export async function handleGenericUpdate(request: NextRequest, { params }: { params: Promise<{ entity: string; id: string }> }): Promise<NextResponse> {
  return runWithAuditLog(request, audit => handleGenericUpdateImpl(request, audit, { params }))
}

async function handleGenericUpdateImpl(request: NextRequest, audit: AuditContext, { params }: { params: Promise<{ entity: string; id: string }> }): Promise<NextResponse> {
  try {
    const { id } = await params

    // Resolve entity from URL
    const resolution = await resolveEntityFromUrl(request.nextUrl.pathname)

    if (!resolution.isValidEntity || !resolution.entityConfig) {
      const response = createApiError('Entity not found', 404)
      return addCorsHeaders(response, request)
    }

    // Check if entity supports update operation
    if (!validateEntityOperation(resolution.entityConfig, 'update')) {
      const response = createApiError('Update operation not supported for this entity', 405)
      return addCorsHeaders(response, request)
    }

    const updateDisabled = await rejectDisabledOperation(resolution.entityConfig, 'update', 'item', request)
    if (updateDisabled) return updateDisabled

    // Authenticate request. The entity's `:write` scope is declared at the
    // entry point, which rejects an API key lacking it (fail closed, #93).
    const authResult = await authenticateRequest(request, { requiredScope: `${resolution.entityConfig.slug}:write` })
    audit.auth = authResult
    const apiClosed = await rejectApiKeyOnClosedEntity(authResult, resolution.entityConfig, request)
    if (apiClosed) return apiClosed

    if (!authResult.success) {
      return createAuthFailureResponse(authResult)
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse
    }

    // Validate team context with admin bypass support
    // Note: UPDATE requires teamId to scope the update to a specific team
    const teamValidation = await validateTeamContextWithBypass(request, authResult, authResult.user!.id)
    if (teamValidation.valid === false) {
      return teamValidation.error
    }
    const teamId = teamValidation.teamId
    if (!teamId) {
      // Even with bypass, UPDATE needs a target team for WHERE clause
      const response = createApiError('Team context required for update operations. Include x-team-id header.', 400, undefined, 'TEAM_CONTEXT_REQUIRED')
      return addCorsHeaders(response, request)
    }

    // Entity-level, team-role-based permission check — runs for both session
    // and API-key auth, in addition to the coarse `:write` scope check above.
    const permDenied = await checkAuthPermission(authResult, resolution.entityConfig.slug, 'update', teamId, request)
    if (permDenied) return permDenied

    // Parse request body
    const parsedBody = await readJsonObject(request)
    if (parsedBody.error) return addCorsHeaders(parsedBody.error, request)
    const body = parsedBody.data

    // Separate metadata from entity data
    const { metas, ...entityData } = body

    // Generate validation schema from entity configuration
    const entityConfig = resolution.entityConfig

    // Apply field guards based on team role if configured (same rule as create).
    const deniedUpdate = await rejectDeniedFields(request, entityConfig, authResult.user!.id, teamId, entityData)
    if (deniedUpdate) return deniedUpdate
    const tableName = getTableName(entityConfig)
    const translate = await validationTranslatorFor(request)
    const schemas = generateEntitySchemas(entityConfig, translate && { translate })
    const validation = schemas.update.safeParse(omitHandlerManagedKeys(entityConfig, entityData))

    if (!validation.success) {
      // Field errors only: never the request body
      debugLog(`[${entityConfig.slug}] Validation failed:`, {
        errors: validation.error.issues
      })
      const response = createApiError(
        validationErrorMessage(validation.error.issues),
        400,
        validation.error.issues,
        'VALIDATION_ERROR'
      )
      return addCorsHeaders(response, request)
    }

    let validatedData = validation.data

    // A slug that is not changing is not judged: rows written before the rule (or by SQL) stay editable (#215)
    let slugIssue = publicSlugIssue(entityConfig, validatedData as Record<string, unknown>, otherBasePathSegments(entityConfig, getAllEntityConfigs()))
    if (slugIssue) {
      const current = await noRowOnMalformedId(queryWithRLS<{ slug: string | null }>(
        `SELECT "slug" FROM "${tableName}" WHERE id = $1 AND "teamId" = $2`,
        [id, teamId],
        authResult.user!.id
      ))
      if (current[0]?.slug === (validatedData as Record<string, unknown>).slug) slugIssue = null
    }
    if (slugIssue) {
      return addCorsHeaders(createApiError(slugIssue.message, 400, [slugIssue], 'VALIDATION_ERROR'), request)
    }

    // The editor's custom fields (#614), checked before the row is written
    const customFields = entityConfig.builder?.enabled ? await customFieldsToStore(resolution.entityName, metas, entityData.settings) : null
    if (customFields && 'issue' in customFields) {
      return addCorsHeaders(createApiError(customFields.issue.message, 400, [customFields.issue], 'VALIDATION_ERROR'), request)
    }
    const customList = customFields && 'list' in customFields ? customFields.list : null

    // Reject HTML markup in name/title fields (stored-XSS prevention)
    const updateXssField = checkNameFieldXss(entityConfig, validatedData as Record<string, unknown>)
    if (updateXssField) {
      const updateXssResponse = createApiError(
        `Field '${updateXssField}' must not contain HTML markup`,
        400,
        undefined,
        'INVALID_FIELD_VALUE'
      )
      return addCorsHeaders(updateXssResponse, request)
    }

    // #114: pre-write extension point, mirroring beforeEntityCreate. Plugins
    // registered on `entity.<slug>.before_update` (or a declared
    // EntityConfig.hooks.beforeUpdate) receive the validated changes and may
    // return modified values for fields already present in the payload, or
    // throw to reject the update before anything is persisted.
    try {
      validatedData = await beforeEntityUpdate(
        entityConfig.slug,
        id,
        validatedData as Record<string, unknown>,
        authResult.user!.id
      ) as typeof validatedData
    } catch (hookError) {
      console.error(`[generic-handler] beforeEntityUpdate rejected ${entityConfig.slug} update:`, hookError)
      const response = createApiError(
        hookError instanceof Error && hookError.message
          ? hookError.message
          : `Update rejected by ${entityConfig.slug} before_update hook`,
        hookRejectionStatus(hookError),
        undefined,
        'BEFORE_UPDATE_REJECTED'
      )
      return addCorsHeaders(response, request)
    }

    // Moving a record into or out of published also needs `<slug>.publish` when the entity declares it. A row
    // that is not there is left to the UPDATE below (404), so another team's id answers as before. The UPDATE
    // carries the status read here (statusRead), so a publish that lands in between is not undone unchecked.
    let statusRead: { status: unknown } | undefined
    if ('status' in entityData && entityConfig.fields.some((f: EntityField) => f.name === 'status') && declaredPublishPermission(entityConfig.slug)) {
      statusRead = (await noRowOnMalformedId(queryWithRLS<{ status: unknown }>(
        `SELECT "status" FROM "${tableName}" WHERE id = $1 AND "teamId" = $2`,
        [id, teamId],
        authResult.user!.id
      )))[0]
      if (statusRead && publishPermissionFor(entityConfig.slug, (validatedData as Record<string, unknown>).status, statusRead.status)) {
        const publishDenied = await checkAuthPermission(authResult, entityConfig.slug, 'publish', teamId, request)
        if (publishDenied) return publishDenied
      }
    }

    const invalidUpdateReference = await rejectInvisibleRelations(
      entityConfig.fields,
      Object.fromEntries(Object.entries(validatedData as Record<string, unknown>).filter(([key]) => key in entityData)),
      authResult.user!.id,
      request,
      authResult.type === 'api-key'
    )
    if (invalidUpdateReference) return invalidUpdateReference

    // Build dynamic UPDATE query
    const updates: string[] = []
    const values: unknown[] = []
    let paramCount = 1

    // Handle blocks field for builder-enabled entities
    // Blocks are only updated when: entity has builder.enabled AND request comes from builder
    const builderRequest = isBuilderRequest(request)
    const entityHasBuilder = entityConfig.builder?.enabled === true

    if (builderRequest && entityHasBuilder && 'blocks' in entityData) {
      let blocksData = entityData.blocks as unknown[]

      // Keep only references to patterns of this record's team (this also drops deleted ones)
      blocksData = await filterPatternReferencesToTeam(blocksData, authResult.user!.id, teamId)

      updates.push(`"blocks" = $${paramCount++}::jsonb`)
      values.push(JSON.stringify(blocksData))
    }

    // Filter out undefined/null fields AND fields not in original request
    // Only update fields that were actually provided in the request body
    const originalKeys = Object.keys(entityData)
    const seoColumns = builderSeoColumns(entityConfig)
    const fieldsToUpdate = Object.entries(validatedData as Record<string, unknown>)
        .filter(([key]) => originalKeys.includes(key))

    fieldsToUpdate.forEach(([key, value]) => {
      // Skip blocks - already handled above
      if (key === 'blocks') return

      const field = entityConfig.fields.find((f: EntityField) => f.name === key)
      // Skip read-only fields (e.g., createdAt, updatedAt with database defaults)
      if (field && !field.api?.readOnly) {
        // Add quotes for camelCase fields (any field with uppercase letters)
        const columnName = `"${key}"`
        const bound = bindFieldValue(field, value)
        updates.push(`${columnName} = $${paramCount++}${bound.cast}`)
        values.push(bound.value)
      }
      if (!field && seoColumns.includes(key)) {
        updates.push(`"${key}" = $${paramCount++}`)
        values.push(value)
      }
    })

    // Allow updates with only metas (no entity fields)
    const metadataWasProvided = Boolean(metas && typeof metas === 'object' && Object.keys(metas).length > 0)

    if (updates.length === 0 && !metadataWasProvided && !customList) {
      const response = createApiError('No fields to update', 400)
      return addCorsHeaders(response, request)
    }

    // If we have entity fields to update, add updatedAt
    if (updates.length > 0) {
      updates.push(`"updatedAt" = CURRENT_TIMESTAMP`)
    }

    let updatedItem: Record<string, unknown>

    // Only run UPDATE query if we have entity fields to update
    if (updates.length > 0) {
      // Build UPDATE query with team and user filtering
      const whereConditions: string[] = [`id = $${paramCount++}`]
      values.push(id)

      // Add team filter if team context provided (Phase 2 - Team Isolation)
      if (teamId) {
        whereConditions.push(`"teamId" = $${paramCount++}`)
        values.push(teamId)
      }

      // Add user filter if not shared (CASE 1 - Private to owner)
      if (!entityConfig.access?.shared) {
        whereConditions.push(`"userId" = $${paramCount++}`)
        values.push(authResult.user!.id)
      }

      // Apply role-based ownership filter if configured
      const updateOwnershipFilter = await resolveOwnershipFilter(
        entityConfig,
        authResult.user!.id,
        teamId,
        teamValidation.isBypass
      )
      if (updateOwnershipFilter.applies) {
        if (updateOwnershipFilter.value === null) {
          // No linked record found for this user → treat as not found
          const response = createApiError('Item not found', 404)
          return addCorsHeaders(response, request)
        }
        whereConditions.push(`"${updateOwnershipFilter.field}" = $${paramCount++}`)
        values.push(updateOwnershipFilter.value)
      }
      if (statusRead) {
        whereConditions.push(`"status" IS NOT DISTINCT FROM $${paramCount++}`)
        values.push(statusRead.status)
      }

      const updateQuery = `
        UPDATE "${tableName}"
        SET ${updates.join(', ')}
        WHERE ${whereConditions.join(' AND ')}
        RETURNING *
      `

      const result = { rows: await inRowTransaction(authResult.user!.id, customList && ((tx) => storeCustomFields(resolution.entityName, id, customList, authResult.user!.id, tx)),
        (tx) => noRowOnMalformedId(tx ? tx.mutate(updateQuery, values).then(r => r.rows) : mutateWithRLS(updateQuery, values, authResult.user!.id).then(r => r.rows))) }

      if (!result.rows || result.rows.length === 0) {
        // The status changed between the permission check and the UPDATE: the caller reloads and tries again
        if (statusRead) {
          const [now] = await noRowOnMalformedId(queryWithRLS<{ status: unknown }>(
            `SELECT "status" FROM "${tableName}" WHERE id = $1 AND "teamId" = $2`,
            [id, teamId],
            authResult.user!.id
          ))
          if (now && now.status !== statusRead.status) {
            return addCorsHeaders(createApiError('The record changed while it was being saved. Reload it and try again.', 409, undefined, 'STATUS_CHANGED'), request)
          }
        }
        const response = createApiError('Item not found', 404)
        return addCorsHeaders(response, request)
      }

      updatedItem = result.rows[0] as Record<string, unknown>
    } else {
      // Only updating metas - fetch the existing entity to verify it exists and return it, with the same
      // filters as the UPDATE above
      let selectQuery = `SELECT * FROM "${tableName}" WHERE id = $1`
      const selectValues: unknown[] = [id]

      // Add team filter if team context provided (Phase 2 - Team Isolation)
      if (teamId) {
        selectQuery += ` AND "teamId" = $${selectValues.length + 1}`
        selectValues.push(teamId)
      }

      if (!entityConfig.access?.shared) {
        selectQuery += ` AND "userId" = $${selectValues.length + 1}`
        selectValues.push(authResult.user!.id)
      }

      const metaOwnershipFilter = await resolveOwnershipFilter(
        entityConfig,
        authResult.user!.id,
        teamId,
        teamValidation.isBypass
      )
      if (metaOwnershipFilter.applies) {
        if (metaOwnershipFilter.value === null) {
          return addCorsHeaders(createApiError('Item not found', 404), request)
        }
        selectQuery += ` AND "${metaOwnershipFilter.field}" = $${selectValues.length + 1}`
        selectValues.push(metaOwnershipFilter.value)
      }

      const result = await inRowTransaction(authResult.user!.id, customList && ((tx) => storeCustomFields(resolution.entityName, id, customList, authResult.user!.id, tx)),
        (tx) => noRowOnMalformedId(tx ? tx.query(selectQuery, selectValues) : queryWithRLS(selectQuery, selectValues, authResult.user!.id)))

      if (!result || result.length === 0) {
        const response = createApiError('Item not found', 404)
        return addCorsHeaders(response, request)
      }

      updatedItem = result[0] as Record<string, unknown>
    }

    // Handle taxonomy relations if entity has taxonomies enabled
    if (entityConfig.taxonomies?.enabled) {
      await processTaxonomyRelations(entityConfig, id, body, authResult.user!.id, teamId, true)
    }

    // Handle metadata if provided
    if (metadataWasProvided) {
      await processEntityMetadata(
          resolution.entityName,
          id,
          withoutCustomFields(metas, customFields),
          authResult.user!.id
      )
    }

    // Include taxonomies in response if applicable
    let responseItem = updatedItem
    if (entityConfig.taxonomies?.enabled) {
      const itemsWithTaxonomies = await includeTaxonomiesInData(
        entityConfig,
        [updatedItem as { id: string }],
        authResult.user!.id
      )
      responseItem = itemsWithTaxonomies[0] || updatedItem
    }

    // Create response with metadata if provided in payload
    const responseData = await handleEntityMetadataInResponse(
        resolution.entityName,
        responseItem as { id: string },
        metadataWasProvided,
        authResult.user!.id
    )

    // Fire entity hooks for plugins to react
    try {
      await afterEntityUpdate(entityConfig.slug, id, responseItem, entityData, authResult.user!.id)
    } catch (hookError) {
      console.error(`[generic-handler] Error in afterEntityUpdate hook for ${entityConfig.slug}:`, hookError)
      // Don't fail the request if hooks fail
    }

    const hiddenFields = await hiddenFieldsFor(entityConfig, authResult.user!.id, teamId, teamValidation.isBypass)
    const response = createApiResponse(omitHiddenFields(responseData, hiddenFields))
    return addCorsHeaders(response, request)

  } catch (error) {
    console.error('Error in generic update handler:', error)

    // Unique / check / foreign-key violations are caller-fixable → 4xx
    const constraintResponse = mapConstraintViolation(error, 'update')
    if (constraintResponse) {
      return addCorsHeaders(constraintResponse, request)
    }

    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, request)
  }
}

/**
 * Generic DELETE handler (DELETE /api/v1/[entity]/[id])
 */
export async function handleGenericDelete(request: NextRequest, { params }: { params: Promise<{ entity: string; id: string }> }): Promise<NextResponse> {
  return runWithAuditLog(request, audit => handleGenericDeleteImpl(request, audit, { params }))
}

async function handleGenericDeleteImpl(request: NextRequest, audit: AuditContext, { params }: { params: Promise<{ entity: string; id: string }> }): Promise<NextResponse> {
  try {
    const { id } = await params

    // Resolve entity from URL
    const resolution = await resolveEntityFromUrl(request.nextUrl.pathname)

    if (!resolution.isValidEntity || !resolution.entityConfig) {
      const response = createApiError('Entity not found', 404)
      return addCorsHeaders(response, request)
    }

    // Check if entity supports delete operation
    if (!validateEntityOperation(resolution.entityConfig, 'delete')) {
      const response = createApiError('Delete operation not supported for this entity', 405)
      return addCorsHeaders(response, request)
    }

    const deleteDisabled = await rejectDisabledOperation(resolution.entityConfig, 'delete', 'item', request)
    if (deleteDisabled) return deleteDisabled

    // Authenticate request. Delete is its own scope (`<slug>:delete`, distinct
    // from `:write` — a write-scoped key must not be able to delete), declared
    // at the entry point, which rejects an API key lacking it (fail closed, #93).
    const authResult = await authenticateRequest(request, { requiredScope: `${resolution.entityConfig.slug}:delete` })
    audit.auth = authResult
    const apiClosed = await rejectApiKeyOnClosedEntity(authResult, resolution.entityConfig, request)
    if (apiClosed) return apiClosed

    if (!authResult.success) {
      return createAuthFailureResponse(authResult)
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse
    }

    // Validate team context with admin bypass support
    // Note: DELETE requires teamId to scope the deletion to a specific team
    const teamValidation = await validateTeamContextWithBypass(request, authResult, authResult.user!.id)
    if (teamValidation.valid === false) {
      return teamValidation.error
    }
    const teamId = teamValidation.teamId
    if (!teamId) {
      // Even with bypass, DELETE needs a target team for WHERE clause
      const response = createApiError('Team context required for delete operations. Include x-team-id header.', 400, undefined, 'TEAM_CONTEXT_REQUIRED')
      return addCorsHeaders(response, request)
    }

    // Entity-level, team-role-based permission check — runs for both session
    // and API-key auth, in addition to the coarse `:delete` scope check above.
    const permDenied = await checkAuthPermission(authResult, resolution.entityConfig.slug, 'delete', teamId, request)
    if (permDenied) return permDenied

    // Delete the item
    const entityConfig = resolution.entityConfig
    const tableName = getTableName(entityConfig)

    // #114: pre-delete extension point. Plugins registered on
    // `entity.<slug>.before_delete` (or a declared EntityConfig.hooks.beforeDelete)
    // may block the delete — either by returning `{continue: false}` or by
    // throwing — before anything is removed.
    try {
      const allowDelete = await beforeEntityDelete(entityConfig.slug, id, authResult.user!.id)
      if (!allowDelete) {
        const response = createApiError(
          `Delete rejected by ${entityConfig.slug} before_delete hook`,
          403,
          undefined,
          'BEFORE_DELETE_REJECTED'
        )
        return addCorsHeaders(response, request)
      }
    } catch (hookError) {
      console.error(`[generic-handler] beforeEntityDelete rejected ${entityConfig.slug} delete:`, hookError)
      const response = createApiError(
        hookError instanceof Error && hookError.message
          ? hookError.message
          : `Delete rejected by ${entityConfig.slug} before_delete hook`,
        hookRejectionStatus(hookError),
        undefined,
        'BEFORE_DELETE_REJECTED'
      )
      return addCorsHeaders(response, request)
    }

    // Build DELETE query with team and user filtering
    const whereConditions: string[] = ['id = $1']
    const deleteParams: unknown[] = [id]
    let paramIndex = 2

    // Add team filter if team context provided (Phase 2 - Team Isolation)
    if (teamId) {
      whereConditions.push(`"teamId" = $${paramIndex++}`)
      deleteParams.push(teamId)
    }

    // Add user filter if not shared (CASE 1 - Private to owner)
    if (!entityConfig.access?.shared) {
      whereConditions.push(`"userId" = $${paramIndex++}`)
      deleteParams.push(authResult.user!.id)
    }

    let deleteQuery: string
    if (entityConfig.table?.softDelete) {
      // Soft delete: SET deletedAt + deletedBy instead of removing the row
      whereConditions.push(`"deletedAt" IS NULL`)
      deleteQuery = `
        UPDATE "${tableName}"
        SET "deletedAt" = NOW(), "deletedBy" = $${paramIndex++}
        WHERE ${whereConditions.join(' AND ')}
        RETURNING id
      `
      deleteParams.push(authResult.user!.id)
    } else {
      // Hard delete: remove the row
      deleteQuery = `
        DELETE FROM "${tableName}"
        WHERE ${whereConditions.join(' AND ')}
        RETURNING id
      `
    }

    const result = { rows: await noRowOnMalformedId(mutateWithRLS(deleteQuery, deleteParams, authResult.user!.id).then(r => r.rows)) }

    if (!result.rows || result.rows.length === 0) {
      const response = createApiError('Item not found', 404)
      return addCorsHeaders(response, request)
    }

    // Fire entity hooks for plugins to react
    try {
      await afterEntityDelete(entityConfig.slug, id, authResult.user!.id)
    } catch (hookError) {
      console.error(`[generic-handler] Error in afterEntityDelete hook for ${entityConfig.slug}:`, hookError)
      // Don't fail the request if hooks fail
    }

    // ── Usage tracking: decrement on delete (fire-and-forget) ────────
    const deleteAction = `${entityConfig.slug}.create`
    const deleteLimitSlug = BILLING_REGISTRY?.actionMappings?.limits?.[deleteAction]
    if (deleteLimitSlug) {
      UsageService.track({
        teamId,
        userId: authResult.user!.id,
        limitSlug: deleteLimitSlug,
        delta: -1,
        action: `${entityConfig.slug}.delete`,
        resourceType: entityConfig.slug,
        resourceId: id,
      }).catch(() => {}) // Silent — never break entity deletion
    }

    const response = createApiResponse({ success: true, id })
    return addCorsHeaders(response, request)

  } catch (error) {
    console.error('Error in generic delete handler:', error)

    // Foreign key violation → 409 Conflict (entity is referenced by other records)
    const constraintResponse = mapConstraintViolation(error, 'delete')
    if (constraintResponse) {
      return addCorsHeaders(constraintResponse, request)
    }

    const response = createApiError('Internal server error', 500)
    return addCorsHeaders(response, request)
  }
}

// ==========================================
// CHILD ENTITIES (/api/v1/[entity]/[id]/child/[childType]/[childId])
// ==========================================

type ChildOperation = 'list' | 'create' | 'update' | 'delete'
type ChildRouteParams = { params: Promise<{ entity: string; id: string; childType: string; childId?: string }> }

/** Columns the child routes own: never written from the body, ignored when a client sends a row back. */
const CHILD_MANAGED_KEYS = new Set(['id', 'parentId', 'createdAt', 'updatedAt'])

interface ChildContext {
  userId: string
  parentId: string
  childTable: string
  childFields: EntityField[]
  idStrategy: string
  /** The validated body (create/update only) */
  data: Record<string, unknown>
}

/**
 * Everything the child routes share, in the order the entity handlers use: the parent entity and the child type
 * from the registry, authentication with the PARENT's `<slug>:read|write` scope, the body validated against the
 * child's generated schema (writes, before any statement), the team context, the parent's `<slug>.read|update`
 * permission, and the parent record looked up with the same team/owner/ownership scoping as a by-id read. A child
 * has no permissions or access rules of its own (the permissions registry defines none): it is part of its parent,
 * so reading children needs the parent readable, and creating, changing or deleting one is an update of the parent.
 */
async function resolveChildContext(
  request: NextRequest,
  audit: AuditContext,
  { params }: ChildRouteParams,
  operation: ChildOperation
): Promise<ChildContext | NextResponse> {
  const { id: parentId, childType } = await params
  const notFound = (message: string) => addCorsHeaders(createApiError(message, 404, undefined, 'NOT_FOUND'), request)

  const resolution = await resolveEntityFromUrl(request.nextUrl.pathname)
  if (!resolution.isValidEntity || !resolution.entityConfig) return notFound('Entity not found')
  const parentConfig = resolution.entityConfig

  // A parent that is not enabled answers 405 on its child routes too, as it does on its own (#346)
  if (!validateEntityOperation(parentConfig, operation)) {
    const name = operation[0].toUpperCase() + operation.slice(1)
    return addCorsHeaders(createApiError(`${name} operation not supported for this entity`, 405), request)
  }
  // Changing a child is an update of the parent record; reading children is a read
  const childRoute: ApiRouteKind = operation === 'list' || operation === 'create' ? 'childCollection' : 'childItem'
  const childDisabled = await rejectDisabledOperation(parentConfig, operation === 'list' ? 'read' : 'update', childRoute, request)
  if (childDisabled) return childDisabled

  // The API-key guard runs before the childType lookup, so a closed parent answers like a missing one
  const write = operation !== 'list'
  const authResult = await authenticateRequest(request, { requiredScope: `${parentConfig.slug}:${write ? 'write' : 'read'}` })
  audit.auth = authResult
  const apiClosed = await rejectApiKeyOnClosedEntity(authResult, parentConfig, request, 'NOT_FOUND')
  if (apiClosed) return apiClosed

  const child = getChildEntities(resolution.entityName).find(entry => entry.name === childType)
  if (!child) return notFound('Child entity not found')

  if (!authResult.success) return createAuthFailureResponse(authResult)
  if (authResult.rateLimitResponse) return authResult.rateLimitResponse as NextResponse
  const userId = authResult.user!.id

  // The child's fields, as entity fields, minus the columns the routes own
  const childFields = (child.config.fields as Array<Partial<EntityField> & { name: string }>)
    .filter(field => !CHILD_MANAGED_KEYS.has(field.name))
    .map(field => ({
      ...field,
      api: { searchable: false, sortable: false, readOnly: false, ...field.api },
      display: field.display ?? { label: field.name, showInList: true, showInDetail: true, showInForm: true, order: 1 },
    }) as EntityField)

  let data: Record<string, unknown> = {}
  if (operation === 'create' || operation === 'update') {
    let raw: unknown
    try {
      raw = await request.json()
    } catch {
      return addCorsHeaders(createApiError('Invalid JSON body', 400, undefined, 'INVALID_JSON'), request)
    }
    const input = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw).filter(([key]) => !CHILD_MANAGED_KEYS.has(key)))
      : raw
    const childEntity = { slug: childType, fields: childFields } as EntityConfig
    const schemas = generateEntitySchemas(childEntity, { includeChildEntities: false, translate: await validationTranslatorFor(request) })
    const validation = (operation === 'create' ? schemas.create : schemas.update).safeParse(input)
    if (!validation.success) {
      return addCorsHeaders(createApiError(validationErrorMessage(validation.error.issues), 400, validation.error.issues, 'VALIDATION_ERROR'), request)
    }
    data = validation.data as Record<string, unknown>
    const xssField = checkNameFieldXss(childEntity, data)
    if (xssField) {
      return addCorsHeaders(createApiError(`Field '${xssField}' must not contain HTML markup`, 400, undefined, 'INVALID_FIELD_VALUE'), request)
    }
  }

  const teamValidation = await validateTeamContextWithBypass(request, authResult, userId)
  if (teamValidation.valid === false) return teamValidation.error
  const { teamId, isBypass } = teamValidation
  if (write && !teamId) {
    return addCorsHeaders(createApiError('Team context required for update operations. Include x-team-id header.', 400, undefined, 'TEAM_CONTEXT_REQUIRED'), request)
  }
  // As the entity handlers: a read under admin bypass skips the role check, a write always runs it
  if (teamId && (write || !isBypass)) {
    const permDenied = await checkAuthPermission(authResult, parentConfig.slug, write ? 'update' : 'read', teamId, request)
    if (permDenied) return permDenied
  }

  // The parent must be a record this caller can read; otherwise its children do not exist for them
  const scope = await visibleRecordScope(parentConfig, parentId, { userId, teamId, isBypass })
  const parent = scope && await noRowOnMalformedId(queryWithRLS<{ id: string }>(
    `SELECT t.id FROM "${getTableName(parentConfig)}" t WHERE ${scope.where.join(' AND ')}`,
    scope.params,
    userId
  ))
  if (!parent?.[0]) return notFound('Item not found')

  if (write) {
    const invalidReference = await rejectInvisibleRelations(childFields, data, userId, request, authResult.type === 'api-key')
    if (invalidReference) return invalidReference
  }

  const idStrategy = (child.config as { idStrategy?: { type?: string } }).idStrategy?.type || 'uuid'
  return { userId, parentId, childTable: child.tableName, childFields, idStrategy, data }
}

/**
 * An id the id column's type cannot hold (text on a uuid column, letters on a serial one: SQLSTATE 22P02) matches no
 * row, so the lookup answers 404 like any unknown id instead of failing. Used where the ids are the only values a
 * client controls that the schema has not already typed (the child routes, and the by-id read, update and delete).
 */
async function noRowOnMalformedId<T>(rows: Promise<T[]>): Promise<T[]> {
  try {
    return await rows
  } catch (error) {
    if (asPgError(error)?.code === '22P02') return []
    throw error
  }
}

/** Column list and bound values for the validated fields; column names come only from the child's config. */
function childColumns(ctx: ChildContext, firstParam: number) {
  const columns: string[] = []
  const placeholders: string[] = []
  const values: unknown[] = []
  for (const field of ctx.childFields) {
    if (field.api.readOnly || !(field.name in ctx.data)) continue
    const bound = bindFieldValue(field, ctx.data[field.name])
    columns.push(`"${field.name}"`)
    placeholders.push(`$${firstParam + values.length}${bound.cast}`)
    values.push(bound.value)
  }
  return { columns, placeholders, values }
}

async function runChildHandler(
  request: NextRequest,
  context: ChildRouteParams,
  operation: ChildOperation,
  run: (ctx: ChildContext, childId: string | undefined) => Promise<NextResponse>
): Promise<NextResponse> {
  return runWithAuditLog(request, async audit => {
    try {
      const ctx = await resolveChildContext(request, audit, context, operation)
      if (!('childTable' in ctx)) return ctx
      return addCorsHeaders(await run(ctx, (await context.params).childId), request)
    } catch (error) {
      console.error('Error in child entity handler:', error)
      return addCorsHeaders(createApiError('Internal server error', 500), request)
    }
  })
}

/** GET /api/v1/[entity]/[id]/child/[childType] */
export async function handleChildList(request: NextRequest, context: ChildRouteParams): Promise<NextResponse> {
  return runChildHandler(request, context, 'list', async ctx => {
    const rows = await queryWithRLS<Record<string, unknown>>(
      `SELECT * FROM "${ctx.childTable}" WHERE "parentId" = $1 ORDER BY "createdAt" DESC`,
      [ctx.parentId],
      ctx.userId
    )
    return createApiResponse(rows)
  })
}

/** POST /api/v1/[entity]/[id]/child/[childType] */
export async function handleChildCreate(request: NextRequest, context: ChildRouteParams): Promise<NextResponse> {
  return runChildHandler(request, context, 'create', async ctx => {
    const head = ctx.idStrategy === 'serial' ? ['"parentId"'] : ['id', '"parentId"']
    const headValues: unknown[] = ctx.idStrategy === 'serial' ? [ctx.parentId] : [globalThis.crypto.randomUUID(), ctx.parentId]
    const { columns, placeholders, values } = childColumns(ctx, headValues.length + 1)
    const { rows } = await mutateWithRLS<Record<string, unknown>>(
      `INSERT INTO "${ctx.childTable}" (${[...head, ...columns, '"createdAt"', '"updatedAt"'].join(', ')})
       VALUES (${[...headValues.map((_, i) => `$${i + 1}`), ...placeholders, 'NOW()', 'NOW()'].join(', ')})
       RETURNING *`,
      [...headValues, ...values],
      ctx.userId
    )
    return createApiResponse(rows[0])
  })
}

/** PUT /api/v1/[entity]/[id]/child/[childType]/[childId] */
export async function handleChildUpdate(request: NextRequest, context: ChildRouteParams): Promise<NextResponse> {
  return runChildHandler(request, context, 'update', async (ctx, childId) => {
    const { columns, placeholders, values } = childColumns(ctx, 3)
    if (columns.length === 0) return createApiError('No fields to update', 400, undefined, 'VALIDATION_ERROR')
    const rows = await noRowOnMalformedId(mutateWithRLS<Record<string, unknown>>(
      `UPDATE "${ctx.childTable}"
       SET ${[...columns.map((column, i) => `${column} = ${placeholders[i]}`), '"updatedAt" = NOW()'].join(', ')}
       WHERE "id" = $1 AND "parentId" = $2
       RETURNING *`,
      [childId, ctx.parentId, ...values],
      ctx.userId
    ).then(result => result.rows))
    return rows[0] ? createApiResponse(rows[0]) : createApiError('Child entity not found', 404, undefined, 'NOT_FOUND')
  })
}

/** DELETE /api/v1/[entity]/[id]/child/[childType]/[childId] */
export async function handleChildDelete(request: NextRequest, context: ChildRouteParams): Promise<NextResponse> {
  return runChildHandler(request, context, 'delete', async (ctx, childId) => {
    const rows = await noRowOnMalformedId(mutateWithRLS<{ id: string }>(
      `DELETE FROM "${ctx.childTable}" WHERE "id" = $1 AND "parentId" = $2 RETURNING id`,
      [childId, ctx.parentId],
      ctx.userId
    ).then(result => result.rows))
    return rows[0]
      ? NextResponse.json({ success: true, message: 'Child entity deleted successfully', id: rows[0].id })
      : createApiError('Child entity not found', 404, undefined, 'NOT_FOUND')
  })
}

/**
 * Handle CORS preflight for all generic endpoints
 */
export async function handleGenericOptions(request: NextRequest): Promise<NextResponse> {
  return handleCorsPreflightRequest(request)
}

/**
 * Helper function to handle JSONB field distinct queries
 */
async function handleDistinctJsonbField(
    entityConfig: EntityConfig,
    fieldName: string,
    url: URL,
    userId: string | null,
    limit: number
): Promise<NextResponse> {
  const tableName = getTableName(entityConfig)
  const parentId = url.searchParams.get('parentId')

  let query: string
  const queryParams: unknown[] = []
  let paramIndex = 1

  // Build JSONB extraction query
  query = `
    SELECT DISTINCT
      elem.value as value,
      elem.value as label,
      '${entityConfig.slug}' as "entityType"
    FROM (
      SELECT jsonb_array_elements_text("${fieldName}") as value
      FROM "${tableName}"
      WHERE "${fieldName}" IS NOT NULL
      AND jsonb_array_length("${fieldName}") > 0
  `

  // Add parent filter if provided (for child entities)
  // Convention: child entities use "parentId" column as FK to parent
  if (parentId) {
    query += ` AND "parentId" = $${paramIndex++}`
    queryParams.push(parentId)
  }

  // Add user filter if authenticated and not shared (CASE 1 only)
  if (userId && !entityConfig.access?.shared) {
    query += ` AND "userId" = $${paramIndex++}`
    queryParams.push(userId)
  }

  // Anonymous public access: the values of published rows only, whose publishedAt (if the entity has one) has come,
  // the same rule as the anonymous list (#171, #542)
  if (entityConfig.access?.public === true && userId === null && entityConfig.fields.some((f: EntityField) => f.name === 'status')) {
    query += ` AND "status" = 'published'${publishedAtClause(entityConfig)}`
  }

  query += `) as elem ORDER BY elem.value ASC LIMIT $${paramIndex++}`
  queryParams.push(limit)

  const results = await queryWithRLS(query, queryParams, userId)

  return NextResponse.json({
    success: true,
    data: results,
    meta: {
      entityType: entityConfig.slug,
      field: fieldName,
      total: results.length,
      timestamp: new Date().toISOString(),
      mode: 'distinct-jsonb'
    }
  })
}
