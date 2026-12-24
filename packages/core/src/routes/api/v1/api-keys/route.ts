import { NextRequest, NextResponse } from 'next/server';
import { queryWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db';
import {
  createApiResponse,
  createApiError,
  withApiLogging,
  handleCorsPreflightRequest,
  addCorsHeaders,
  readJsonObject,
} from '@nextsparkjs/core/lib/api/helpers';
import { authenticateRequest, createAuthFailureResponse, resolveTeamContext } from '@nextsparkjs/core/lib/api/auth/dual-auth';
import { ApiKeyManager, getApiScopes, API_KEY_LIMITS, apiKeyNameSchema } from '@nextsparkjs/core/lib/api/keys';
import { validateScopesForUser } from '@nextsparkjs/core/lib/api/auth';
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit';
import { planRefusal } from '@nextsparkjs/core/lib/billing/plan-refusal';
import * as z from 'zod';

const createApiKeySchema = z.object({
  name: apiKeyNameSchema,
  scopes: z.array(z.string()).min(1, 'At least one scope is required'),
  expiresAt: z.string().datetime().optional()
});

// Handle CORS preflight
export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflightRequest(request);
}

// GET /api/v1/api-keys - List user's API keys with dual auth
export const GET = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
  try {
    // Authenticate using dual auth. Session users have admin access; API keys
    // need the scope declared here, enforced at the entry point (#93).
    const authResult = await authenticateRequest(req, { requiredScope: 'admin:api-keys' });

    if (!authResult.success) {
      return createAuthFailureResponse(authResult);
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse;
    }

    const apiKeys = await queryWithRLS<{
      id: string;
      keyPrefix: string;
      name: string;
      scopes: string[];
      status: 'active' | 'inactive' | 'expired';
      lastUsedAt: string | null;
      expiresAt: string | null;
      createdAt: string;
      updatedAt: string;
    }>(
      `SELECT id, "keyPrefix", name, scopes, status, "lastUsedAt", "expiresAt", "createdAt", "updatedAt"
       FROM "api_key" 
       WHERE "userId" = $1 
       ORDER BY "createdAt" DESC`,
      [authResult.user!.id],
      authResult.user!.id
    );

    // Optimización: Una sola consulta para todas las estadísticas (evita N+1)
    const keyIds = apiKeys.map(key => key.id);
    let allStats: { 
      apiKeyId: string;
      total_requests: number; 
      last_24h: number;
      avg_response_time: number;
    }[] = [];
    
    // Intentar obtener estadísticas si existe la tabla api_audit_log
    if (keyIds.length > 0) {
      try {
        allStats = await queryWithRLS<{ 
          apiKeyId: string;
          total_requests: number; 
          last_24h: number;
          avg_response_time: number;
        }>(
          `SELECT 
             "apiKeyId",
             COUNT(*) as total_requests,
             COUNT(CASE WHEN "createdAt" > NOW() - INTERVAL '24 hours' THEN 1 END) as last_24h,
             AVG("responseTime") as avg_response_time
           FROM "api_audit_log" 
           WHERE "apiKeyId" = ANY($1)
           GROUP BY "apiKeyId"`,
          [keyIds],
          authResult.user!.id
        );
      } catch (error: unknown) {
        // Si la tabla api_audit_log no existe, simplemente usar estadísticas vacías
        if (error && typeof error === 'object' && 'code' in error && error.code === '42P01') {
          console.warn('api_audit_log table does not exist, returning empty stats');
          allStats = [];
        } else {
          throw error;
        }
      }
    }

    // Crear mapa de estadísticas para lookup O(1)
    const statsMap = new Map(
      allStats.map(stat => [stat.apiKeyId, stat])
    );

    // Combinar datos con estadísticas
    const keysWithStats = apiKeys.map((key) => ({
      ...key,
      usage_stats: statsMap.get(key.id) || { 
        total_requests: 0, 
        last_24h: 0, 
        avg_response_time: null 
      }
    }));

    const response = createApiResponse(keysWithStats);
    return addCorsHeaders(response, req);
  } catch (error) {
    console.error('Error fetching API keys:', error);
    const response = createApiError('Internal server error', 500);
    return addCorsHeaders(response, req);
  }
}), 'read');

// POST /api/v1/api-keys - Create new API key with dual auth
export const POST = withRateLimitTier(withApiLogging(async (req: NextRequest): Promise<NextResponse> => {
  try {
    // Authenticate using dual auth. Session users have admin access; API keys
    // need the scope declared here, enforced at the entry point (#93).
    const authResult = await authenticateRequest(req, { requiredScope: 'admin:api-keys' });

    if (!authResult.success) {
      return createAuthFailureResponse(authResult);
    }

    if (authResult.rateLimitResponse) {
      return authResult.rateLimitResponse as NextResponse;
    }

    const parsedBody = await readJsonObject(req);
    if (parsedBody.error) return addCorsHeaders(parsedBody.error, req);
    const body = parsedBody.data;
    const validatedData = createApiKeySchema.parse(body);

    // Validar que los scopes sean válidos
    const scopeValidation = ApiKeyManager.validateScopes(validatedData.scopes);
    if (!scopeValidation.valid) {
      // validScopes is what ApiKeyManager.validateScopes accepted against: core's scopes and the project's own (api.scopes)
      const response = createApiError(
        "Invalid scopes provided. The valid scopes are core's and the ones the project declares in api.scopes of config/app.config.ts " +
          "(for example api: { scopes: { 'integrations:write': 'Provision from an external system' } }); they are listed in details.validScopes",
        400,
        {
          invalidScopes: scopeValidation.invalidScopes,
          validScopes: Object.keys(getApiScopes())
        },
        'INVALID_SCOPES'
      );
      return addCorsHeaders(response, req);
    }

    // Validar que el usuario pueda crear API keys con estos scopes.
    // Scope minting is TEAM-role based (see validateScopesForUser) — resolve
    // the team this key is being minted for, unless the caller is a global
    // superadmin or developer, which validateScopesForUser bypasses regardless of team.
    let teamId: string | null = null;
    if (authResult.user!.role !== 'superadmin' && authResult.user!.role !== 'developer') {
      const teamResult = await resolveTeamContext(req, authResult);
      if (teamResult instanceof NextResponse) {
        return teamResult;
      }
      teamId = teamResult;
    }

    const userScopeValidation = await validateScopesForUser(authResult.user!.id, teamId, validatedData.scopes);
    if (!userScopeValidation.valid) {
      const response = createApiError(
        'You do not have permission to create API keys with these scopes', 
        403, 
        { 
          deniedScopes: userScopeValidation.deniedScopes,
          allowedScopes: userScopeValidation.allowedScopes
        },
        'INSUFFICIENT_SCOPE_PERMISSIONS'
      );
      return addCorsHeaders(response, req);
    }

    // The plan of the team the key is minted for (#745). Without a team the caller is a superadmin or a developer, who
    // skip the plan's features and quotas.
    const refusal = teamId ? await planRefusal(authResult.user!.id, teamId, 'api.generate_key') : null;
    if (refusal) {
      return addCorsHeaders(createApiError(refusal.message, refusal.status, undefined, refusal.code), req);
    }

    // Verificar límite de API keys por usuario (máximo 10)
    const existingKeysCount = await queryWithRLS<{ count: number }>(
      'SELECT COUNT(*) as count FROM "api_key" WHERE "userId" = $1 AND status = $2',
      [authResult.user!.id, 'active'],
      authResult.user!.id
    );

    if ((existingKeysCount[0]?.count || 0) >= API_KEY_LIMITS.maxKeysPerUser) {
      const response = createApiError(
        `Maximum number of API keys reached (${API_KEY_LIMITS.maxKeysPerUser})`, 
        429, 
        null,
        'API_KEY_LIMIT_REACHED'
      );
      return addCorsHeaders(response, req);
    }

    // Generar API key
    const { key, hash, prefix } = await ApiKeyManager.generateApiKey();

    // Guardar en DB
    const result = await mutateWithRLS(
      `INSERT INTO "api_key" (id, "keyHash", "keyPrefix", name, "userId", scopes, "expiresAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7) 
       RETURNING id, "keyPrefix", name, scopes, status, "expiresAt", "createdAt"`,
      [
        globalThis.crypto.randomUUID(),
        hash,
        prefix,
        validatedData.name,
        authResult.user!.id,
        validatedData.scopes,
        validatedData.expiresAt || null
      ],
      authResult.user!.id
    );

    // Retornar la key completa SOLO una vez
    const responseData = {
      ...(result.rows[0] as Record<string, unknown>),
      key, // Esta es la única vez que se muestra la key completa
      warning: 'Save this API key now. You will not be able to see it again.'
    };

    const response = createApiResponse(responseData, { created: true }, 201);
    return addCorsHeaders(response, req);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const response = createApiError('Validation error', 400, error.issues, 'VALIDATION_ERROR');
      return addCorsHeaders(response, req);
    }
    
    console.error('Error creating API key:', error);
    const response = createApiError('Internal server error', 500);
    return addCorsHeaders(response, req);
  }
}), 'strict');
