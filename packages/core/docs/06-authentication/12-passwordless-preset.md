# Passwordless Preset (Email OTP + Google)

By default every NextSpark app signs users in **without a password**: a 6-digit
one-time code sent by email, or Google OAuth. That is the portfolio policy —
"the smoothest possible flow for forgetful users" — and it is the value of
`auth.methods` when a theme does not override it.

```text
Login page
├── Continue with Google            (methods includes 'google')
└── Sign in with Email
    ├── enter email → "Email me a sign-in code"
    └── enter 6-digit code → session (first sign-in creates the account)
```

No password field, no `/signup` page (it redirects to `/login`, except for an
invitation link with an `inviteToken`), no forgot/reset-password flow.

## Configuration

```typescript
// packages/core/src/lib/config/app.config.ts (core defaults)
auth: {
  methods: ['email-otp', 'google'],   // passwordless preset — DEFAULT
  emailAndPassword: {},                // undeclared: follows methods in production, on in development
}
```

`auth.methods` lists the login methods the templates offer, **in priority
order** — the first email method (`'email-otp'`, `'magic-link'` or
`'email-password'`) is the form the login opens with. Arrays replace (they do not merge), so a theme that
wants something else lists everything it needs:

```typescript
// config/app.config.ts
auth: {
  methods: ['email-password', 'google'],               // classic preset
  // methods: ['email-otp', 'email-password', 'google'], // both, code first
  // methods: ['email-otp'],                             // code only, no Google
}
```

| Value | Login UI | Notes |
|-------|----------|-------|
| `'email-otp'` | Email → 6-digit code | Better Auth `emailOTP` plugin. Code lifetime and length are configurable (see `auth.otp` below), 5 minutes / 6 digits by default. First sign-in auto-creates the user (registration mode and domain rules still apply through the `user.create.before` hook). |
| `'magic-link'` | Email → single-use link | Better Auth `magicLink` plugin, opt-in: only an app that lists it serves its endpoints. See [Sign-in links](#sign-in-links-magic-link). |
| `'google'` | "Continue with Google" | Also gated by `providers.google.enabled` and `GOOGLE_CLIENT_ID`. |
| `'email-password'` | Email + password form | Enables the `/signup` page, the signup link and forgot/reset password. |

### Code lifetime and length: `auth.otp`

`resolveOtpConfig` (`lib/auth/otp-config.ts`) turns `auth.otp` into the values
the `emailOTP` plugin runs with. It is the single source these three read from,
so they cannot drift apart:

- the plugin itself (how long a code stays valid server-side),
- the login form's countdown and code input (`PUBLIC_AUTH_CONFIG.otp`),
- the OTP email's "this code expires in …" notice, in whole minutes rounded
  down ("less than a minute" under 60 seconds) so it never promises more time
  than the code has.

```typescript
auth: {
  otp: {
    expiresIn: 60 * 10, // seconds — default: 300 (5 minutes)
    otpLength: 6,       // digits — default: 6 (Better Auth allows 4-10)
  },
}
```

Both fields are optional and fall back independently; an invalid value (not a
positive number, or an `otpLength` outside 4-10) is rejected with a
`console.warn` and falls back to its default rather than breaking the plugin.

Named presets are exported from `lib/auth/auth-methods.ts`:

```typescript
import { AUTH_PRESETS, resolveAuthMethods, isPasswordlessPreset } from '@nextsparkjs/core/lib/auth/auth-methods'

AUTH_PRESETS.passwordless // ['email-otp', 'google']
AUTH_PRESETS.classic      // ['email-password', 'google']
resolveAuthMethods(AUTH_CONFIG) // validated list, defaults to passwordless
isPasswordlessPreset(methods)   // OTP offered and no password
```

Client components read `PUBLIC_AUTH_CONFIG.methods` (`lib/config/config-sync.ts`).

### Server side: `emailAndPassword.enabled`

Better Auth's password endpoints (`sign-in/email`, `sign-up/email`,
forget/reset/change-password) follow `auth.emailAndPassword.enabled` when it is
declared. Left undeclared, the default:

- **production** (`NODE_ENV=production`): on only when `auth.methods` lists
  `'email-password'`. Under the passwordless preset the endpoints answer
  `503 AUTH_METHOD_UNAVAILABLE`, and `signup-with-invite` creates an account
  without a password that signs in with an email code;
- **development and tests**: on, so DevKeyring, Cypress API logins and the sample
  users of `pnpm db:seed` sign in with a password (production never gets them).
  "Production" means `NODE_ENV=production` exactly (`next start` and a standalone
  `server.js` set it): a host that runs the build with `NODE_ENV` unset or set to
  another value, such as `staging`, keeps the password endpoints on.

A passwordless production app that still needs password logins (API clients,
test users, an admin given a password) declares them:

```typescript
auth: {
  methods: ['email-otp', 'google'],
  emailAndPassword: { enabled: true },
}
```

`{ enabled: false }` turns them off everywhere, development included.

## Environment variables

| Variable | Needed for |
|----------|-----------|
| `RESEND_API_KEY`, `EMAIL_FROM` (`EMAIL_FROM_NAME` optional) | Delivering the sign-in code. The preset reuses the existing email integration (Resend) — no extra provider. Any SMTP server works too: see [Email Providers](./13-email-providers.md). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | "Continue with Google". Without them set `providers.google.enabled: false` or drop `'google'` from `methods`. |
| `BETTER_AUTH_SECRET`, `NEXT_PUBLIC_APP_URL` | Better Auth itself (unchanged). |

See `.env.example` — the "LOGIN METHODS" section.

## How the OTP flow works

1. `LoginForm` calls `useAuth().sendOtp(email)` →
   `authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' })` →
   `POST /api/auth/email-otp/send-verification-otp`.
2. The server's `emailOTP` plugin (`lib/auth.ts`) renders the localized OTP email
   (`sendOtpVerificationEmail`) and sends it through `EmailFactory` (Resend).
3. The user types the code; `useAuth().signInWithOtp({ email, otp })` →
   `authClient.signIn.emailOtp({ email, otp })` → `POST /api/auth/sign-in/email-otp`.
4. Better Auth verifies the code, creates the user if needed (`disableSignUp:
   false`), runs the usual `databaseHooks` (registration mode, domain checks,
   team bootstrap, signup intent) and issues the session cookie.

Rate limiting: the auth route handler applies the `auth` tier (60 requests / 15
minutes per IP) and the `authIdentifier` tier (5 requests / 15 minutes per email) to
the OTP request and verify routes. Sign-out and session calls are not charged; see
[Sign-in routes](../05-api/07-rate-limiting.md#sign-in-routes-the-auth-and-authidentifier-tiers).

## Sign-in links (magic link)

`'magic-link'` is one more passwordless method, next to the code or instead of it. It is not part of the default preset:

```typescript
auth: {
  methods: ['magic-link', 'email-otp', 'google'], // link first, code as the alternative
  magicLink: { expiresIn: 60 * 15 },              // seconds — default: 300 (5 minutes)
}
```

An invalid `expiresIn` is rejected with a `console.warn` and falls back to the default.

1. `LoginForm` calls `useAuth().sendMagicLink(email, callbackUrl)` → `POST /api/auth/sign-in/magic-link`. The answer is the same whether the address has an account or not. A send the provider could not do answers `503 EMAIL_SEND_FAILED`, as for a code.
2. The email is the `magic-link` template (`emails/magic-link.ts` in a project overrides it), in the app's default language like the code email.
3. Opening the link (`GET /api/auth/magic-link/verify`) consumes the token, creates the user if needed and redirects signed in to the page the login was going to, base path included.

- **Registration gates**: the same as a code. The first use of a link creates the account through `user.create.before` with the address it just proved, so `invitation-only` admits a new address only with a pending invitation, and domain modes refuse an address outside `allowedDomains` before sending anything.
- **Single use and expiry**: the token is consumed on the first request and is stored hashed. A used or expired link goes to `/auth-error` with `INVALID_TOKEN`, which asks for a new one. Registration refusals, a suspended account and a rejected destination go to the same page.
- **Destination**: Better Auth refuses a `callbackURL` outside the app's trusted origins, both when the link is requested and when it is opened, and the login form only passes in-app paths.
- **Rate limit**: the request is charged like a code request (`auth` per address, `authIdentifier` budget "send" per email, shared with codes). Better Auth also limits both routes to 5 per minute per address.
- **Readiness**: it needs the same email provider as a code. Without a working one, `GET /api/auth/readiness` does not list it, the form does not offer it, its routes answer `503 AUTH_METHOD_UNAVAILABLE` and the server log says why.

- **Several links**: requesting a new link does not invalidate an earlier one. Each stays valid until it is used or expires.
- **Security notifications**: opening a link does not trigger the `newDeviceLogin` email, as with OAuth sign-ins. That event only follows the password and code routes.

> **Mail scanners:** the link is consumed by the first `GET`, whoever makes it. A mailbox security product that fetches links before the user does (some corporate gateways do) uses it up, and the user lands on the "link is no longer valid" page. On an address with no account that same `GET` also creates the account, under the registration gates. Where that is a concern, offer `'email-otp'` next to it.

## Templates

- **Web**: `components/auth/forms/LoginForm.tsx` renders Google + the OTP form
  (`data-cy="login-otp-*"` selectors) and switches to the password form only when
  `'email-password'` is configured. `packages/core/src/routes/(auth)/signup/page.tsx` redirects to
  `/login` under the passwordless preset.
- **Mobile**: `apps/mobile/app/login.tsx` reads `APP_CONFIG.auth.methods`
  (`src/config/app.config.ts`) and uses `useAuth().requestOtp` /
  `loginWithOtp`. The code input accepts 4 to 10 digits, every length
  `auth.otp.otpLength` allows, since the app does not read the web config.
  Google opens the provider URL from
  `authApi.getSocialSignInUrl`. Native Google needs `@better-auth/expo` to hand
  the browser session back to the app — see the mobile docs.
- **DevKeyring** (dev only) switches the email form to password mode before
  autofilling test credentials, so it keeps working under the passwordless preset.

## Testing

- `tests/jest/lib/auth/auth-methods.test.ts` — presets and resolution rules.
- `tests/jest/lib/auth-passwordless-preset.test.ts` — the preset is active by
  default; the password endpoints stay on outside production, and in production
  only when `methods` lists `'email-password'` or the theme declares them.
- `tests/jest/components/auth/forms/LoginForm.passwordless.test.tsx` — the
  login renders OTP + Google with no password field under the preset, and the
  classic form when a theme picks `'email-password'`; also the countdown's
  tick/expiry/resend behavior.
- `tests/jest/lib/auth/otp-config.test.ts` — `resolveOtpConfig` resolution
  rules and the countdown helpers.
- `tests/jest/emails/otp-verification-expiry.test.ts` — the OTP email states
  the actual `expiresIn` it was sent, rounded down to whole minutes and
  pluralized correctly in every locale.
- `tests/jest/lib/auth-otp-email-expiry.test.ts` — the emailOTP plugin forwards
  the resolved `expiresIn` to the email template, not a hardcoded value.
- `tests/node/magic-link.test.ts` — sign-in links through the real route and
  Better Auth on a throwaway database: delivery over SMTP, new and existing
  users, reuse, expiry, foreign destinations, registration gates and send failures.
- `tests/jest/components/auth/forms/LoginForm.magic-link.test.tsx` and
  `tests/jest/emails/magic-link.test.ts` — the form and the email in every locale.
- `tests/node/e2e-fixed-otp.test.ts`, `tests/jest/lib/auth-e2e-fixed-otp.test.ts` and
  `tests/jest/instrumentation/e2e-fixed-otp.test.ts` — `NEXTSPARK_E2E_FIXED_OTP`, the fixed code for E2E runs
  against a development server or a deployed preview; see [Testing Authentication](./08-testing-authentication.md#testing-email-otp-sign-in-fixed-code).

## Runtime provider readiness

The auth route evaluates the resolved server `AUTH_CONFIG` together with the runtime environment before invoking Better Auth providers. `GET /api/auth/readiness` returns only a safe status and the methods that can actually be offered (`availableMethods`); it never returns credential values or detailed credential diagnostics. Login screens use this endpoint, including the configured Next.js `basePath`, and render loading, unavailable, or error states instead of buttons that are known to fail.

In production, email OTP and sign-in links require a valid `RESEND_API_KEY` and a non-placeholder `EMAIL_FROM` on a verified domain; the console provider is development-only. Google requires a valid `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Requests for unavailable providers receive a non-secret `503 AUTH_METHOD_UNAVAILABLE` response before provider code runs, while the server log records safe diagnostic codes and remediation messages.

`auth.methods` remains the list of methods advertised by the UI. In production it also decides the email/password API while `auth.emailAndPassword.enabled` is undeclared (see above): declare `true` to keep those endpoints or `false` to disable them everywhere, and `auth.providers.google.enabled: false` to disable Google endpoints. Session inspection and sign-out remain available even when no new login method is ready, so existing sessions can still be inspected and ended.

### Invitation registration and password recovery

`GET /api/auth/readiness` also returns three server-derived booleans in `capabilities`. The password ones are computed from the password backend (`isPasswordLoginEnabled`: `auth.emailAndPassword.enabled` when declared, otherwise `auth.methods` in production and on in development) and email delivery:

| Capability | True when | Used by |
|---|---|---|
| `invitationSignup` | Always (core's `signup-with-invite` creates the invited account with or without a password) | Signup page opened with an `inviteToken` (`POST /api/v1/auth/signup-with-invite`) |
| `invitationPasswordSignup` | The password backend is on | The same page: with it, the form asks for a password and signs in with it once the account exists; without it, the form has no password field, the account is created without one, and the page then opens `/login` with the invited email filled in to sign in with a code |
| `passwordRecovery` | The password backend is on **and** email delivery is ready | `/forgot-password` (`/request-password-reset`) |

A normal signup page whose only ready method is email OTP shows an explanation and a link to the login page (keeping `callbackUrl`), because the account is created on the first OTP sign-in. Loading, error, and a missing or malformed `capabilities` object all fail closed: the shared UI shows no password action.

### Upgrading existing hosts

Core's own auth routes (`@nextsparkjs/core/routes/api/auth/[...all]/route` and `@nextsparkjs/core/routes/api/v1/auth/signup-with-invite/route`) carry the gate, and a project on the generated host gets it with the package: there is nothing to add. `nextspark migrate` removes an untouched copy of them from a committed app tree. The rest of this section is only for a project that **overrode** one of these routes (`templates/api/auth/[...all]/route.ts`, `templates/api/v1/auth/signup-with-invite/route.ts`): an override replaces core's route, gate included, so add the gate to it by hand.

`templates/api/auth/[...all]/route.ts`:

```ts
import { getAuthReadinessResponse } from '@nextsparkjs/core/lib/auth/runtime-readiness'

export async function GET(req: NextRequest) {
  // First statement: also serves GET /api/auth/readiness.
  const readinessResponse = await getAuthReadinessResponse(req)
  if (readinessResponse) {
    return wrapAuthHandlerWithCors(() => Promise.resolve(readinessResponse), req)
  }
  // ...existing GET logic, then Better Auth's handler
}

export async function POST(req: NextRequest) {
  // ...existing rate limit check (keep it first)
  const readinessResponse = await getAuthReadinessResponse(req)
  if (readinessResponse) {
    return wrapAuthHandlerWithCors(() => Promise.resolve(readinessResponse), req)
  }
  // ...existing signup/OAuth handling, then Better Auth's handler
}
```

The call must run before any code that invokes Better Auth (`handlers.GET/POST`, `auth.handler`, `auth.api.*`). It returns `null` for everything it does not gate, including `get-session` and `sign-out`, so existing sessions keep working.

`templates/api/v1/auth/signup-with-invite/route.ts` (an override of core's route) calls `auth.handler` directly and does not pass through the catch-all gate. Its `POST` export is HOC-wrapped (`withRateLimitTier(withApiLogging(async (req) => { try { ... } catch { ... } }), 'auth')`), so there is no top-level `POST` function to prepend a statement to. Add this as the first statement inside that innermost callback's `try` block, before it reads the request body:

```ts
import { AUTH_CONFIG } from '@nextsparkjs/core/lib/config'
import { isPasswordLoginEnabled } from '@nextsparkjs/core/lib/auth/auth-methods'

if (!isPasswordLoginEnabled(AUTH_CONFIG)) {
  return addCorsHeaders(
    createApiError('Password authentication is unavailable', 503, null, 'AUTH_METHOD_UNAVAILABLE'),
    req,
  )
}
```

Core's own route does not answer 503 there: with password login off it creates the invited account without a password (OTP-only) and answers `403` with `DOMAIN_NOT_ALLOWED`, `SIGNUP_RESTRICTED` or `SIGNUP_FAILED` when a registration rule refuses it. Port that branch if your override should accept invitations under the passwordless preset.

> **Warning:** without the catch-all change, `GET /api/auth/readiness` returns 404. Login, signup, and forgot-password then show the error state and offer no sign-in action. There is no permissive fallback. Provider endpoints called directly also stay ungated until the route is updated.

The runtime gate is complemented by the production readiness check below. Wizard provider collection is a separate slice; a production environment must still supply its credentials at runtime even if they were present while building.

## Production readiness check

`pnpm exec nextspark prepare --production`, and therefore `pnpm exec nextspark build` (with or without `--no-registry`), runs core's `scripts/build/auth-readiness.mjs` after the registry step and before `next build`. It loads the project's `config/app.config.ts` auth settings, reads the same variables as the runtime gate (`EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` or `RESEND_FROM_EMAIL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) from the build environment overlaid on the project `.env`, and fails the build when no method in `auth.methods` can authenticate. Missing, empty, placeholder, and malformed values do not count, and neither does the console email provider or the `resend.dev` testing sender. Output names diagnostic codes, variables, and methods, never their values. Non-production `prepare`, `dev`, and `--watch` do not run it. With `NEXTSPARK_DEMO_MODE=true` in the build environment (a [public demo](../14-deployment/11-demo-instance.md)) it checks what a demo serves, password login with the sample accounts, instead of `auth.methods`, as the runtime gate does; it needs no email provider and no `NEXTSPARK_AUTH_PREFLIGHT=off`. Only that exact value counts.

| Variable | Effect |
|---|---|
| `NEXTSPARK_AUTH_RUNTIME_ONLY` | Comma-separated `email`, `google`, `github`, `microsoft` and/or `apple` (spaces are trimmed). Declares providers whose credentials are injected only at runtime: their missing values pass the build with a warning and are validated again at server startup and on each gated authentication request. A concrete placeholder or malformed value still fails. Any other entry fails the build. |
| `NEXTSPARK_AUTH_PREFLIGHT=off` | The only bypass. Skips the build check with a warning; runtime gating and the startup check still apply. Any value other than `off` or `on` fails. |

The project config is loaded with Node's type stripping (Node 22.14 or later), not the Next.js bundler. A config that uses path aliases (`@/...`), extensionless relative imports, or TypeScript syntax Node cannot strip (enums, namespaces) cannot be read, and the check fails closed with `AUTH_CONFIG_UNREADABLE`. Keep the `auth` settings as plain literals, or use the bypass. The config is loaded in a separate process whose output is discarded, so nothing it prints or throws reaches the build log; failures are reported with a fixed reason. A project without `config/app.config.ts` is checked against the core defaults. In the monorepo, build `@nextsparkjs/core` first; the check uses its compiled evaluator. Credentials that exist only in `.env.production` or `.env.local` are not read by the check: pass them to the build environment or declare them runtime-only.

### Startup re-validation

At server start, `logAuthReadinessAtStartup()` evaluates runtime readiness when `NODE_ENV` is `production` and logs one `[auth-readiness]` error with safe diagnostics if no login method can work. It never throws or stops the server; the per-request gates keep refusing unusable methods. In production it also checks for accounts that still have a sample-data password and warns when there are any; that query runs when the server starts, not during `next build`, and the returned promise resolves once it ends, or after 3 seconds if the database is slower than that. `register()` awaits it: Next.js serves nothing until `register()` resolves, so the query ends inside the first request instead of after its response, when a serverless instance can be frozen and the query cut. New projects receive a `src/instrumentation.ts` that calls it. A project created by the wizard has the file; `nextspark sync:app`, which used to add it to an existing host, was removed in beta.192, so a host without one copies core's `templates/instrumentation.ts` to `src/instrumentation.ts` once (beside `src/app`, where `next build` looks for it). Hosts with their own `src/instrumentation.ts` add this inside the `process.env.NEXT_RUNTIME === 'nodejs'` branch of its `register()`:

```ts
try {
  const { logAuthReadinessAtStartup } = await import('@nextsparkjs/core/lib/auth/runtime-readiness')
  await logAuthReadinessAtStartup()
} catch {
  // Fixed text only: what failed to load can carry configuration values
  console.error('[auth-readiness] startup readiness check could not run; per-request gates still apply')
}
```

Keep the import inside the `try`: if loading core's config fails, startup continues and the log carries no error details.

If the project has no `instrumentation.ts` at all — every host generated before this file existed, and any beta.192 project packaged before the wizard started copying it — create `src/instrumentation.ts` (beside `src/app`, where `next build` looks for it; a root one is left out of standalone and webpack builds) with the current template's content (`packages/core/templates/instrumentation.ts`), verbatim, below. Core's `register()` also initializes scheduled actions, so a file of your own that only made the auth-readiness call would silently drop that initialization. No `next.config.mjs` flag is needed: Next.js 15 and later run `instrumentation.ts` automatically.

```ts
/**
 * Next.js instrumentation: runs once when the server starts. This file is
 * yours: core's register() checks the login providers and starts scheduled
 * actions, and is updated with @nextsparkjs/core.
 *
 * To run startup code of your own, call it from your register():
 *   import { register as registerNextSpark } from '@nextsparkjs/core/instrumentation'
 *   export async function register() {
 *     await registerNextSpark()
 *     // your code
 *   }
 *
 * @see https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 */
export { register } from '@nextsparkjs/core/instrumentation'
```
