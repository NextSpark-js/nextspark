import { auth } from "@nextsparkjs/core/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { NextRequest, NextResponse } from "next/server";
import { TEAMS_CONFIG, AUTH_CONFIG } from "@nextsparkjs/core/lib/config";
import { isPublicSignupRestricted } from "@nextsparkjs/core/lib/teams/helpers";
// Registration helpers available if needed: shouldBlockSignup, isDomainAllowed
// Domain validation happens in the registration guard plugin (code sends, email sign-up) and auth.ts databaseHooks
import { TeamService } from "@nextsparkjs/core/lib/services";
import { wrapAuthHandlerWithCors, handleCorsPreflightRequest, addCorsHeaders } from "@nextsparkjs/core/lib/api/helpers";
import { checkDistributedRateLimit, resetDistributedRateLimit } from "@nextsparkjs/core/lib/api/rate-limit";
import { getClientIp, withAuthClientIp } from "@nextsparkjs/core/lib/api/client-ip";
import { withSignupContext } from "@nextsparkjs/core/lib/auth-context";
import { dispatchSecurityNotificationsForRequest } from "@nextsparkjs/core/lib/auth/security-notifications";
import { verifyEmailPageUrl } from "@nextsparkjs/core/lib/auth/verify-email-link";
import { magicLinkFailurePage } from "@nextsparkjs/core/lib/auth/magic-link";
import { withBasePathRequest } from "@nextsparkjs/core/lib/base-path";
import { getAuthReadinessResponse } from "@nextsparkjs/core/lib/auth/runtime-readiness";
import { withCodeSendOutcome } from "@nextsparkjs/core/lib/auth/code-send";
import { authChargeFor, authIdentifierKey, readRequestEmail, refundsOnSuccess } from "@nextsparkjs/core/lib/auth/auth-rate-limit";
import { isDemoMode } from "@nextsparkjs/core/lib/demo/mode";

const handlers = toNextJsHandler(auth);

// Handle CORS preflight requests for cross-origin auth (mobile apps, etc.)
export async function OPTIONS(req: NextRequest) {
  return handleCorsPreflightRequest(req);
}

// Intercept email verification requests to redirect to UI page
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function GET(req: NextRequest, context: { params: Promise<{ all: string[] }> }) {
  const pathname = req.nextUrl.pathname;

  // Better Auth's session list is not served: GET /api/v1/users/me/sessions replaces it (#711).
  if (pathname.endsWith('/list-sessions')) {
    return wrapAuthHandlerWithCors(
      async () => NextResponse.json({ error: 'Not found', message: 'Use GET /api/v1/users/me/sessions to list your sessions.', code: 'NOT_FOUND' }, { status: 404 }),
      req
    );
  }

  // A sign-in link is opened in a browser: whatever refuses it ends on the error page, not in JSON
  const isMagicLinkVerify = pathname.includes('/api/auth/magic-link/verify');

  const readinessResponse = await getAuthReadinessResponse(req);
  if (readinessResponse) {
    const response = await wrapAuthHandlerWithCors(() => Promise.resolve(readinessResponse), req);
    return isMagicLinkVerify ? magicLinkFailurePage(response) : response;
  }

  // Check if this is an email verification request from an email link
  // We check for a special header to determine if it's from our UI or from an email click
  const isFromUI = req.headers.get('x-verify-from-ui') === 'true';

  if (pathname === '/api/auth/verify-email' && !isFromUI) {
    // This is from an email link, redirect to the UI verification page
    const redirectUrl = verifyEmailPageUrl(req.url);
    if (redirectUrl) {
      return new Response(null, { status: 307, headers: { location: redirectUrl } });
    }
  }

  // OAuth callbacks (e.g. Google) are browser GET redirects from the provider,
  // so they cannot carry the `x-signup-intent` header that header-based signup
  // uses. For first-time social signups, the client sets a short-lived
  // `signup-intent` cookie before initiating the OAuth flow; the cookie survives
  // the round-trip and is read here so the callback runs within signup context
  // and the user.create.after hook maps it to the initial team role
  // (AUTH_CONFIG.signupIntent), exactly as header-based signup does. Trust model
  // matches the header: the value only maps to an app-configured role via
  // roleMap (never an arbitrary role), so it cannot be used to escalate.
  const isOAuthCallback = pathname.includes('/api/auth/callback/');
  // A sign-in link is the same kind of browser GET, and its first use creates the account
  const signupIntent = isOAuthCallback || isMagicLinkVerify
    ? (req.cookies.get('signup-intent')?.value || undefined)
    : undefined;

  // Better Auth matches its routes with the base path in the URL, and keys its own limiter by the address core resolved
  const authReq = withAuthClientIp(withBasePathRequest(req), req.headers);

  // Wrap with CORS headers for cross-origin requests (mobile apps, etc.)
  const response = await wrapAuthHandlerWithCors(
    signupIntent
      ? () => withSignupContext({ signupIntent }, () => handlers.GET(authReq))
      : () => handlers.GET(authReq),
    req
  );
  return isMagicLinkVerify ? magicLinkFailurePage(response) : response;
}

// Intercept signup requests to validate registration mode
export async function POST(req: NextRequest) {
  // Rate limiting against brute force and credential stuffing, only for the routes lib/auth/auth-rate-limit lists
  // (an allowlist: sign-out, session reads and updates, OAuth callbacks and a route nobody decided on are free).
  // A listed route is charged to the `auth` tier per client address (lib/api/client-ip, set by NEXTSPARK_CLIENT_IP_SOURCE)
  // and, when it asks for or tries a code or a password, also to the `authIdentifier` tier per email, so the per-address
  // budget can be wide enough for a shared network while one mailbox stays tightly limited.
  // The per-email budget is counted per email and client address (5 per 15 minutes, `authIdentifier`) under a ceiling per email from every
  // address (20, `authAccount`): one client can no longer lock an account for everyone, and a correct password or code clears both.
  const charge = authChargeFor(req.nextUrl.pathname)
  const emailBudgets: Array<[string, 'authIdentifier' | 'authAccount']> = []
  if (charge) {
    const clientIp = getClientIp(req.headers)
    const checks = [await checkDistributedRateLimit(`auth:ip:${clientIp}`, 'auth')]
    // A demo's accounts are shared by every visitor: a per-email budget would let a handful of them lock the rest out
    if (charge.by && checks[0].allowed && !isDemoMode()) {
      const email = await readRequestEmail(req)
      if (email !== undefined) {
        emailBudgets.push([authIdentifierKey(charge.by, email, clientIp), 'authIdentifier'], [authIdentifierKey(charge.by, email), 'authAccount'])
        // A client already over its own budget does not use up the email's ceiling
        for (const [key, tier] of emailBudgets) {
          const result = await checkDistributedRateLimit(key, tier)
          checks.push(result)
          if (!result.allowed) break
        }
      }
    }
    const blocked = checks.find((result) => !result.allowed)
    if (blocked) {
      const retryAfter = Math.max(1, blocked.retryAfter ?? Math.ceil((blocked.resetTime - Date.now()) / 1000))
      return wrapAuthHandlerWithCors(async () => new NextResponse(JSON.stringify({ error: 'Too many requests', message: 'Too many requests. Please try again later.', code: 'RATE_LIMIT_EXCEEDED', retryAfter }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': retryAfter.toString(),
          'X-RateLimit-Limit': blocked.limit.toString(),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': blocked.resetTime.toString(),
        },
      }), req)
    }
  }

  const readinessResponse = await getAuthReadinessResponse(req);
  if (readinessResponse) {
    return wrapAuthHandlerWithCors(() => Promise.resolve(readinessResponse), req);
  }

  const pathname = req.nextUrl.pathname;

  // Determine request type
  // Comprehensive signup endpoint detection to prevent bypasses
  const signupEndpoints = [
    '/sign-up/email',
    '/sign-up/credentials',
    '/signup',
    '/register',
  ];

  const isSignupAttempt = signupEndpoints.some(endpoint => pathname.includes(endpoint));
  // An OAuth callback POSTed by a form_post provider is not gated here: it may be
  // an existing user's sign-in. The user-creation hook (lib/auth.ts) refuses a
  // new account the registration mode does not allow, and the callback redirects
  // that refusal to /auth-error.
  const isOAuthCallback = pathname.includes('/api/auth/callback/');

  // A first-time OTP sign-in (emailOTP plugin with disableSignUp:false) auto-creates
  // the user, so it is an implicit signup that can also carry an intent. It is a
  // sign-in endpoint, so it is deliberately NOT part of `isSignupAttempt` above
  // (no registration-mode gating) — it only participates in the intent wrapping
  // below, exactly like header/OAuth signup.
  const isOtpSignin = pathname.includes('/sign-in/email-otp');

  if (isSignupAttempt) {
    const registrationMode = AUTH_CONFIG?.registration?.mode ?? 'open';
    const teamsMode = TEAMS_CONFIG.mode;

    // --- Registration mode enforcement ---

    // 1. Domain-restricted mode: block email signup, allow OAuth (validated in database hooks)
    if (registrationMode === 'domain-restricted') {
      // Block direct email/password signup in domain-restricted mode
      // Only Google OAuth is allowed (domain validation happens in database hooks)
      const errorResponse = NextResponse.json(
        {
          error: 'Email signup disabled',
          message: 'Please sign up with Google using an authorized email domain.',
          code: 'EMAIL_SIGNUP_DISABLED',
        },
        { status: 403 }
      );
      return await addCorsHeaders(errorResponse, req);
    }

    // Note: OAuth domain validation happens in auth.ts databaseHooks (user.create.before)
    // The hook throws an error if the email domain is not in allowedDomains

    // 2. Invitation-only mode OR single-tenant teams mode: existing behavior
    if (registrationMode === 'invitation-only' || isPublicSignupRestricted(teamsMode)) {
      if (await TeamService.isBootstrapDone()) {
        const errorResponse = NextResponse.json(
          {
            error: 'Registration is closed',
            message: 'This application requires an invitation to register. Please contact an administrator.',
            code: 'SIGNUP_RESTRICTED',
          },
          { status: 403 }
        );
        return await addCorsHeaders(errorResponse, req);
      }
    }
  }

  // Read the optional signup intent and run the signup within request-scoped
  // context so the user.create.after hook can map it to an initial team role
  // (AUTH_CONFIG.signupIntent). Header-based signup carries it in the
  // `x-signup-intent` header; a first-time OTP sign-in carries it the same way
  // (header preferred, `signup-intent` cookie fallback); OAuth callbacks (incl.
  // form_post-mode providers that POST the callback) can't send a header, so
  // they fall back to the cookie set by the client before the OAuth flow (see
  // the GET handler). The value only ever maps to an app-configured role via
  // roleMap (never an arbitrary role) and the user.create.after hook runs only
  // when a user is actually created, so wrapping an existing-user sign-in is a
  // no-op — there is no escalation surface.
  const signupIntent = (isSignupAttempt || isOtpSignin)
    ? (req.headers.get('x-signup-intent') || req.cookies.get('signup-intent')?.value || undefined)
    : isOAuthCallback
      ? (req.cookies.get('signup-intent')?.value || undefined)
      : undefined;

  // Clone the request BEFORE the handler consumes its body. The
  // security-notifications dispatcher (below) needs the original request's
  // headers (UA/IP) and, for change-email, its body (newEmail) — but
  // handlers.POST(req) reads req's body exactly once.
  const securityReq = req.clone() as NextRequest;

  // Better Auth matches its routes with the base path in the URL, and keys its own limiter by the address core resolved
  const authReq = withAuthClientIp(withBasePathRequest(req), req.headers);

  // Wrap with CORS headers for cross-origin requests (mobile apps, etc.)
  // A sign-in code that could not be emailed answers EMAIL_SEND_FAILED instead of Better Auth's 200
  const response = await wrapAuthHandlerWithCors(
    () => withCodeSendOutcome(
      signupIntent
        ? () => withSignupContext({ signupIntent }, () => handlers.POST(authReq))
        : () => handlers.POST(authReq)
    ),
    req
  );

  // A correct password or code is not a failure: it clears what that email used of its budgets
  if (response.ok && refundsOnSuccess(charge?.by)) {
    await Promise.all(emailBudgets.map(([key, tier]) => resetDistributedRateLimit(key, tier)))
  }

  // Built-in security email notifications (issue #75): after a successful
  // sign-in / change-password / change-email, queue the matching security
  // email. Guarded by AUTH_CONFIG.securityNotifications.enabled and wrapped in
  // try/catch — a notification failure must NEVER change the auth response
  // status (the dispatcher is itself best-effort, this is defense in depth).
  if (AUTH_CONFIG.securityNotifications?.enabled) {
    try {
      await dispatchSecurityNotificationsForRequest(securityReq, response);
    } catch (error) {
      console.error("[auth] security-notifications dispatch error:", error);
    }
  }

  return response;
}