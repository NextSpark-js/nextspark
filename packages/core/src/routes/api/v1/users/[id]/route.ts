import { NextRequest, NextResponse } from 'next/server';
import { queryOneWithRLS, mutateWithRLS, queryWithRLS, withServiceTransaction } from '@nextsparkjs/core/lib/db';
import { LAST_SUPERADMIN, guardLastSuperadmin } from '@nextsparkjs/core/lib/auth/last-superadmin';
import {
  createApiResponse,
  createApiError,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
  parseMetaParams,
  includeEntityMetadataForSingle,
  handleEntityMetadataInResponse,
  processEntityMetadata,
  readJsonObject,
} from '@nextsparkjs/core/lib/api/helpers';
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth';
import { canAccessUser, hasAdminPermission } from '@nextsparkjs/core/lib/api/auth/permissions';
import { ASSIGNABLE_USER_ROLES, canActOnUser, canGrantUserRole, effectiveUserRole } from '@nextsparkjs/core/lib/auth/assignable-roles';
import * as z from 'zod';

import { updateProfileSchema } from '@nextsparkjs/core/lib/users/schema';
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit';

// The last superadmin is never demoted or deleted (guardLastSuperadmin), as in /api/superadmin/users/:id
const lastSuperadminError = () =>
  createApiError('Cannot demote, suspend or delete the last superadmin. Make another user a superadmin first', 409, null, 'LAST_SUPERADMIN');

// Only the profile fields this route stores; the schema also holds name, country and timezone, for the actions
const updateUserSchema = updateProfileSchema.pick({ firstName: true, lastName: true, language: true }).extend({
  role: z.enum(ASSIGNABLE_USER_ROLES).optional(),
  metas: z.record(z.string(), z.any()).optional()
});

// `/api/v1/users/me` (the static me/route.ts) reaches GET and PATCH with id "me": it means the caller, so the
// same allowlist and checks apply as for the caller's own id. DELETE does not resolve it.
const resolveUserId = ({ id }: { id: string }, callerId: string) => (id === 'me' ? callerId : id);

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request);
}

// GET /api/v1/users/:id - Get specific user
export const GET = withRateLimitTier(withApiLogging(async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> => {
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

    const id = resolveUserId(await params, authResult.user!.id);

    // Validate that id is not empty
    if (!id || id.trim() === '') {
      const response = createApiError('User ID or email is required', 400, null, 'MISSING_IDENTIFIER');
      return addCorsHeaders(response, req);
    }

    // SECURITY: a user is readable and editable by themselves, a superadmin or a developer only
    if (!canAccessUser(authResult, id, 'users:read')) {
      const response = createApiError('Insufficient permissions', 403, null, 'FORBIDDEN');
      return addCorsHeaders(response, req);
    }

    // Search by ID or email
    const user = await queryOneWithRLS(
      'SELECT id, email, name, "firstName", "lastName", image, country, timezone, language, role, "emailVerified", "createdAt", "updatedAt" FROM "users" WHERE id = $1 OR email = $1',
      [id],
      authResult.user!.id
    );

    if (!user) {
      const response = createApiError('User not found', 404, null, 'USER_NOT_FOUND');
      return addCorsHeaders(response, req);
    }

    // Handle metadata if requested (usando helper compartido)
    const metaParams = parseMetaParams(req);
    const userWithMeta = await includeEntityMetadataForSingle('user', user as { id: string }, metaParams, authResult.user!.id);

    const response = createApiResponse(userWithMeta);
    return addCorsHeaders(response, req);
  } catch (error) {
    console.error('Error fetching user:', error);
    const response = createApiError('Internal server error', 500);
    return addCorsHeaders(response, req);
  }
}), 'read');

// PATCH /api/v1/users/:id - Update user
export const PATCH = withRateLimitTier(withApiLogging(async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> => {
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

    const id = resolveUserId(await params, authResult.user!.id);

    // Validate that id is not empty
    if (!id || id.trim() === '') {
      const response = createApiError('User ID or email is required', 400, null, 'MISSING_IDENTIFIER');
      return addCorsHeaders(response, req);
    }

    // SECURITY: a user is readable and editable by themselves, a superadmin or a developer only
    if (!canAccessUser(authResult, id, 'users:write')) {
      const response = createApiError('Insufficient permissions', 403, null, 'FORBIDDEN');
      return addCorsHeaders(response, req);
    }

    const parsedBody = await readJsonObject(req);
    if (parsedBody.error) return addCorsHeaders(parsedBody.error, req);
    const body = parsedBody.data;
    const { metas, ...userData } = body;
    const validatedData = updateUserSchema.parse(userData);

    // SECURITY: roles are granted by a superadmin or a developer, never by the user themselves
    if (validatedData.role !== undefined && !hasAdminPermission(authResult, 'users:write')) {
      const response = createApiError('Only a superadmin can change a role', 403, null, 'FORBIDDEN');
      return addCorsHeaders(response, req);
    }

    // SECURITY: the rules of PATCH /api/superadmin/users/:id. Nobody changes their own role, only a developer
    // changes a developer or a superadmin or grants the developer role, and a suspended user comes back only through unsuspend.
    const target = await queryOneWithRLS<{ id: string; role: string; roleBeforeSuspension: string | null }>(
      'SELECT id, role, "roleBeforeSuspension" FROM "users" WHERE id = $1 OR email = $1',
      [id],
      authResult.user!.id
    );
    if (!target) {
      const response = createApiError('User not found', 404, null, 'USER_NOT_FOUND');
      return addCorsHeaders(response, req);
    }
    if (target.id !== authResult.user!.id && !canActOnUser(authResult.user!.role, effectiveUserRole(target.role, target.roleBeforeSuspension))) {
      const response = createApiError('Only a developer can modify a developer or superadmin account', 403, null, 'FORBIDDEN');
      return addCorsHeaders(response, req);
    }
    if (validatedData.role !== undefined) {
      if (target.id === authResult.user!.id) {
        const response = createApiError('Cannot change your own role', 400, null, 'SELF_ROLE_CHANGE');
        return addCorsHeaders(response, req);
      }
      if (target.role === 'suspended') {
        const response = createApiError('User is suspended. Restore access with the unsuspend action of /api/superadmin/users/:id', 400, null, 'USER_SUSPENDED');
        return addCorsHeaders(response, req);
      }
      if (!canGrantUserRole(authResult.user!.role, validatedData.role)) {
        const response = createApiError('Only a developer can grant the developer role', 403, null, 'FORBIDDEN');
        return addCorsHeaders(response, req);
      }
    }

    // Build dynamic update query
    const updates: string[] = [];
    const values: unknown[] = [];
    let paramCount = 1;

    if (validatedData.firstName !== undefined) {
      updates.push(`"firstName" = $${paramCount++}`);
      values.push(validatedData.firstName);
    }

    if (validatedData.lastName !== undefined) {
      updates.push(`"lastName" = $${paramCount++}`);
      values.push(validatedData.lastName);
    }

    if (validatedData.language !== undefined) {
      updates.push(`language = $${paramCount++}`);
      values.push(validatedData.language);
    }

    if (validatedData.role !== undefined) {
      updates.push(`role = $${paramCount++}`);
      values.push(validatedData.role);
    }

    // Verificar si hay algo para actualizar (campos de entidad O metadatos)
    const hasEntityFieldsToUpdate = updates.length > 0;
    const hasMetadataToUpdate = metas && typeof metas === 'object' && Object.keys(metas).length > 0;
    
    if (!hasEntityFieldsToUpdate && !hasMetadataToUpdate) {
      const response = createApiError('No fields to update', 400, null, 'NO_FIELDS');
      return addCorsHeaders(response, req);
    }

    let updatedUser;

    if (hasEntityFieldsToUpdate) {
      // Solo actualizar campos de entidad si hay campos para actualizar
      updates.push(`"updatedAt" = CURRENT_TIMESTAMP`);
      values.push(id);

      const query = `
        UPDATE "users"
        SET ${updates.join(", ")}
        WHERE id = $${paramCount} OR email = $${paramCount}
        RETURNING id, email, name, "firstName", "lastName", image, country, timezone, language, role, "emailVerified", "createdAt", "updatedAt"
      `;

      // A superadmin who stops being one goes through the guard: its lock and the write share one transaction on the
      // service connection (a write on the app pool would wait for that lock outside it). Authorized above.
      const demotesSuperadmin = validatedData.role !== undefined && target.role === 'superadmin'; // role is only member or developer
      const rows = demotesSuperadmin
        ? await guardLastSuperadmin(target.id, authResult.user!.id, () => queryWithRLS(query, values, authResult.user!.id, { service: true }))
        : (await mutateWithRLS(query, values, authResult.user!.id)).rows;
      if (rows === LAST_SUPERADMIN) return addCorsHeaders(lastSuperadminError(), req);
      const result = { rows };

      if (result.rows.length === 0) {
        const response = createApiError('User not found', 404, null, 'USER_NOT_FOUND');
        return addCorsHeaders(response, req);
      }

      updatedUser = result.rows[0];
    } else {
      // Solo metadata a actualizar - obtener usuario existente
      const user = await queryOneWithRLS(
        'SELECT id, email, name, "firstName", "lastName", image, country, timezone, language, role, "emailVerified", "createdAt", "updatedAt" FROM "users" WHERE id = $1 OR email = $1',
        [id],
        authResult.user!.id
      );

      if (!user) {
        const response = createApiError('User not found', 404, null, 'USER_NOT_FOUND');
        return addCorsHeaders(response, req);
      }

      updatedUser = user;
    }

    // Handle metadata if provided (usando helper compartido)
    const metadataWasProvided = Boolean(metas && typeof metas === 'object' && Object.keys(metas).length > 0);
    
    if (metadataWasProvided) {
      await processEntityMetadata('user', (updatedUser as { id: string }).id, metas, authResult.user!.id);
    }

    // Crear respuesta según criterio: incluir metadata solo si se envió en el payload
    const responseData = await handleEntityMetadataInResponse('user', updatedUser as { id: string }, metadataWasProvided, authResult.user!.id);

    const response = createApiResponse(responseData);
    return addCorsHeaders(response, req);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const response = createApiError('Validation error', 400, error.issues, 'VALIDATION_ERROR');
      return addCorsHeaders(response, req);
    }
    
    console.error('Error updating user:', error);
    const response = createApiError('Internal server error', 500);
    return addCorsHeaders(response, req);
  }
}), 'write');

// DELETE /api/v1/users/:id - Delete user
export const DELETE = withRateLimitTier(withApiLogging(async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> => {
  try {
    // Authenticate using dual auth; the API-key scope is declared at the entry
    // point, which fails closed for keys that lack it (#93).
    const authResult = await authenticateRequest(req, { requiredScope: 'users:delete' });

    if (!authResult.success) {
      return createAuthFailureResponse(authResult);
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse;
    }

    const { id } = await params;

    // Validate that id is not empty
    if (!id || id.trim() === '') {
      const response = createApiError('User ID or email is required', 400, null, 'MISSING_IDENTIFIER');
      return addCorsHeaders(response, req);
    }

    // SECURITY: deleting a user is a superadmin (or developer) action
    if (!hasAdminPermission(authResult, 'users:delete')) {
      const response = createApiError('Insufficient permissions. Superadmin access required.', 403, null, 'FORBIDDEN');
      return addCorsHeaders(response, req);
    }

    // First, get the user to check if it exists and prevent self-deletion
    const targetUser = await queryOneWithRLS(
      'SELECT id, email, role, "roleBeforeSuspension" FROM "users" WHERE id = $1 OR email = $1',
      [id],
      authResult.user!.id
    );

    if (!targetUser) {
      const response = createApiError('User not found', 404, null, 'USER_NOT_FOUND');
      return addCorsHeaders(response, req);
    }

    // Prevent self-deletion
    if ((targetUser as Record<string, unknown>).id === authResult.user!.id) {
      const response = createApiError('Cannot delete your own account via API', 403, null, 'SELF_DELETE_FORBIDDEN');
      return addCorsHeaders(response, req);
    }

    if (!canActOnUser(authResult.user!.role, effectiveUserRole((targetUser as { role: string }).role, (targetUser as { roleBeforeSuspension: string | null }).roleBeforeSuspension))) {
      const response = createApiError('Only a developer can delete a developer or superadmin account', 403, null, 'FORBIDDEN');
      return addCorsHeaders(response, req);
    }

    // On the service connection (authorized above), in the lock order of every deletion of a user (see lockTeamOwner).
    // Deleting a superadmin goes through the guard
    const targetId = (targetUser as { id: string }).id;
    const remove = async () => {
      await queryWithRLS('SELECT id FROM "users" WHERE id = $1 FOR NO KEY UPDATE', [targetId], authResult.user!.id, { service: true });
      await queryWithRLS('DELETE FROM "team_members" WHERE "userId" = $1', [targetId], authResult.user!.id, { service: true });
      // Before the user, as every deletion of a user (see UserService.anonymizeAccount); one inserted since goes with the user
      await queryWithRLS('DELETE FROM "session" WHERE "userId" = $1', [targetId], authResult.user!.id, { service: true });
      await queryWithRLS('DELETE FROM "account" WHERE "userId" = $1', [targetId], authResult.user!.id, { service: true });
      return queryWithRLS('DELETE FROM "users" WHERE id = $1 RETURNING id', [targetId], authResult.user!.id, { service: true });
    };
    const rows = (targetUser as { role: string }).role === 'superadmin'
      ? await guardLastSuperadmin(targetId, authResult.user!.id, remove)
      : await withServiceTransaction(remove);
    if (rows === LAST_SUPERADMIN) return addCorsHeaders(lastSuperadminError(), req);
    const result = { rows };

    if (result.rows.length === 0) {
      const response = createApiError('User not found', 404, null, 'USER_NOT_FOUND');
      return addCorsHeaders(response, req);
    }

    const response = createApiResponse({ deleted: true, id });
    return addCorsHeaders(response, req);
  } catch (error) {
    console.error('Error deleting user:', error);
    const response = createApiError('Internal server error', 500);
    return addCorsHeaders(response, req);
  }
}), 'write');
