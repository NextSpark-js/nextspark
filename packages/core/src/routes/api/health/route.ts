import { queryWithRLS } from "@nextsparkjs/core/lib/db";
import { withRateLimitTier, rateLimitStore } from "@nextsparkjs/core/lib/api/rate-limit";
import { corsPreflight } from "@nextsparkjs/core/lib/api/cors-response";
import { authenticateRequest } from "@nextsparkjs/core/lib/api/auth/dual-auth";
import { NextRequest, NextResponse } from "next/server";

export const GET = withRateLimitTier(async (request: NextRequest) => {
  let dbStatus: 'connected' | 'disconnected' = 'disconnected';
  let dbError: string | undefined;

  try {
    await queryWithRLS('SELECT 1');
    dbStatus = 'connected';
  } catch (error) {
    dbError = error instanceof Error ? error.message : 'Unknown error';
    console.error('[health] Database connection failed:', error);
  }

  const healthy = dbStatus === 'connected';

  // Public response: only healthy/unhealthy status
  const publicResponse = {
    status: healthy ? 'healthy' : 'unhealthy',
    timestamp: new Date().toISOString(),
  };

  // Check if caller is authenticated for detailed info. Public endpoint: any
  // valid API key (whatever its scopes) may see the detailed status, so the
  // scope-agnostic opt-out is explicit here (#93).
  const authResult = await authenticateRequest(request, { allowAnyScope: true });
  const isAuthenticated = authResult.success && authResult.user;

  if (!isAuthenticated) {
    return NextResponse.json(publicResponse, { status: healthy ? 200 : 503 });
  }

  // Authenticated callers get detailed service status
  return NextResponse.json({
    ...publicResponse,
    services: {
      database: dbStatus,
      // 'redis' (shared), 'memory' (per instance) or 'disabled'
      rateLimit: await rateLimitStore(),
      api: 'operational',
    },
    ...(dbError ? { error: dbError } : {}),
  }, { status: healthy ? 200 : 503 });
}, 'read');

export const OPTIONS = corsPreflight;
