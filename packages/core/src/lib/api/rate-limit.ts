import { NextRequest, NextResponse } from 'next/server';
import { unstable_rethrow } from 'next/navigation';
import { getRateLimitForScopes, presentedApiKey } from './keys';
import { validateApiKey, type ApiKeyAuth } from './auth';
import { rateLimitCache, getCacheKey } from './cache';
import { getClientIp } from './client-ip';
import {
  checkRateLimit as checkRedisRateLimit,
  resetRateLimitUsage as resetRedisRateLimit,
  maybeRedisConfigured,
  isRedisConfigured,
  type RateLimitCheckResult as RedisRateLimitResult,
  getRateLimitTierConfig,
  type RateLimitTier,
} from '../rate-limit-redis';
import { checkRequestOrigin } from './request-origin';
import { isRateLimitingDisabled } from './rate-limit-disabled';
import { withCors } from './cors-response';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetTime: number;
  limit: number;
}

/**
 * Verifica el rate limit para un identificador específico
 */
export function checkRateLimit(
  identifier: string, 
  limit: number = 1000, 
  windowMs: number = 60000
): RateLimitResult {
  const now = Date.now();
  const cacheKey = getCacheKey('rate_limit', identifier);
  
  const current = rateLimitCache.get(cacheKey);
  
  if (!current || current.resetTime < now) {
    const resetTime = now + windowMs;
    const newEntry = { count: 1, resetTime };
    
    // Cache con TTL específico para esta ventana
    rateLimitCache.set(cacheKey, newEntry, windowMs);
    
    return { 
      allowed: true, 
      remaining: limit - 1, 
      resetTime,
      limit
    };
  }
  
  if (current.count >= limit) {
    return { 
      allowed: false, 
      remaining: 0, 
      resetTime: current.resetTime,
      limit
    };
  }
  
  // Incrementar contador y actualizar cache
  current.count++;
  const ttl = current.resetTime - now;
  rateLimitCache.set(cacheKey, current, ttl);
  
  return { 
    allowed: true, 
    remaining: limit - current.count, 
    resetTime: current.resetTime,
    limit
  };
}

/** The per-key check each request got, so a request authenticated more than once is counted once. */
const apiKeyChecks = new WeakMap<Request, RateLimitResult>();

/**
 * The per-key limit (checkRateLimit, by the key's id) for a request authenticated with `auth`: a 429 ready to
 * return when the key is over it, null otherwise. Counted once per request, however many times the request is
 * authenticated (authenticateRequest, validateAndAuthenticate*Request). The per-address limit of the route
 * wrapper (withRateLimitTier) still applies on top. It is a safety cap, so DISABLE_RATE_LIMITING does not turn it off.
 */
export function apiKeyRateLimitResponse(request: Request, auth: ApiKeyAuth): NextResponse | null {
  let result = apiKeyChecks.get(request);
  if (!result) {
    // The numbers of the `credential` tier (1000 a minute unless rateLimit.tiers says otherwise), as the shared count
    const { limit, windowMs } = getRateLimitTierConfig('credential');
    result = checkRateLimit(auth.keyId, limit, windowMs);
    apiKeyChecks.set(request, result);
  }
  return result.allowed ? null : credentialLimitExceeded(request, result);
}

/** The per-credential check each request got from the shared store, so it is counted there once too. */
const sharedCredentialChecks = new WeakMap<Request, Promise<RateLimitResult>>();

/**
 * The per-credential limit, for an API key or an MCP connection (`auth.keyId` names either): what
 * apiKeyRateLimitResponse counts in this process, and with Redis configured the same limit counted in the shared
 * store (tier `credential`, 1000 a minute unless `rateLimit.tiers` says otherwise). In memory alone the limit is per
 * process: on serverless every instance gives a credential its own 1000, which is close to no limit. The request is
 * refused when either count is over; when Redis fails the shared check lets it through (the limiter fails open) and
 * the count of this process still applies.
 */
export async function credentialRateLimitResponse(request: Request, auth: ApiKeyAuth): Promise<NextResponse | null> {
  const local = apiKeyRateLimitResponse(request, auth);
  if (local || !maybeRedisConfigured()) return local;
  let check = sharedCredentialChecks.get(request);
  if (!check) {
    check = checkRedisRateLimit(auth.keyId, 'credential').then(result => ({
      allowed: result.success,
      remaining: result.remaining,
      resetTime: result.reset,
      limit: result.limit ?? getRateLimitTierConfig('credential').limit,
    }));
    sharedCredentialChecks.set(request, check);
  }
  const result = await check;
  return result.allowed ? null : credentialLimitExceeded(request, result);
}

/**
 * A window as it reads after "per", exact for any number of milliseconds a tier can be set to: `minute`,
 * `5 minutes`, `second`, `30 seconds`, and `1500 ms` for one that is not a whole number of seconds.
 */
export function windowLabel(windowMs: number): string {
  const unit = (count: number, name: string) => (count === 1 ? name : `${count} ${name}s`);
  if (windowMs % 60_000 === 0) return unit(windowMs / 60_000, 'minute');
  if (windowMs % 1000 === 0) return unit(windowMs / 1000, 'second');
  return `${windowMs} ms`;
}

function credentialLimitExceeded(request: Request, result: RateLimitResult): NextResponse {
  const retryAfter = Math.max(1, Math.ceil((result.resetTime - Date.now()) / 1000));
  // The limit is counted in charges, not in requests of the client: one for each authenticated request, and so one
  // more for each API handler an MCP tool calls in process. The message says so, in the window the tier is set to.
  const window = windowLabel(getRateLimitTierConfig('credential').windowMs);
  // With core's CORS for the request: the route returns this as it is, often without withRateLimitTier around it,
  // and a browser from another origin would otherwise see a CORS error instead of the 429 (#432)
  return withCors(NextResponse.json(
    {
      success: false,
      error: 'Rate limit exceeded',
      message: `Too many requests for this credential. Limit: ${result.limit} charges per ${window}: one per request, and one more for each API call an MCP tool makes`,
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfter
    },
    {
      status: 429,
      headers: {
        'X-RateLimit-Limit': result.limit.toString(),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': result.resetTime.toString(),
        'Retry-After': retryAfter.toString()
      }
    }
  ), request);
}

/**
 * Rate limit types for distributed rate limiting
 * Re-export from rate-limit-redis for convenience
 */
export type { RateLimitTier };

/**
 * Check rate limit using Redis (distributed) when configured,
 * falls back to in-memory rate limiting otherwise.
 *
 * @param identifier - Unique identifier (IP, user ID, or combination)
 * @param type - Rate limit tier: 'auth' (60/15min), 'authIdentifier' (5/15min), 'authAccount' (20/15min), 'api' (100/1min), 'strict' (10/1hr), 'read' (200/1min), 'write' (50/1min),
 *   'webhook' (500/1hr), 'ingest' (1000/1min) or a tier declared in `rateLimit.tiers` of app.config
 * @returns Promise with rate limit result
 */
export async function checkDistributedRateLimit(
  identifier: string,
  type: RateLimitTier = 'api'
): Promise<RateLimitResult & { retryAfter?: number }> {
  // Respect DISABLE_RATE_LIMITING env var (dev/testing only)
  if (isRateLimitingDisabled()) {
    return { allowed: true, remaining: 999, resetTime: Date.now() + 60000, limit: 999 }
  }

  // Use Redis if configured (check env vars first for fast path)
  if (maybeRedisConfigured()) {
    const result = await checkRedisRateLimit(identifier, type);

    return {
      allowed: result.success,
      remaining: result.remaining,
      resetTime: result.reset,
      limit: result.limit ?? getRateLimitTierConfig(type).limit,
      retryAfter: result.retryAfter,
    };
  }

  // Fallback to in-memory rate limiting
  const config = getRateLimitTierConfig(type);
  const result = checkRateLimit(`${type}:${identifier}`, config.limit, config.windowMs);

  return {
    ...result,
    retryAfter: result.allowed ? undefined : Math.ceil((result.resetTime - Date.now()) / 1000),
  };
}

/** Forgets what `identifier` has used of a tier, in Redis or in memory, wherever checkDistributedRateLimit counted it. */
export async function resetDistributedRateLimit(identifier: string, type: RateLimitTier): Promise<void> {
  if (maybeRedisConfigured()) return resetRedisRateLimit(identifier, type)
  rateLimitCache.delete(getCacheKey('rate_limit', `${type}:${identifier}`))
}

/**
 * Where the per-address and per-email limits are counted: `redis` (shared by every instance), `memory` (per server
 * process: each instance of a multi-instance or serverless deployment counts on its own, and a restart resets it) or
 * `disabled`: DISABLE_RATE_LIMITING=true, or Upstash variables set while its packages cannot load, which lets every
 * request through.
 */
export async function rateLimitStore(): Promise<'redis' | 'memory' | 'disabled'> {
  if (isRateLimitingDisabled()) return 'disabled'
  if (!maybeRedisConfigured()) return 'memory'
  return (await isRedisConfigured()) ? 'redis' : 'disabled'
}

/**
 * Create a 429 rate limit response
 */
export function createRateLimitErrorResponse(result: RateLimitResult & { retryAfter?: number }): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: 'Rate limit exceeded',
      message: 'Too many requests. Please try again later.',
      code: 'RATE_LIMIT_EXCEEDED',
      meta: {
        limit: result.limit,
        remaining: result.remaining,
        resetTime: new Date(result.resetTime).toISOString(),
        retryAfter: result.retryAfter ?? Math.ceil((result.resetTime - Date.now()) / 1000)
      }
    },
    {
      status: 429,
      headers: {
        'X-RateLimit-Limit': result.limit.toString(),
        'X-RateLimit-Remaining': result.remaining.toString(),
        'X-RateLimit-Reset': result.resetTime.toString(),
        'Retry-After': (result.retryAfter ?? Math.ceil((result.resetTime - Date.now()) / 1000)).toString()
      }
    }
  );
}

/**
 * Check if Redis-based distributed rate limiting might be available
 * (based on environment variables)
 */
export function isDistributedRateLimitAvailable(): boolean {
  return maybeRedisConfigured();
}

/**
 * Aplica rate limiting a una request API
 */
export function applyRateLimit(
  request: NextRequest,
  keyId: string,
  scopes: string[]
): NextResponse | null {
  // Obtener límites basados en scopes
  const rateLimits = getRateLimitForScopes(scopes);
  
  // Usar keyId como identificador único
  const rateLimit = checkRateLimit(keyId, rateLimits.requests, rateLimits.windowMs);
  
  if (!rateLimit.allowed) {
    return withCors(NextResponse.json(
      { 
        success: false,
        error: 'Rate limit exceeded',
        message: 'Too many requests. Please try again later.',
        code: 'RATE_LIMIT_EXCEEDED',
        meta: {
          limit: rateLimit.limit,
          remaining: rateLimit.remaining,
          resetTime: new Date(rateLimit.resetTime).toISOString(),
          retryAfter: Math.ceil((rateLimit.resetTime - Date.now()) / 1000)
        }
      },
      { 
        status: 429,
        headers: {
          'X-RateLimit-Limit': rateLimit.limit.toString(),
          'X-RateLimit-Remaining': rateLimit.remaining.toString(),
          'X-RateLimit-Reset': rateLimit.resetTime.toString(),
          'Retry-After': Math.ceil((rateLimit.resetTime - Date.now()) / 1000).toString()
        }
      }
    ), request);
  }
  
  return null; // No rate limit hit
}

/**
 * Agrega headers de rate limiting a una respuesta
 */
export function addRateLimitHeaders(
  response: NextResponse, 
  keyId: string, 
  scopes: string[]
): NextResponse {
  const rateLimits = getRateLimitForScopes(scopes);
  const rateLimit = checkRateLimit(keyId, rateLimits.requests, rateLimits.windowMs);
  
  response.headers.set('X-RateLimit-Limit', rateLimit.limit.toString());
  response.headers.set('X-RateLimit-Remaining', Math.max(0, rateLimit.remaining).toString());
  response.headers.set('X-RateLimit-Reset', rateLimit.resetTime.toString());
  
  return response;
}

/**
 * Middleware helper para aplicar rate limiting automáticamente
 *
 * Limits per API key, with the limits of the key's scopes, when the request presents a key that validates.
 * The key id and scopes come from that validation, never from request headers; any other request runs the
 * handler without this limit.
 */
export function withRateLimit<T extends unknown[]>(
  handler: (request: NextRequest, ...args: T) => Promise<NextResponse>
) {
  return async (request: NextRequest, ...args: T): Promise<NextResponse> => {
    try {
      const auth = presentedApiKey(request.headers) ? await validateApiKey(request) : null;
      if (!auth) {
        return handler(request, ...args);
      }
      const { keyId, scopes } = auth;

      // Verificar rate limit
      const rateLimitResponse = applyRateLimit(request, keyId, scopes);
      if (rateLimitResponse) {
        return rateLimitResponse;
      }
      
      // Ejecutar handler
      const response = await handler(request, ...args);
      
      // Agregar headers de rate limiting
      return addRateLimitHeaders(response, keyId, scopes);
    } catch (error) {
      // The prerender interrupting the header reads above is Next's, not a rate limiting error
      unstable_rethrow(error);
      // En caso de error, continuar sin rate limiting
      console.error('Rate limiting error:', error);
      return handler(request, ...args);
    }
  };
}

/**
 * Obtiene estadísticas de rate limiting para un keyId
 */
export function getRateLimitStats(keyId: string): {
  currentUsage: number;
  resetTime: number;
  isNearLimit: boolean;
} | null {
  const cacheKey = getCacheKey('rate_limit', keyId);
  const current = rateLimitCache.get(cacheKey);
  
  if (!current) {
    return null;
  }
  
  return {
    currentUsage: current.count,
    resetTime: current.resetTime,
    isNearLimit: current.count > 800 // 80% del límite por defecto
  };
}

/**
 * Limpia manualmente el rate limit para un keyId (útil para testing)
 */
export function clearRateLimit(keyId: string): void {
  const cacheKey = getCacheKey('rate_limit', keyId);
  rateLimitCache.delete(cacheKey);
}

/**
 * Obtiene todas las estadísticas de rate limiting (útil para monitoring)
 */
export function getAllRateLimitStats(): Array<{
  keyId: string;
  count: number;
  resetTime: number;
}> {
  // Obtener estadísticas del cache
  const cacheStats = rateLimitCache.getStats();
  
  return [{
    keyId: 'cache_summary',
    count: cacheStats.active,
    resetTime: Date.now() + 60000 // Próximo cleanup
  }];
}

/**
 * Obtiene estadísticas del cache de rate limiting
 */
export function getRateLimitCacheStats() {
  return rateLimitCache.getStats();
}

/**
 * Higher-Order Component that applies rate limiting to API route handlers.
 *
 * This HOC wraps a Next.js route handler and applies rate limiting using the
 * distributed rate limiting system (Redis when configured, in-memory fallback).
 * Before that it refuses cookie-authenticated writes from an untrusted origin
 * (checkRequestOrigin), so every route that uses it gets that check too. Every
 * response it returns (the route's, its own 429 and the origin check's 403)
 * carries core's CORS for the request (withCors), except in the 'webhook' tier:
 * webhooks are called server to server and get no CORS.
 *
 * Rate limiting strategy:
 * - Counts per client address (getClientIp), for every caller. It runs before the handler has
 *   authenticated anything, so no credential or identity header (x-api-key included) picks the
 *   bucket. A route that authenticates a request with an API key (authenticateRequest,
 *   validateAndAuthenticateRequest, validateAndAuthenticateApiRequest) also limits that key on its own
 *   (apiKeyRateLimitResponse), on top of this per-address limit.
 * - Rate limits are applied per-tier across ALL endpoints (not per-endpoint)
 *
 * Rate limit tiers:
 * - 'auth': 60 per client address, and on the password and code routes 5 per email and address (authIdentifier) and 20 per email (authAccount), per 15 minutes (for authentication endpoints)
 * - 'api': 100 requests per minute (default, general API endpoints)
 * - 'strict': 10 requests per hour (for sensitive operations)
 * - 'read': 200 requests per minute (for read-only operations like GET)
 * - 'write': 50 requests per minute (for write operations like POST/PUT/DELETE)
 * - 'webhook': 500 requests per hour (for webhook endpoints - signature verification is the primary security layer)
 * - 'ingest': 1000 requests per minute (for high-volume ingestion endpoints)
 * - any tier declared in `rateLimit.tiers` of app.config; an undeclared name is limited as 'api'
 *
 * @param handler - The route handler to wrap
 * @param tier - The rate limit tier to apply (default: 'api')
 * @returns A wrapped handler that applies rate limiting before executing the original handler
 *
 * @example
 * // In a route.ts file:
 * export const GET = withRateLimitTier(async (req) => {
 *   // Your handler logic
 *   return NextResponse.json({ data: 'hello' });
 * }, 'read');
 *
 * export const POST = withRateLimitTier(async (req) => {
 *   // Your handler logic
 *   return NextResponse.json({ created: true });
 * }, 'write');
 */
export function withRateLimitTier<T extends unknown[]>(
  handler: (request: NextRequest, ...args: T) => Promise<NextResponse>,
  tier: RateLimitTier = 'api'
) {
  const byAddress = withAddressRateLimit(handler, tier);
  const limited = async (request: NextRequest, ...args: T): Promise<NextResponse> => {
    // Cookie-authenticated writes must come from a trusted origin (see request-origin.ts)
    const checked = checkRequestOrigin(request);
    if (checked instanceof NextResponse) return checked;
    return byAddress(checked, ...args);
  };

  return async (request: NextRequest, ...args: T): Promise<NextResponse> => {
    const response = await limited(request, ...args);
    return tier === 'webhook' ? response : withCors(response, request);
  };
}

/**
 * The per-address, per-tier limit of withRateLimitTier and nothing else: no origin check, no CORS. It is what the
 * generated host puts around a project's or plugin's own Route Handlers (routes/_internal/route-rate-limit), which
 * keep the CORS and origin handling they already have. DISABLE_RATE_LIMITING=true turns it off.
 *
 * The handler's own signature is kept (a method may take no arguments); Next.js always passes the request first.
 */
export function withAddressRateLimit<A extends unknown[], R>(handler: (...args: A) => R, tier: RateLimitTier) {
  return async (...args: A): Promise<Awaited<R> | NextResponse> => {
    if (isRateLimitingDisabled()) return await handler(...args);

    // Per client address and tier, across all endpoints (see withRateLimitTier)
    const request = args[0] as Request;
    const rateLimitResult = await checkDistributedRateLimit(`${tier}:ip:${getClientIp(request.headers)}`, tier);
    if (!rateLimitResult.allowed) return createRateLimitErrorResponse(rateLimitResult);

    const response = await handler(...args);

    // The address bucket's headers, except on a 429 the handler answered itself (the per-key limit): its own
    // X-RateLimit-* describe the limit that was hit. A response with immutable headers (Response.redirect) keeps its own.
    if (response instanceof Response && response.status !== 429) {
      try {
        response.headers.set('X-RateLimit-Limit', rateLimitResult.limit.toString());
        response.headers.set('X-RateLimit-Remaining', Math.max(0, rateLimitResult.remaining).toString());
        response.headers.set('X-RateLimit-Reset', rateLimitResult.resetTime.toString());
      } catch {
        // immutable headers
      }
    }
    return response;
  };
}
