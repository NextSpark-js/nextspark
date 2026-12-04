import { NextRequest } from 'next/server';
import { queryOne } from '../db';
import { ApiKeyManager, presentedApiKey } from './keys';
import { apiKeyCache, getCacheKey } from './cache';
import { TeamMemberService } from '../services/team-member.service';
import { ScopeService } from '../services/scope.service';

/**
 * Información de autenticación de API Key
 */
export interface ApiKeyAuth {
  userId: string;
  keyId: string;
  scopes: string[];
}

/**
 * Check if auth object has a specific scope
 */
export function hasScope(auth: { scopes: string[] }, requiredScope: string): boolean {
  return auth.scopes.includes(requiredScope);
}

/**
 * Resultado de validación de API Key
 */
export interface ApiKeyValidationResult {
  success: boolean;
  auth?: ApiKeyAuth;
  error?: string;
}

/**
 * The key validateApiKey accepted for each request, so code that runs around the handler (audit logging) can
 * attribute the request to the key's owner without trusting any header the client sent.
 */
const validatedKeys = new WeakMap<Request, ApiKeyAuth>();

/** The API key validateApiKey accepted for this request, or null when none was validated. */
export function getValidatedApiKey(request: Request): ApiKeyAuth | null {
  return validatedKeys.get(request) ?? null;
}

/**
 * Valida una API Key desde el header Authorization o x-api-key
 */
export async function validateApiKey(request: NextRequest): Promise<ApiKeyAuth | null> {
  // Once per request: the rate limiter and the route both validate the key of the same request.
  const validatedBefore = validatedKeys.get(request);
  if (validatedBefore) return validatedBefore;

  const startTime = Date.now();

  try {
    const apiKey = presentedApiKey(request.headers);

    if (!apiKey) {
      // Añadir delay constante para prevenir timing attacks
      await constantTimeDelay(startTime);
      return null;
    }
    
    // Validar formato básico
    if (!ApiKeyManager.validateKeyFormat(apiKey)) {
      await constantTimeDelay(startTime);
      return null;
    }
    
    // Extraer prefix y generar hash
    const prefix = ApiKeyManager.extractPrefix(apiKey);
    const keyHash = await ApiKeyManager.hashKey(apiKey);
    
    // Buscar en cache primero
    const cacheKey = getCacheKey('api_key', keyHash);
    let keyData = apiKeyCache.get(cacheKey);
    
    if (!keyData) {
      // Si no está en cache, buscar en base de datos
      const dbResult = await queryOne<{
        id: string;
        userId: string;
        scopes: string[];
        status: 'active' | 'inactive' | 'expired';
        expiresAt: string | null;
        failedAttempts: number | null;
        lockedUntil: string | null;
      }>(
        `SELECT id, "userId", scopes, status, "expiresAt", "failedAttempts", "lockedUntil"
         FROM "api_key" 
         WHERE "keyHash" = $1 AND "keyPrefix" = $2`,
        [keyHash, prefix]
      );
      
      if (dbResult) {
        keyData = {
          id: dbResult.id,
          userId: dbResult.userId,
          scopes: dbResult.scopes,
          status: dbResult.status,
          expiresAt: dbResult.expiresAt,
          failedAttempts: dbResult.failedAttempts,
          lockedUntil: dbResult.lockedUntil
        };
        
        // Cachear por 5 minutos
        apiKeyCache.set(cacheKey, keyData, 300000);
      }
    }
    
    if (!keyData) {
      await constantTimeDelay(startTime);
      return null;
    }
    
    // Verificar bloqueo por intentos fallidos
    if (keyData.lockedUntil && new Date(keyData.lockedUntil) > new Date()) {
      await constantTimeDelay(startTime);
      return null;
    }
    
    // Verificar que esté activa
    if (keyData.status !== 'active') {
      await constantTimeDelay(startTime);
      return null;
    }
    
    // Verificar expiración y actualizar status si es necesario
    if (keyData.expiresAt && new Date(keyData.expiresAt) < new Date()) {
      // Marcar como expirada de forma asíncrona
      markAsExpired(keyData.id, keyHash).catch(console.error);
      await constantTimeDelay(startTime);
      return null;
    }
    
    // The key's status and its owner's role are read on every request, never from the key cache (one indexed join, the
    // read this check already made): a revocation or a suspension (lib/auth/suspension.ts) counts at once on every
    // server instance, not when this process's cached entry expires.
    const current = await queryOne<{ status: string; role: string | null }>(
      'SELECT k.status, u.role FROM "api_key" k LEFT JOIN "users" u ON u.id = k."userId" WHERE k.id = $1',
      [keyData.id]
    );
    if (!current || current.status !== 'active' || current.role === 'suspended') {
      if (current?.status !== 'active') invalidateApiKeyCache(keyHash);
      await constantTimeDelay(startTime);
      return null;
    }

    // Resetear intentos fallidos en caso de éxito
    if (keyData.failedAttempts && keyData.failedAttempts > 0) {
      resetFailedAttempts(keyData.id).catch(console.error);
    }
    
    // Actualizar lastUsedAt de forma asíncrona (no bloquear)
    updateLastUsed(keyData.id).catch(error => {
      console.error('Error updating API key last used:', error);
    });
    
    const validated: ApiKeyAuth = {
      userId: keyData.userId,
      keyId: keyData.id,
      scopes: keyData.scopes || []
    };
    validatedKeys.set(request, validated);
    return validated;
  } catch (error) {
    console.error('Error validating API key:', error);
    await constantTimeDelay(startTime);
    return null;
  }
}

/**
 * Añade un delay constante para prevenir timing attacks
 */
async function constantTimeDelay(startTime: number): Promise<void> {
  const minDelay = 100; // 100ms mínimo
  const elapsed = Date.now() - startTime;
  const remaining = Math.max(0, minDelay - elapsed);
  
  if (remaining > 0) {
    await new Promise(resolve => setTimeout(resolve, remaining));
  }
}

/**
 * Resetea los intentos fallidos de una API key
 */
async function resetFailedAttempts(keyId: string): Promise<void> {
  try {
    await queryOne(
      'UPDATE "api_key" SET "failedAttempts" = 0, "lockedUntil" = NULL WHERE id = $1',
      [keyId]
    );
  } catch (error) {
    console.error('Failed to reset failed attempts:', error);
  }
}

/**
 * Marca una API key como expirada
 */
async function markAsExpired(keyId: string, keyHash: string): Promise<void> {
  try {
    await queryOne(
      'UPDATE "api_key" SET status = $1 WHERE id = $2',
      ['expired', keyId]
    );
    
    // Invalidar cache (la entrada está indexada por hash, no por id)
    invalidateApiKeyCache(keyHash);
  } catch (error) {
    console.error('Failed to mark API key as expired:', error);
  }
}

/**
 * Elimina del cache la entrada de una API key (indexada por keyHash).
 *
 * Debe llamarse cada vez que cambia el `status` de una key (revocación,
 * desactivación, expiración): validateApiKey() consulta el cache ANTES que la
 * base de datos, así que sin esta invalidación una key revocada sigue
 * autenticando hasta que vence el TTL (5 min). Ver #92.
 */
export function invalidateApiKeyCache(keyHash: string): void {
  apiKeyCache.delete(getCacheKey('api_key', keyHash));
}

/**
 * Variante por id para los call sites que no tienen el hash a mano.
 * Hace una lectura extra; prefiere invalidateApiKeyCache(keyHash) cuando el
 * hash ya viene en la fila (por ejemplo vía RETURNING "keyHash").
 */
export async function invalidateApiKeyCacheById(keyId: string): Promise<void> {
  const row = await queryOne<{ keyHash: string }>(
    'SELECT "keyHash" FROM "api_key" WHERE id = $1',
    [keyId]
  );
  if (row?.keyHash) {
    invalidateApiKeyCache(row.keyHash);
  }
}

// Duplicate hasScope function removed - using the one defined above

/**
 * Verifica si una autenticación tiene alguno de los scopes requeridos
 */
export function hasAnyScope(auth: ApiKeyAuth, requiredScopes: string[]): boolean {
  if (auth.scopes.includes('*')) {
    return true;
  }
  
  return requiredScopes.some(scope => auth.scopes.includes(scope));
}

/**
 * Verifica si una autenticación tiene todos los scopes requeridos
 */
export function hasAllScopes(auth: ApiKeyAuth, requiredScopes: string[]): boolean {
  if (auth.scopes.includes('*')) {
    return true;
  }
  
  return requiredScopes.every(scope => auth.scopes.includes(scope));
}

/**
 * Actualiza el timestamp de último uso de una API key
 */
async function updateLastUsed(keyId: string): Promise<void> {
  try {
    await queryOne(
      'UPDATE "api_key" SET "lastUsedAt" = CURRENT_TIMESTAMP WHERE id = $1',
      [keyId]
    );
  } catch (error) {
    // No lanzar error, solo logear
    console.error('Failed to update API key last used timestamp:', error);
  }
}

/**
 * Obtiene información del usuario asociado a una API key
 */
export async function getApiKeyUser(auth: ApiKeyAuth) {
  try {
    const user = await queryOne<{
      id: string;
      email: string;
      firstName: string | null;
      lastName: string | null;
      role: string;
    }>(
      'SELECT id, email, "firstName", "lastName", role FROM "users" WHERE id = $1',
      [auth.userId]
    );
    
    return user;
  } catch (error) {
    console.error('Error fetching API key user:', error);
    return null;
  }
}

/**
 * Verifica si un usuario puede crear API keys.
 *
 * Superadmin and developer are GLOBAL roles (`users.role`) and are always allowed. Any
 * other user is allowed only if they hold a team role that itself grants
 * `admin:api-keys`/`admin:users`-equivalent scopes for at least one team —
 * i.e. the same source of truth `validateScopesForUser` uses, checked
 * without a specific team in mind (any qualifying membership is enough).
 */
export async function canCreateApiKeys(userId: string): Promise<boolean> {
  try {
    const user = await queryOne<{ role: string }>(
      'SELECT role FROM "users" WHERE id = $1',
      [userId]
    );

    if (!user) {
      return false;
    }

    if (user.role === 'superadmin' || user.role === 'developer') {
      return true;
    }

    const memberships = await TeamMemberService.listByUser(userId);
    return memberships.some(({ role }) => {
      const scopes = ScopeService.getRoleScopes(role);
      return scopes.includes('*') || scopes.includes('admin:api-keys');
    });
  } catch (error) {
    console.error('Error checking API key creation permissions:', error);
    return false;
  }
}

/**
 * Valida que los scopes solicitados sean permitidos para el usuario, en el
 * contexto de un team específico.
 *
 * Superadmin and developer are GLOBAL roles (`users.role`) — they never appear in
 * `AVAILABLE_ROLES` (team roles), so they're special-cased here rather than
 * inside the scope registry. Every other user is resolved through their
 * TEAM role for `teamId` (not their global `users.role` — NextSpark's
 * entity authorization model is team-scoped, see `app.config.ts`), and the
 * allowed-scope set comes from the same registry-backed
 * `ScopeService.getRoleScopes()` that session auth's implicit scopes
 * (`generateScopesForRole` in `helpers.ts`) and `checkPermission()` both
 * ultimately derive from — so minting and enforcement can't diverge again.
 */
export async function validateScopesForUser(
  userId: string,
  teamId: string | null,
  requestedScopes: string[]
): Promise<{
  valid: boolean;
  allowedScopes: string[];
  deniedScopes: string[];
}> {
  try {
    const user = await queryOne<{ role: string }>(
      'SELECT role FROM "users" WHERE id = $1',
      [userId]
    );

    if (!user) {
      return {
        valid: false,
        allowedScopes: [],
        deniedScopes: requestedScopes
      };
    }

    if (user.role === 'superadmin' || user.role === 'developer') {
      return {
        valid: true,
        allowedScopes: requestedScopes,
        deniedScopes: []
      };
    }

    if (!teamId) {
      // Non-superadmin with no resolvable team context cannot mint any
      // team-scoped API key — there is no role to check scopes against.
      return {
        valid: false,
        allowedScopes: [],
        deniedScopes: requestedScopes
      };
    }

    const teamRole = await TeamMemberService.getRole(teamId, userId);
    if (!teamRole) {
      return {
        valid: false,
        allowedScopes: [],
        deniedScopes: requestedScopes
      };
    }

    const allowedScopes = [
      ...ScopeService.getBaseScopes(),
      ...ScopeService.getRoleScopes(teamRole)
    ];

    // Si tiene acceso completo, permitir todo
    if (allowedScopes.includes('*')) {
      return {
        valid: true,
        allowedScopes: requestedScopes,
        deniedScopes: []
      };
    }

    // Filtrar scopes permitidos y denegados
    const validScopes = requestedScopes.filter(scope => allowedScopes.includes(scope));
    const deniedScopes = requestedScopes.filter(scope => !allowedScopes.includes(scope));

    return {
      valid: deniedScopes.length === 0,
      allowedScopes: validScopes,
      deniedScopes
    };
  } catch (error) {
    console.error('Error validating scopes for user:', error);
    return {
      valid: false,
      allowedScopes: [],
      deniedScopes: requestedScopes
    };
  }
}
