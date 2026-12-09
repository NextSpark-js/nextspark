import { NextRequest, NextResponse } from 'next/server';
import { queryWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db';
import {
  createApiResponse,
  createApiError,
  parsePaginationParams,
  createPaginationMeta,
  parseFilters,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
  parseMetaParams,
  includeEntityMetadata,
  handleEntityMetadataInResponse,
  processEntityMetadata,
  readJsonObject,
} from '@nextsparkjs/core/lib/api/helpers';
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth';
import { hasAdminPermission } from '@nextsparkjs/core/lib/api/auth/permissions';
import { ASSIGNABLE_USER_ROLES, canGrantUserRole } from '@nextsparkjs/core/lib/auth/assignable-roles';
import * as z from 'zod';
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit';
import { ownAvatarImageSchema, updateProfileSchema } from '@nextsparkjs/core/lib/users/schema';
import { containsPattern, LIKE_ESCAPE_CLAUSE } from '@nextsparkjs/core/lib/utils/like-pattern';
import { searchTermTooLongError } from '@nextsparkjs/core/lib/api/error-response';
import { I18N_CONFIG } from '@nextsparkjs/core/lib/config';

// The profile fields take the limits of updating a user (`updateProfileSchema`); a new user needs a first and a last name
const createUserSchema = updateProfileSchema
  .pick({ firstName: true, lastName: true, country: true, language: true, timezone: true })
  .extend({
    email: z.string().email('Invalid email format'),
    firstName: updateProfileSchema.shape.firstName.unwrap(),
    lastName: updateProfileSchema.shape.lastName.unwrap().min(1, 'Last name is required'),
    country: updateProfileSchema.shape.country.unwrap(),
    image: ownAvatarImageSchema.optional(),
    language: updateProfileSchema.shape.language, // no default here: the route falls back to the project default locale (#697)
    timezone: updateProfileSchema.shape.timezone.unwrap().default('UTC'),
    role: z.enum(ASSIGNABLE_USER_ROLES).default('member'),
    metas: z.record(z.string(), z.any()).optional()
  });

/** The columns `?search=` matches, and the only names `?searchField=` accepts (a relation select asks for its titleField). */
const USER_SEARCH_FIELDS = ['email', 'name', 'firstName', 'lastName'] as const;

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request);
}

// GET /api/v1/users - List users with dual auth
export const GET = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
  try {
    // Authenticate using dual auth; the API-key scope is declared at the entry
    // point, which fails closed for keys that lack it (#93).
    const authResult = await authenticateRequest(req, { requiredScope: 'users:read' });

    if (!authResult.success) {
      return createAuthFailureResponse(authResult);
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse;
    }

    // SECURITY: Only a superadmin or a developer can list all users
    if (!hasAdminPermission(authResult, 'users:read')) {
      const response = createApiError('Insufficient permissions. Superadmin access required.', 403);
      return addCorsHeaders(response, req);
    }

    const metaParams = parseMetaParams(req);
    const { page, limit, offset } = parsePaginationParams(req);
    const filters = parseFilters(req);

    // Build WHERE clause based on filters
    let whereClause = 'WHERE 1=1';
    const queryParams: (string | number)[] = [];
    let paramCount = 1;

    if (filters.role) {
      whereClause += ` AND role = $${paramCount}`;
      queryParams.push(filters.role);
      paramCount++;
    }

    // search: email, name, first and last name. A searchField must be one of them; the names written into the SQL
    // are the constants above, never the caller's value.
    const { searchParams } = new URL(req.url);
    const searchField = searchParams.get('searchField');
    if (searchField && !(USER_SEARCH_FIELDS as readonly string[]).includes(searchField)) {
      const response = createApiError(
        `Unknown search field for users: ${searchField}`,
        400,
        { invalidKeys: [searchField], allowedKeys: [...USER_SEARCH_FIELDS] },
        'INVALID_SEARCH_FIELD'
      );
      return addCorsHeaders(response, req);
    }
    const search = searchParams.get('search')?.trim();
    const tooLong = searchTermTooLongError(search);
    if (tooLong) return addCorsHeaders(tooLong, req);
    if (search) {
      whereClause += ` AND (${USER_SEARCH_FIELDS.map(field => `"${field}" ILIKE $${paramCount} ${LIKE_ESCAPE_CLAUSE}`).join(' OR ')})`;
      queryParams.push(containsPattern(search));
      paramCount++;
    }

    // Add pagination params
    queryParams.push(limit, offset);

    const users = await queryWithRLS(
      `SELECT id, email, name, "firstName", "lastName", image, country, timezone, language, role, "emailVerified", "createdAt", "updatedAt"
       FROM "users"
       ${whereClause}
       ORDER BY "createdAt" DESC
       LIMIT $${paramCount++} OFFSET $${paramCount++}`,
      queryParams,
      authResult.user!.id
    );

    // Get total count for pagination
    const totalResult = await queryWithRLS<{ count: number }>(
      `SELECT COUNT(*) as count FROM "users" ${whereClause}`,
      queryParams.slice(0, -2), // Remove limit and offset
      authResult.user!.id
    );

    const total = totalResult[0]?.count || 0;
    const paginationMeta = createPaginationMeta(page, limit, total);

    // Include metadata if requested (usando helper compartido)
    const usersWithMeta = await includeEntityMetadata('user', users as { id: string }[], metaParams, authResult.user!.id);

    const response = createApiResponse(usersWithMeta, paginationMeta);
    return addCorsHeaders(response, req);
  } catch (error) {
    console.error('Error fetching users:', error);
    const response = createApiError('Internal server error', 500);
    return addCorsHeaders(response, req);
  }
}), 'read');

// POST /api/v1/users - Create user with dual auth
export const POST = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
  try {
    // Authenticate using dual auth; the API-key scope is declared at the entry
    // point, which fails closed for keys that lack it (#93).
    const authResult = await authenticateRequest(req, { requiredScope: 'users:write' });

    if (!authResult.success) {
      return createAuthFailureResponse(authResult);
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse;
    }

    // SECURITY: Only a superadmin or a developer can create users
    if (!hasAdminPermission(authResult, 'users:write')) {
      const response = createApiError('Insufficient permissions. Superadmin access required.', 403);
      return addCorsHeaders(response, req);
    }

    const parsedBody = await readJsonObject(req);
    if (parsedBody.error) return addCorsHeaders(parsedBody.error, req);
    const body = parsedBody.data;
    const { metas, ...userData } = body;
    const validatedData = createUserSchema.parse(userData);

    // SECURITY: only a developer grants the developer role
    if (!canGrantUserRole(authResult.user!.role, validatedData.role)) {
      const response = createApiError('Only a developer can grant the developer role', 403, null, 'FORBIDDEN');
      return addCorsHeaders(response, req);
    }
      
    // Check if email already exists
    const existingUser = await queryWithRLS(
      'SELECT id FROM "users" WHERE email = $1',
      [validatedData.email],
      authResult.user!.id
    );

    if (existingUser.length > 0) {
      const response = createApiError('Email already exists', 409, null, 'EMAIL_EXISTS');
      return addCorsHeaders(response, req);
    }

    const newUserId = globalThis.crypto.randomUUID();

    // Create user
    const result = await mutateWithRLS(
      `INSERT INTO "users" (id, email, "firstName", "lastName", country, image, language, timezone, role, "emailVerified")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) RETURNING *`,
      [
        newUserId,
        validatedData.email,
        validatedData.firstName,
        validatedData.lastName,
        validatedData.country,
        validatedData.image || null,
        validatedData.language ?? I18N_CONFIG.defaultLocale, // the project's default language, as a sign-up gets (#697)
        validatedData.timezone,
        validatedData.role
      ],
      authResult.user!.id
    );

    const createdUser = result.rows[0];

    // Handle metadata if provided (usando helper compartido)
    const metadataWasProvided = Boolean(metas && typeof metas === 'object' && Object.keys(metas).length > 0);
    
    if (metadataWasProvided) {
      await processEntityMetadata('user', newUserId, metas, authResult.user!.id);
    }

    // Crear respuesta según criterio: incluir metadata solo si se envió en el payload
    const responseData = await handleEntityMetadataInResponse('user', createdUser as { id: string }, metadataWasProvided, authResult.user!.id);
    
    const response = createApiResponse(responseData, { created: true }, 201);
    return addCorsHeaders(response, req);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const response = createApiError('Validation error', 400, error.issues, 'VALIDATION_ERROR');
      return addCorsHeaders(response, req);
    }
    
    console.error('Error creating user:', error);
    const response = createApiError('Internal server error', 500);
    return addCorsHeaders(response, req);
  }
}), 'write');

