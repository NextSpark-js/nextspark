import { betterAuth, APIError } from "better-auth";
import type { Pool } from "pg";
import { createPool } from './db-pool';
import { nextCookies } from "better-auth/next-js";
import { emailOTP, magicLink } from "better-auth/plugins";
import { parseSSLConfig, stripSSLParams, queryOne } from './db';
import { EmailFactory } from './email';
import {
  sendMagicLinkEmail,
  sendOtpVerificationEmail,
} from './email/send';
import { sendResetPasswordCallback, sendVerificationEmailCallback } from './auth-email-callbacks';
import { I18N_CONFIG, USER_ROLES_CONFIG, TEAMS_CONFIG, AUTH_CONFIG, APP_CONFIG_MERGED, APP_NAME, type UserRole } from './config';
import { getUserFlags } from './services/user-flags.service';
// Direct imports avoid a circular dependency through the services barrel.
import { TeamService } from './services/team.service';
import { TeamMemberService } from './services/team-member.service';
import { shouldSkipTeamCreation, getSignupContext } from './auth-context';
import {
  isPublicSignupRestricted,
} from './teams/helpers';
import { isDomainAllowed } from './auth/registration-helpers';
import { registrationGuardPlugin } from './auth/registration-guard-plugin';
import { profileInputPlugin } from './auth/profile-input-plugin';
import { otpInputPlugin } from './auth/otp-input-plugin';
import { encryptedOtpStorage, type OtpSecretKey } from './auth/otp-storage';
import { accountThemePlugin, readAccountThemeFrom } from './auth/account-theme-plugin';
import { registrationError } from './auth/registration-errors';
import { resolveSessionConfig } from './auth/session-config';
import { resolveMagicLinkExpiresIn, resolveOtpConfig } from './auth/otp-config';
import { E2E_FIXED_OTP_ENV, E2E_FIXED_OTP_PRODUCTION_BUILD_WARNING, e2eFixedOtpPluginOptions } from './auth/e2e-fixed-otp';
import { isPasswordLoginEnabled, resolveAuthMethods } from './auth/auth-methods';
import { isDemoMode } from './demo/mode';
import { sessionSecretProblem } from './auth/readiness';
import { isRuntimeEmailAvailable } from './auth/runtime-readiness';
import { trackCodeSend } from './auth/code-send';
import { nameParts, resolveSocialProviders, socialSignUpProvider } from './auth/social-providers';
import { getTrustedOrigins } from './utils/cors';
import { withBasePath } from './base-path';
import { resolveBaseUrl } from './utils/base-url';
import { AUTH_CLIENT_IP_HEADER } from './api/client-ip';
import { isRateLimitingDisabled } from './api/rate-limit-disabled';
import { runAfterResponse } from './auth/background-tasks';
import { isClosedAccount } from './auth/closed-account';
import { mcpOAuthPlugins } from './mcp/oauth/plugins';
import { debugLog } from './utils/debug-log';

/**
 * Does this email have a pending, unexpired team invitation waiting?
 *
 * Used by the signup `after` hook to skip auto-creating a personal team —
 * closes the gap where skipTeamCreation (auth-context.ts) is only set by
 * the dedicated signup-with-invite route: a person who signs up on their
 * own, unaware they already have a pending invitation, would otherwise
 * still get an orphan personal team created first.
 *
 * No userId passed to queryOne → runs on the service (RLS-bypass) pool,
 * same reasoning as the TEAM_NOT_FOUND check in dual-auth.ts: this has to
 * see invitations regardless of whether anyone is "logged in" yet during
 * signup, not a user-scoped read.
 */
export async function hasPendingInvitationForEmail(email: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `SELECT id FROM "team_invitations"
      WHERE lower(email) = lower($1) AND status = 'pending' AND "expiresAt" > now()
      LIMIT 1`,
    [email],
  )
  return !!row
}

/**
 * Should this signup skip automatic team creation?
 *
 * True if either the request came through the dedicated invite-flow context
 * (shouldSkipTeamCreation(), set by signup-with-invite), OR this email
 * already has a pending, unexpired invitation waiting from any other signup
 * path (hasPendingInvitationForEmail — see its own doc comment for why this
 * second check exists). Short-circuits on the first true so a signup that's
 * already known to be invite-flow never pays for the extra query.
 */
export async function shouldSkipTeamCreationForUser(email: string): Promise<boolean> {
  return shouldSkipTeamCreation() || (await hasPendingInvitationForEmail(email))
}

export interface UserWithEmail {
  email: string;
  id?: string;
  firstName?: string;
}

const isProd = process.env.NODE_ENV === 'production';
const baseUrl = resolveBaseUrl();

// Providers are created only inside callbacks that actually send email. This
// keeps an OAuth-only project independent from unused/bad email configuration.
const getEmailService = () => EmailFactory.create();


// Better Auth reads users/account/session/verification WITHOUT a user GUC during
// login/verification (the user is not authenticated yet). Under real RLS those
// tables are locked down (migration 002), so Better Auth must run on the SERVICE
// connection (bypass). Falls back to DATABASE_URL when DATABASE_SERVICE_URL is
// unset (pre-cutover: same owner connection, unchanged behavior).
// Strip sslmode from URL to prevent pg-connection-string from overriding our explicit ssl config
const databaseUrl = process.env.DATABASE_SERVICE_URL || process.env.DATABASE_URL!;
const cleanUrl = stripSSLParams(databaseUrl);
// Supabase transaction pooler (port 6543) requires the pgbouncer parameter for
// Better Auth compatibility. Append it ONLY for pooler URLs — a direct
// connection (typical for the service/owner role) must NOT carry pgbouncer=true,
// which would alter prepared-statement behavior.
const isPoolerUrl = /:6543(\/|$|\?)/.test(databaseUrl) || /pooler/i.test(databaseUrl);
const connectionString = isPoolerUrl
  ? (cleanUrl.includes('?') ? `${cleanUrl}&pgbouncer=true` : `${cleanUrl}?pgbouncer=true`)
  : cleanUrl;

// One pool per process and database URL. The bundler loads several copies of this module (the project's proxy.ts
// has its own, since it reads the session in process); a pool per copy would multiply the connections.
const AUTH_POOLS = Symbol.for('nextspark.auth.pools');
const authPools = ((globalThis as Record<symbol, unknown>)[AUTH_POOLS] ??= new Map<string, Pool>()) as Map<string, Pool>;
const pool = authPools.get(databaseUrl) ?? createPool('auth', {
  connectionString,
  ssl: parseSSLConfig(databaseUrl),
});
authPools.set(databaseUrl, pool);

// Session duration/renewal comes from the merged app config (core defaults +
// theme `auth.session` overrides), validated and clamped by resolveSessionConfig.
// Themes no longer need to patch the core to get long-lived (PWA) sessions.
const sessionConfig = resolveSessionConfig(AUTH_CONFIG);

// Code lifetime/length for the emailOTP plugin. The login form reads the same
// resolved values through PUBLIC_AUTH_CONFIG.otp, so the countdown it shows is
// derived from what the server enforces instead of restating it.
const otpConfig = resolveOtpConfig(AUTH_CONFIG);
const magicLinkExpiresIn = resolveMagicLinkExpiresIn(AUTH_CONFIG);
// NEXTSPARK_E2E_FIXED_OTP (lib/auth/e2e-fixed-otp): a fixed code for E2E runs and deployed previews. Throws here on a
// production deployment (VERCEL_ENV=production), so the server fails instead of serving a known code there.
const e2eFixedOtpOptions = e2eFixedOtpPluginOptions(process.env, otpConfig.otpLength);
// In a production build every send says so, louder
const e2eFixedOtpWarning = process.env.NODE_ENV === 'production' ? ` ${E2E_FIXED_OTP_PRODUCTION_BUILD_WARNING}` : '';

// The social provider map (lib/auth/social-providers): the built-in providers
// auth.methods or auth.providers lists whose credentials are ready (Google is
// listed by default), and the other Better Auth providers auth.providers lists
// with <ID>_CLIENT_ID / <ID>_CLIENT_SECRET set.
const socialProviders = resolveSocialProviders({
  authConfig: AUTH_CONFIG,
  defaults: { language: I18N_CONFIG.defaultLocale, role: USER_ROLES_CONFIG.defaultRole },
});
// Apple answers the callback with a cross-site form POST from this origin
const SOCIAL_TRUSTED_ORIGINS = socialProviders.apple ? ['https://appleid.apple.com'] : [];

/**
 * Resolves the current signup request's intent to a configured NON-owner team
 * role, or null. Returns null when signup-intent mapping is disabled, the request
 * carries no intent, the intent is unmapped, or it maps to the creator's default
 * 'owner' role. Single source of truth for both the team-less-signup decision and
 * the post-create role assignment below.
 */
function resolveNonOwnerSignupRole(): string | null {
  const cfg = AUTH_CONFIG.signupIntent;
  if (!cfg?.enabled) return null;
  // The intent for the current request, set by the signup route into context.
  const intent = getSignupContext()?.signupIntent;
  if (!intent) return null;
  const mappedRole = cfg.roleMap?.[intent];
  if (!mappedRole) return null;
  // Only a configured team role that differs from the creator's default 'owner'.
  const validTeamRoles = APP_CONFIG_MERGED.teams?.roles?.availableTeamRoles ?? [];
  if (!validTeamRoles.includes(mappedRole) || mappedRole === 'owner') return null;
  return mappedRole;
}

/**
 * The user Better Auth answers a sign-up with when the email already has an account (nothing is created). It is the
 * user a real sign-up of the same body would return: the name parts the user.create.before hook fills in, and `name`
 * built from them the way the database does (sync_user_name, migration 001), so the answer does not tell the two apart.
 */
export function syntheticSignUpUser({ coreFields, additionalFields, id }: {
  coreFields: Record<string, unknown>
  additionalFields: Record<string, unknown>
  id: string
}): Record<string, unknown> {
  const user: Record<string, unknown> = { ...coreFields, ...additionalFields, id }
  const name = typeof user.name === 'string' ? user.name.trim() : ''
  if (name && !user.firstName && !user.lastName) Object.assign(user, nameParts(undefined, undefined, name))
  const first = typeof user.firstName === 'string' ? user.firstName : null
  const last = typeof user.lastName === 'string' ? user.lastName : null
  user.name = first !== null && last !== null ? `${first} ${last}` : first ?? last ?? ''
  return user
}

/**
 * Records the resolved signup intent on the user's metadata so the application can
 * recognise a deliberately team-less account (vs a half-finished owner). Uses the
 * privileged pool — this hook runs with no user GUC. Not best-effort: without the
 * meta the account would look like a half-finished owner and be given a team, so a
 * failure here fails the sign-up like any other team failure (the caller's catch).
 */
async function recordSignupIntentMeta(userId: string, intent: string): Promise<void> {
  // metaValue is jsonb — encode the plain intent string as a JSON string
  // (to_jsonb('client') -> "client"), matching how the rest of users_metas is stored.
  await pool.query(
    `INSERT INTO "users_metas" ("userId", "metaKey", "metaValue", "dataType", "updatedAt")
     VALUES ($1, 'signup_intent', to_jsonb($2::text), 'string', CURRENT_TIMESTAMP)
     ON CONFLICT ("userId", "metaKey")
     DO UPDATE SET "metaValue" = EXCLUDED."metaValue", "updatedAt" = CURRENT_TIMESTAMP`,
    [userId, intent]
  );
}

/**
 * Applies AUTH_CONFIG.signupIntent: maps the current request's signup intent to
 * an initial team role for the user's newly created team. Runs after the team is
 * created. No-ops unless the intent maps to a configured non-owner team role.
 */
async function applySignupIntentRole(
  user: { id: string; [key: string]: unknown },
  teamId: string
): Promise<void> {
  const mappedRole = resolveNonOwnerSignupRole();
  if (!mappedRole) return;
  const intent = getSignupContext()?.signupIntent;
  try {
    // Set the membership role directly (service connection; this hook has no user
    // GUC). TeamMemberService.updateRole would reject changing the creator's owner role.
    await pool.query(
      `UPDATE "team_members" SET role = $1, "updatedAt" = NOW() WHERE "teamId" = $2 AND "userId" = $3`,
      [mappedRole, teamId, user.id]
    );
    debugLog(`[Teams] Applied signup intent '${intent}' -> role '${mappedRole}' for user ${user.id} on team ${teamId}`);
  } catch (error) {
    console.error(`[Teams] Failed to apply signup intent role for user ${user.id}:`, error);
  }
}

// Sessions are signed with the secret the auth library resolves (BETTER_AUTH_SECRETS, BETTER_AUTH_SECRET or
// AUTH_SECRET), so a production server never builds a working instance around a template value or a short one:
// every auth request then fails with a 500. One that is not set is left to the library and to register().
const sessionSecret = process.env.NODE_ENV === 'production' ? sessionSecretProblem(process.env, { requirePresent: false }) : null;
if (sessionSecret) {
  throw new Error(`${sessionSecret.code}: ${sessionSecret.message}`);
}

export const auth = betterAuth({
  database: pool,
  secret: process.env.BETTER_AUTH_SECRET!,
  user: {
    modelName: "users", // Use plural table name instead of default "user"
    additionalFields: {
      firstName: {
        type: "string",
        required: false,
        input: true, // Allow user to provide this during signup
      },
      lastName: {
        type: "string",
        required: false,
        input: true, // Allow user to provide this during signup
      },
      language: {
        type: "string",
        required: false,
        input: true, // Allow user to provide this during signup
        defaultValue: I18N_CONFIG.defaultLocale, // Set default language
      },
      role: {
        type: "string",
        required: false,
        input: false, // Don't allow users to set their own role
        defaultValue: USER_ROLES_CONFIG.defaultRole, // Default role from config
      },
    },
    // Enable Better Auth's change-email endpoint so `POST /api/auth/change-email`
    // is accepted. Without this the endpoint returns 400
    // `{"message":"Change email is disabled"}` and any theme-level
    // post-success handlers (e.g. notifying the old address that the email
    // was changed) cannot fire end-to-end.
    //
    // We intentionally omit `sendChangeEmailVerification` — the change is
    // processed immediately on POST, and themes can extend their own
    // post-success hooks for double-opt-in or notification flows.
    changeEmail: {
      enabled: true,
    },
  },
  emailAndPassword: {
    // On when AUTH_CONFIG.methods lists 'email-password', and outside production
    // (seeded test users, the dev keyring). A production passwordless app opts
    // in with `auth.emailAndPassword.enabled: true` (API logins, test users).
    enabled: isPasswordLoginEnabled(AUTH_CONFIG),
    requireEmailVerification: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
    // A reset (link or email code) signs out every session of the account
    revokeSessionsOnPasswordReset: true,
    // A sign-up for an email that has an account answers like a new one, name included
    customSyntheticUser: syntheticSignUpUser,
    sendResetPassword: (params) => sendResetPasswordCallback(params, getEmailService()),
  },
  emailVerification: {
    // Controlled by AUTH_CONFIG.sendVerificationEmailOnSignup (default: true).
    // Themes opt out by setting `auth.sendVerificationEmailOnSignup: false`
    // in their app.config.ts when they verify email ownership through other
    // means (OTP, invitation token, claim-account flow, etc.).
    sendOnSignUp: AUTH_CONFIG.sendVerificationEmailOnSignup ?? true,
    // async: a synchronous EmailFactory.create() failure becomes a rejected
    // promise, which Better Auth's signup background send catches and logs,
    // instead of a throw that fails signup-with-invite.
    sendVerificationEmail: async (params) => {
      // The account was created verified (user.create.before). Asked of the context, not of params.user: a change of
      // email sends this email for an account that is already verified.
      if (getSignupContext()?.emailVerified) return;
      await sendVerificationEmailCallback(params, getEmailService());
    },
    // Better Auth defaults this to 1 hour; state the valid option explicitly so
    // the effective verification-link lifetime remains unchanged.
    expiresIn: 60 * 60, // 1 hour
  },
  socialProviders,
  baseURL: baseUrl,
  // Better Auth serves its routes, and builds its OAuth redirect_uri and email
  // links, under baseURL + basePath. Under a Next.js basePath that is
  // `/base/api/auth`, so the auth route handler passes requests on with the
  // base path in their URL (withBasePathRequest). A BETTER_AUTH_URL that
  // already has a path is used as-is and this option is ignored.
  basePath: withBasePath('/api/auth'),
  // Use unified CORS configuration from app.config.ts + theme extensions + env vars.
  // A function (rather than a static array) so dev-like environments can also
  // trust the request's OWN origin when it's a private LAN address — #163's
  // client fix made the browser call back to whatever origin the page was
  // loaded from (LAN IP, phone, etc.), but the static origin list could never
  // enumerate that address in advance, so the server still rejected it with
  // "Invalid origin" (#170). Scoped to private/LAN addresses and non-production
  // only: never trusts an arbitrary public origin, and never applies in prod.
  // Public-internet cases (Vercel previews, tenant subdomains) are covered by
  // adding a wildcard entry (e.g. "https://*.vercel.app") to
  // api.cors.additionalOrigins — better-auth's own trustedOrigins matching
  // already supports the same wildcard syntax as isOriginAllowed() above.
  trustedOrigins: async (request?: Request) => [
    ...getTrustedOrigins(APP_CONFIG_MERGED, request?.headers.get('origin')),
    ...SOCIAL_TRUSTED_ORIGINS,
  ],
  // Redirect auth errors to our custom error page instead of Better Auth's default.
  // Better Auth redirects to this path as-is, outside the Next.js router.
  onAPIError: {
    errorURL: withBasePath('/auth-error'),
  },
  plugins: [
    registrationGuardPlugin(), // Intercept OAuth signup attempts
    profileInputPlugin(), // The name and avatar a request writes get the profile limits
    otpInputPlugin(otpConfig.otpLength), // An email code that is not otpLength digits is refused before any comparison
    // Passwordless preset: one-time code by email (AUTH_CONFIG.methods
    // 'email-otp', on by default). Registered only when runtime readiness
    // confirms a usable provider; the route gate independently re-checks each
    // request before Better Auth can invoke it.
    ...(isRuntimeEmailAvailable()
      ? [emailOTP({
          sendVerificationOTP({ email, otp, type }) {
            if (e2eFixedOtpOptions.generateOTP) {
              // The suite knows the code: no email goes out, real or console
              console.warn(`[auth] ${E2E_FIXED_OTP_ENV} is set: the ${type} code is the fixed one and no email was sent.${e2eFixedOtpWarning}`);
              return Promise.resolve();
            }
            const send = (async () => {
              try {
                const template = await sendOtpVerificationEmail({
                  email,
                  otp,
                  type,
                  appName: process.env.NEXT_PUBLIC_APP_NAME || APP_NAME,
                  expiresIn: otpConfig.expiresIn,
                }, I18N_CONFIG.defaultLocale);
                const response = await getEmailService().send({ to: email, ...template });
                if (!response.success) throw new Error(response.error || 'the email provider did not send it');
              } catch (error) {
                // The provider's error stays in the server log
                console.error(`[auth] The ${type} code email could not be sent:`, error);
                throw new Error(`The ${type} code email could not be sent`);
              }
            })();
            // A failed sign-in code send becomes the route's EMAIL_SEND_FAILED (lib/auth/code-send)
            return type === 'sign-in' ? trackCodeSend(send) : send;
          },
          otpLength: otpConfig.otpLength,
          expiresIn: otpConfig.expiresIn,
          // Codes are stored encrypted with the server secret, never in the clear (lib/auth/otp-storage)
          storeOTP: encryptedOtpStorage(otpSecretKey),
          ...e2eFixedOtpOptions,
          sendVerificationOnSignUp: false,
          disableSignUp: false, // auto-create user on first OTP sign-in
        })]
      : []),
    // Single-use sign-in link by email (AUTH_CONFIG.methods 'magic-link', opt-in).
    // The gates are the code's: the link's first use creates the account through
    // the same user.create.before hook, with the address it just proved.
    ...(resolveAuthMethods(AUTH_CONFIG).includes('magic-link') && isRuntimeEmailAvailable()
      ? [magicLink({
          sendMagicLink({ email, url }) {
            const send = (async () => {
              try {
                const template = await sendMagicLinkEmail({
                  email,
                  url,
                  appName: process.env.NEXT_PUBLIC_APP_NAME || APP_NAME,
                  expiresIn: magicLinkExpiresIn,
                }, I18N_CONFIG.defaultLocale);
                const response = await getEmailService().send({ to: email, ...template });
                if (!response.success) throw new Error(response.error || 'the email provider did not send it');
              } catch (error) {
                // The provider's error stays in the server log
                console.error('[auth] The sign-in link email could not be sent:', error);
                throw new Error('The sign-in link email could not be sent');
              }
            })();
            // Not awaited here: a failed or stuck send becomes the route's bounded EMAIL_SEND_FAILED (lib/auth/code-send)
            trackCodeSend(send).catch(() => {});
          },
          expiresIn: magicLinkExpiresIn,
          storeToken: 'hashed', // a read of the verification table gives no usable link
          disableSignUp: false, // auto-create user on the first use of a link
        })]
      : []),
    // MCP browser sign-in (#541): the OAuth authorization server, only when MCP_OAUTH_ENABLED is on
    ...mcpOAuthPlugins(),
    // The account's saved theme in a readable cookie, for the areas with a session (#495). One indexed read per issued session.
    accountThemePlugin(readAccountThemeFrom(pool)),
    nextCookies(), // MUST be the last plugin for Next.js cookie handling
  ],
  // The proxy reads the session on every request; that lookup only reads the
  // caller's own signed cookie, so it is kept out of the shared auth rate limit.
  // The default limits (sign-in, sign-up, OTP, ...) stay, unless
  // DISABLE_RATE_LIMITING=true turns the whole limiter off (QA/preview and tests only).
  rateLimit: {
    ...(isRateLimitingDisabled() ? { enabled: false } : {}),
    customRules: { '/get-session': false },
  },
  session: {
    // Configurable per theme via `auth.session` in app.config.ts (defaults:
    // 7 days / renewed daily / 5-minute cookie cache).
    expiresIn: sessionConfig.expiresIn,
    updateAge: sessionConfig.updateAge,
    cookieCache: {
      enabled: sessionConfig.cookieCache.enabled,
      maxAge: sessionConfig.cookieCache.maxAge,
    },
  },
  // Database hooks for user lifecycle events (Better Auth API)
  databaseHooks: {
    user: {
      create: {
        // Validate registration mode before creating user
        // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
        before: async (user: { email: string; [key: string]: unknown }, ctx?: { path?: string } | null) => {
          // A demo has only its sample accounts: every way of creating a user ends here, invitations included
          if (isDemoMode()) throw registrationError('SIGNUP_RESTRICTED', ctx);

          const registrationMode = AUTH_CONFIG?.registration?.mode ?? 'open';

          // In 'invitation-only' mode, a new user needs the invitation flow
          // (shouldSkipTeamCreation(), set by signup-with-invite once it has
          // validated the token) or a verified address with a pending
          // invitation (an email code, or a provider that verified it),
          // unless they are the first user (bootstrap). Password sign-up is
          // also refused earlier, in the registration guard plugin.
          if (registrationMode === 'invitation-only' && !shouldSkipTeamCreation()) {
            const invited = user.emailVerified === true && await hasPendingInvitationForEmail(user.email);
            if (await TeamService.isBootstrapDone() && !invited) {
              throw registrationError('SIGNUP_RESTRICTED', ctx);
            }
          }

          // In 'domain-restricted' and 'domain-open' modes, validate email domain
          // Empty allowedDomains list = allow all domains (permissive fallback)
          if (registrationMode === 'domain-restricted' || registrationMode === 'domain-open') {
            const allowedDomains = AUTH_CONFIG?.registration?.allowedDomains ?? [];
            if (allowedDomains.length > 0 && !isDomainAllowed(user.email, allowedDomains)) {
              debugLog(`[Auth] Blocked registration for a user at ${user.email.split('@').pop()}: domain not in allowedDomains`);
              throw registrationError('DOMAIN_NOT_ALLOWED', ctx);
            }
          }

          // A provider that has not verified the address proves nothing about
          // who owns it: an account created from it could be waiting for the
          // owner when they later sign in with an email code. Google keeps its
          // behaviour from before the provider map (it verifies the addresses
          // it signs in).
          const provider = socialSignUpProvider(ctx as Parameters<typeof socialSignUpProvider>[0]);
          if (provider && provider !== 'google' && user.emailVerified !== true) {
            debugLog(`[Auth] Refused a ${provider} sign-up: the provider has not verified the email address`);
            throw registrationError('SOCIAL_EMAIL_UNVERIFIED', ctx);
          }

          // The database builds `name` from firstName and lastName (sync_user_name), so a
          // name Better Auth read from a field no mapping knows (Discord's global_name)
          // has to reach them or it is lost. Only { data } changes what is inserted.
          const name = typeof user.name === 'string' ? user.name.trim() : '';
          const data = {
            ...(name && !user.firstName && !user.lastName ? nameParts(undefined, undefined, name) : {}),
            // Verified in the insert itself: a sign-up that fails afterwards leaves an account that can sign in
            ...(getSignupContext()?.emailVerified ? { emailVerified: true } : {}),
          };
          return Object.keys(data).length > 0 ? { data: { ...user, ...data } } : user;
        },
        // Create team when a new user signs up (email/password or OAuth)
        // Team type depends on configured teams mode
        after: async (user: { id: string; name?: string; [key: string]: unknown }) => {
          try {
            // Check if we should skip team creation (e.g., user created via
            // invite, or this email already has a pending invitation from
            // any other signup path)
            if (await shouldSkipTeamCreationForUser(user.email as string)) {
              debugLog(`[Teams] Skipping team creation for user ${user.id} (invite flow or pending invitation)`);
              return;
            }

            const teamsMode = TEAMS_CONFIG.mode;

            // Handle team creation based on mode
            switch (teamsMode) {
              case 'single-user':
              case 'multi-tenant': {
                // A signup whose intent maps to a non-owner role can be configured
                // (signupIntent.skipTeamForNonOwnerIntents) to create NO team at
                // all: the account is intentionally team-less and operates as a
                // plain authenticated user. The intent is recorded in users_metas
                // so the app can tell a deliberate team-less account from a
                // half-finished owner. Opt-in; with the flag off (default) every
                // signup gets a team and the non-owner role is applied to it.
                const nonOwnerRole = resolveNonOwnerSignupRole();
                if (nonOwnerRole && AUTH_CONFIG.signupIntent?.skipTeamForNonOwnerIntents) {
                  const intent = getSignupContext()?.signupIntent ?? nonOwnerRole;
                  await recordSignupIntentMeta(user.id, intent);
                  debugLog(`[Teams] Skipping auto-team for user ${user.id} (non-owner signup intent '${intent}')`);
                  break;
                }
                // Create team for the user
                const createdTeam = await TeamService.create(user.id);
                debugLog(`[Teams] Team created for user ${user.id} (mode: ${teamsMode})`);
                // Apply the signup-intent → initial team role mapping (if configured).
                await applySignupIntentRole(user, createdTeam.id);
                break;
              }

              case 'single-tenant':
                // First user creates the global team; subsequent users auto-join it.
                // Access control is handled by registration.mode (domain-open, invitation-only, etc.)
                // so any user who passes registration validation should be part of the org.
                const existingTeam = await TeamService.getGlobal();
                if (!existingTeam) {
                  // First user - create the global team
                  // sync_user_name leaves a trailing space on a name without a last name
                  const ownerName = user.name?.trim();
                  const teamName = ownerName ? `${ownerName}'s Company` : 'Company';
                  await TeamService.create(user.id, teamName);
                  debugLog(`[Teams] Global team created for first user ${user.id}`);
                } else {
                  // Subsequent users - auto-join the global team with the configured default role
                  await TeamMemberService.addToGlobal(user.id);
                  debugLog(`[Teams] User ${user.id} auto-joined global team (single-tenant mode)`);
                }
                break;

              default:
                console.warn(`[Teams] Unknown teams mode: ${teamsMode}`);
            }
          } catch (error) {
            // The sign-up fails with it (#324): a user without a team cannot create one (single-user and
            // single-tenant never allow it), so the row is removed and the person signs up again. This hook runs
            // after the user is committed, hence the compensating delete; it leaves any user that already owns or
            // belongs to a team. If the delete fails too, the first authenticated request repairs the user
            // (lib/auth/personal-team-repair).
            console.error(`[Teams] Failed to create team for user ${user.id}:`, error);
            try {
              await pool.query(
                `DELETE FROM "users" WHERE id = $1
                   AND NOT EXISTS (SELECT 1 FROM "team_members" WHERE "userId" = $1)
                   AND NOT EXISTS (SELECT 1 FROM "teams" WHERE "ownerId" = $1)`,
                [user.id]
              );
            } catch (cleanupError) {
              console.error(`[Teams] Failed to remove user ${user.id} after the team failure:`, cleanupError);
            }
            throw new APIError('INTERNAL_SERVER_ERROR', {
              code: 'TEAM_CREATION_FAILED',
              message: 'Your account could not be set up. Please try again.',
            });
          }
        }
      }
    },
    session: {
      create: {
        // Enforce domain restrictions on EVERY login (not just signup)
        // @ts-expect-error — pre-existing type error, tracked in https://github.com/NextSpark-js/nextspark/issues/131
        before: async (session: { userId: string; [key: string]: unknown }) => {
          // A suspended or deleted account gets no new session (lib/auth/closed-account.ts)
          const owner = await pool.query('SELECT id, email, role FROM users WHERE id = $1 LIMIT 1', [session.userId]);
          if (owner.rows[0]?.role === 'suspended') {
            throw new APIError('FORBIDDEN', { message: 'This account is suspended', code: 'ACCOUNT_SUSPENDED' });
          }
          if (owner.rows[0] && isClosedAccount(owner.rows[0])) {
            throw new APIError('UNAUTHORIZED', { message: 'This account no longer exists', code: 'ACCOUNT_DELETED' });
          }

          const registrationMode = AUTH_CONFIG?.registration?.mode ?? 'open';

          // A demo signs in only its sample accounts, whatever domain they have
          if ((registrationMode === 'domain-restricted' || registrationMode === 'domain-open') && !isDemoMode()) {
            const allowedDomains = AUTH_CONFIG?.registration?.allowedDomains ?? [];
            if (allowedDomains.length > 0) {
              // Look up user email from DB
              const result = await pool.query(
                'SELECT email FROM users WHERE id = $1 LIMIT 1',
                [session.userId]
              );
              const email = result.rows[0]?.email;
              if (email && !isDomainAllowed(email, allowedDomains)) {
                debugLog(`[Auth] Blocked sign-in for a user at ${email.split('@').pop()}: domain not in allowedDomains`);
                throw registrationError('DOMAIN_NOT_ALLOWED');
              }
            }
          }

          return session;
        },
      },
    },
  },
  callbacks: {
    session: {
      // Add user flags to session data
      async onSignIn({ user, session }: { user: { id: string; [key: string]: unknown }; session: { [key: string]: unknown } }) {
        try {
          const flags = await getUserFlags(user.id);

          return {
            user: {
              ...user,
              flags
            },
            session
          };
        } catch (error) {
          console.error('Error loading user flags in session:', error);
          // Return session without flags if there's an error
          return {
            user: {
              ...user,
              flags: []
            },
            session
          };
        }
      },
      // Ensure flags are available in session retrieval
      async onSessionUpdate({ user, session }: { user: { id: string; [key: string]: unknown }; session: { [key: string]: unknown } }) {
        try {
          const flags = await getUserFlags(user.id);

          return {
            user: {
              ...user,
              flags
            },
            session
          };
        } catch (error) {
          console.error('Error loading user flags in session update:', error);
          return {
            user: {
              ...user,
              flags: user.flags || []
            },
            session
          };
        }
      }
    }
  },
  // Removed additionalFields - will use standard name and image fields
  advanced: {
    // Emails and other deferred work run after the database transaction, not inside it (lib/auth/background-tasks)
    backgroundTasks: { handler: runAfterResponse },
    // Better Auth's own rate limiter (and the address it records on a session) reads the client address core resolved
    // from NEXTSPARK_CLIENT_IP_SOURCE: the auth route and the invitation sign-up set this header on every request
    // they hand to Better Auth (withAuthClientIp in lib/api/client-ip), replacing the one a client sends.
    ipAddress: { ipAddressHeaders: [AUTH_CLIENT_IP_HEADER] },
    // Cross-subdomain session cookies (opt-in via env).
    //
    // When an app serves tenants on subdomains (e.g. `<tenant>.example.com`)
    // but runs OAuth on the apex, Google/social `redirect_uri` can only point
    // at the apex (providers don't allow wildcard redirect URIs), so the
    // session is established on the apex callback. For that session to be
    // readable back on the tenant subdomain, the cookie must be scoped to the
    // shared base domain rather than a single host.
    //
    // Off by default (cookies stay host-scoped). Set COOKIE_BASE_DOMAIN to the
    // shared base domain WITH a leading dot (e.g. ".example.com") to enable it.
    // The domain is passed explicitly because Better Auth's default derivation
    // uses the full hostname (e.g. `www.example.com`), which does not span
    // sibling subdomains.
    crossSubDomainCookies: process.env.COOKIE_BASE_DOMAIN
      ? { enabled: true, domain: process.env.COOKIE_BASE_DOMAIN }
      : { enabled: false },
    useSecureCookies: isProd,
    defaultCookieAttributes: {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax" as const,
      path: "/",
    },
  },
});

export type Session = typeof auth.$Infer.Session;
export type SessionUser = typeof auth.$Infer.Session.user & {
  name?: string;
  firstName?: string;
  lastName?: string;
  country?: string;
  timezone?: string;
  language?: string;
  role?: UserRole;
  flags?: import('./entities/types').UserFlag[];
};

/**
 * Typed session with extended user properties
 * Use this type when working with sessions that include additionalFields
 */
export interface TypedSession {
  session: Session['session'];
  user: SessionUser;
}

/**
 * Get session with properly typed user object
 *
 * Better-auth's getSession doesn't infer additionalFields types correctly.
 * This helper wraps the call and provides the correct TypeScript types.
 *
 * @param headers - Request headers containing session cookie
 * @returns Typed session or null if not authenticated
 *
 * @example
 * ```ts
 * const session = await getTypedSession(request.headers);
 * if (session?.user.role === 'admin') {
 *   // TypeScript knows about role
 * }
 * ```
 */
export async function getTypedSession(
  headers: Headers
): Promise<TypedSession | null> {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;

  // Cast to typed session - the data is there at runtime,
  // better-auth just doesn't infer the types correctly
  return session as unknown as TypedSession;
}

/** The secret Better Auth encrypts with, for the email codes. Its return type is written out: inferred, it would make `auth` reference itself. */
async function otpSecretKey(): Promise<OtpSecretKey> {
  return (await auth.$context).secretConfig as OtpSecretKey;
}
