import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { RateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit';
import { getClientIp } from '@nextsparkjs/core/lib/api/client-ip';
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url';

// Dynamic import for rate limiting - graceful fallback if not available
let checkDistributedRateLimit: ((id: string, tier: RateLimitTier) => Promise<{ allowed: boolean; limit: number; remaining: number; resetTime: number; retryAfter?: number }>) | null = null;
let createRateLimitErrorResponse: ((result: { allowed: boolean; limit: number; remaining: number; resetTime: number; retryAfter?: number }) => NextResponse) | null = null;

// Lazy-load rate limiting functions on first request
let rateLimitLoaded = false;
async function ensureRateLimitLoaded() {
  if (rateLimitLoaded) return;
  rateLimitLoaded = true;
  try {
    const rateLimitModule = await import('@nextsparkjs/core/lib/api');
    checkDistributedRateLimit = rateLimitModule.checkDistributedRateLimit;
    createRateLimitErrorResponse = rateLimitModule.createRateLimitErrorResponse;
  } catch {
    console.warn('[CSP Report] Rate limiting not available - running without rate limits');
  }
}

/**
 * CSP Violation Report Endpoint
 *
 * Receives Content-Security-Policy violation reports from browsers.
 * Reports are logged for monitoring and debugging CSP issues.
 *
 * Rate limiting: Uses 'api' tier (100 requests/minute per IP) to prevent abuse.
 * Falls back gracefully if rate limiting is not available.
 *
 * NOTE: This is the only copy: the generated host's src/app/api/csp-report/route.ts
 * re-exports it.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP#violation_report_syntax
 */

type Fields = Record<string, unknown>;

// Anyone can post here: what one request writes to the log is bounded
const MAX_VIOLATIONS_LOGGED = 20;
const MAX_TEXT_LENGTH = 300;

const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH) : undefined);
const number = (value: unknown) => (typeof value === 'number' ? value : undefined);
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

/**
 * The violations of a parsed report, in the field names of the log, or null when it is not a report.
 *
 * Browsers with the Reporting API (`report-to`) send an array of reports of any type, with camelCase names under
 * `body`, and WebKit one of those reports on its own; the others (`report-uri`) send one object with kebab-case names
 * under `csp-report`.
 */
function violationsOf(report: unknown): Fields[] | null {
  const reports = Array.isArray(report) ? report : isObject(report) && isObject(report.body) ? [report] : null;
  if (reports) {
    return reports
      .filter((entry) => isObject(entry) && entry.type === 'csp-violation' && isObject(entry.body))
      .map(({ body }) => ({
        documentUri: text(body.documentURL),
        blockedUri: text(body.blockedURL),
        effectiveDirective: text(body.effectiveDirective),
        sourceFile: text(body.sourceFile),
        lineNumber: number(body.lineNumber),
        columnNumber: number(body.columnNumber),
        scriptSample: text(body.sample),
        disposition: text(body.disposition),
      }));
  }
  const violation = isObject(report) ? report['csp-report'] : undefined;
  if (!isObject(violation)) return null;
  return [{
    documentUri: text(violation['document-uri']),
    blockedUri: text(violation['blocked-uri']),
    violatedDirective: text(violation['violated-directive']),
    effectiveDirective: text(violation['effective-directive']),
    sourceFile: text(violation['source-file']),
    lineNumber: number(violation['line-number']),
    columnNumber: number(violation['column-number']),
    scriptSample: text(violation['script-sample']),
    disposition: text(violation['disposition']),
  }];
}

// The app's own URL (see resolveAppUrl)
const getAllowedOrigin = () => {
  return resolveAppUrl();
};

export async function POST(request: NextRequest) {
  await ensureRateLimitLoaded();
  const requestId = randomUUID().slice(0, 8);
  let rateLimitHeaders: Record<string, string> = {};

  // Rate limiting: 100 requests per minute per IP (api tier)
  // Skip if rate limiting is not available
  if (checkDistributedRateLimit && createRateLimitErrorResponse) {
    try {
      const clientIp = getClientIp(request.headers);
      const rateLimitResult = await checkDistributedRateLimit(`csp-report:ip:${clientIp}`, 'api');

      if (!rateLimitResult.allowed) {
        console.warn(`[CSP Report ${requestId}] Rate limit exceeded for IP: ${clientIp}`);
        return createRateLimitErrorResponse(rateLimitResult);
      }

      // Store rate limit headers to include in response
      rateLimitHeaders = {
        'X-RateLimit-Limit': rateLimitResult.limit.toString(),
        'X-RateLimit-Remaining': rateLimitResult.remaining.toString(),
        'X-RateLimit-Reset': rateLimitResult.resetTime.toString(),
      };
    } catch (rateLimitError) {
      // Log but continue without rate limiting
      console.warn(`[CSP Report ${requestId}] Rate limit check failed, continuing without:`, {
        error: rateLimitError instanceof Error ? rateLimitError.message : 'Unknown error',
      });
    }
  }

  try {
    const contentType = request.headers.get('content-type') || '';

    // CSP reports are sent as application/reports+json, application/csp-report or application/json
    if (!['application/reports+json', 'application/csp-report', 'application/json'].some((type) => contentType.includes(type))) {
      console.warn(`[CSP Report ${requestId}] Invalid content-type: ${text(contentType)}`);
      return new Response('Invalid content type', { status: 400 });
    }

    let rawBody: string | undefined;
    try {
      rawBody = await request.text();
      const violations = violationsOf(JSON.parse(rawBody));

      if (!violations) {
        console.warn(`[CSP Report ${requestId}] Invalid report format`, {
          bodyPreview: rawBody.slice(0, 200),
        });
        return new Response('Invalid report format', { status: 400 });
      }

      // Log the violations for monitoring
      // In production, you might want to send this to a logging service like Datadog, Sentry, etc.
      for (const violation of violations.slice(0, MAX_VIOLATIONS_LOGGED)) {
        console.warn(`[CSP Violation ${requestId}]`, { ...violation, timestamp: new Date().toISOString() });
      }
      if (violations.length > MAX_VIOLATIONS_LOGGED) {
        console.warn(`[CSP Report ${requestId}] ${violations.length - MAX_VIOLATIONS_LOGGED} more violations not logged`);
      }

      // Return 204 No Content - browsers don't expect a response body
      return new Response(null, {
        status: 204,
        headers: rateLimitHeaders,
      });
    } catch (parseError) {
      console.error(`[CSP Report ${requestId}] JSON parse error:`, {
        error: parseError instanceof Error ? parseError.message : 'Unknown error',
        bodyPreview: rawBody?.slice(0, 200),
      });
      // Still return 204 to not break browser behavior
      return new Response(null, { status: 204 });
    }
  } catch (error) {
    console.error(`[CSP Report ${requestId}] Unexpected error:`, {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    // Still return 204 to not break browser behavior
    return new Response(null, { status: 204 });
  }
}

// Handle preflight requests for CORS
// Restrict to same origin instead of allowing all origins
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': getAllowedOrigin(),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
