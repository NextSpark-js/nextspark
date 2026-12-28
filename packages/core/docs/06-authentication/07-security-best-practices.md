# Security Best Practices

This guide covers the security features implemented in the authentication system and best practices for maintaining a secure application.

## Password Security

### Automatic Password Hashing

Better Auth automatically handles password hashing:

```typescript
// Better Auth uses industry-standard hashing
// No manual implementation needed

// Configuration
emailAndPassword: {
  minPasswordLength: 8,
  maxPasswordLength: 128,
}
```

**Security Features:**
- Bcrypt with automatic salt generation
- Configurable work factor
- Secure password comparison
- No plaintext storage

### Password Requirements

```typescript
// Enforced at application level
const passwordRequirements = {
  minLength: 8,
  maxLength: 128,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true
}
```

**Recommended**: Implement password strength meter in UI.

### Password Reset Security

```typescript
// Token expires after 1 hour
resetPasswordTokenExpiresIn: 60 * 60,

// Token sent via secure email
sendResetPassword: async ({ user, url, token }) => {
  // Token included in URL
  const resetUrl = `${url}?token=${token}`
  
  // Send via Resend email service
  await emailService.send({
    to: user.email,
    subject: 'Password Reset',
    html: template
  })
}
```

**Security Measures:**
- One-time use tokens
- Time-limited validity (1 hour)
- Secure token generation
- Tokens invalidated after use

## Email Verification

### Verification Enforcement

```typescript
emailAndPassword: {
  requireEmailVerification: true,
}
```

**Flow:**
1. User signs up
2. Account created but unverified
3. Verification email sent
4. User cannot access protected routes until verified
5. User clicks verification link
6. Email verified, access granted

### Verification Token Security

```typescript
emailVerification: {
  verifyTokenExpiresIn: 60 * 60 * 24, // 24 hours
}
```

**Security Features:**
- 24-hour token expiration
- One-time use tokens
- Cryptographically secure generation
- Automatic cleanup of expired tokens

## Cookie Security

### Production Cookie Configuration

```typescript
advanced: {
  useSecureCookies: process.env.NODE_ENV === 'production',
  defaultCookieAttributes: {
    httpOnly: true,    // Prevents XSS
    secure: true,      // HTTPS only (production)
    sameSite: "lax",   // CSRF protection
    path: "/",
  },
}
```

### Cookie Attributes Explained

| Attribute | Purpose | Security Benefit |
|-----------|---------|------------------|
| `httpOnly` | No JavaScript access | Prevents XSS cookie theft |
| `secure` | HTTPS only | Prevents MITM attacks |
| `sameSite: "lax"` | Restrict cross-site | CSRF protection |
| `path: "/"` | Site-wide scope | Minimal attack surface |

### Cookie Cache Security

```typescript
cookieCache: {
  enabled: true,
  maxAge: 60 * 5, // 5 minutes
}
```

**Security Trade-off:**
- **Pro**: Reduces database queries
- **Con**: 5-minute delay for session revocation
- **Mitigation**: Acceptable for most use cases

## CSRF Protection

### Built-in CSRF Protection

Better Auth automatically protects against CSRF:

```typescript
// Automatic CSRF token generation
// Validated on state-changing requests (POST, PUT, DELETE)
```

### SameSite Cookie Attribute

```typescript
sameSite: "lax"
```

**Protection Level:**
- Blocks most CSRF attacks
- Allows top-level navigation
- Prevents cross-origin POST requests

## API Key Security

### Secure Key Generation

```typescript
import { randomBytes } from 'crypto'

function generateApiKey(): string {
  // Cryptographically secure random bytes
  const randomPart = randomBytes(30).toString('base64url')
  return `sk_live_${randomPart}`
}
```

### Key Storage

```typescript
// NEVER store plaintext keys
const keyHash = await hashKey(apiKey)  // SHA-256
const keyPrefix = apiKey.substring(0, 12)  // For display

// Database storage
{
  keyHash: "sha256_hash...",  // Hashed
  keyPrefix: "sk_live_a1b2",  // Prefix only
  scopes: ["tasks:read"]
}
```

### Constant-Time Comparison

```typescript
async function validateApiKey(key: string) {
  const startTime = Date.now()
  
  try {
    // Validation logic
    if (!valid) {
      await constantTimeDelay(startTime)  // Always wait
      return null
    }
    return auth
  } catch (error) {
    await constantTimeDelay(startTime)  // Same delay
    return null
  }
}

async function constantTimeDelay(startTime: number) {
  const minDelay = 100  // 100ms minimum
  const elapsed = Date.now() - startTime
  const remaining = Math.max(0, minDelay - elapsed)
  if (remaining > 0) {
    await new Promise(resolve => setTimeout(resolve, remaining))
  }
}
```

**Security Benefit**: Prevents timing attacks to determine if keys exist.

### API Key Rate Limiting

Every API key is limited to 1000 charges per minute (the `credential` tier: a REST request is one charge, a
generated MCP tool two), on top of the per-address limit of
the route it calls. The limit does not depend on the key's scopes.

The count is kept in the process, and it is shared between instances only when Redis is configured
(`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`). On serverless without Redis, every instance gives a key
its own budget. See [API Keys: rate limiting](./04-api-keys.md#rate-limiting).

## OAuth Security

### Google OAuth Security

```typescript
socialProviders: {
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID!,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
  }
}
```

**Security Measures:**
- Client secret stored in environment variables
- State parameter for CSRF protection
- Trusted origins validation
- Secure token exchange

### Trusted Origins

```typescript
trustedOrigins: [
  process.env.BETTER_AUTH_URL,
  process.env.NEXT_PUBLIC_APP_URL,
  // Only trusted domains
].filter(Boolean)
```

**Purpose**: Restricts OAuth callbacks to known domains.

### Account Linking

```typescript
// Automatic secure account linking
// When same email used across providers
// Better Auth handles linking securely
```

## Session Security

### Session Fixation Prevention

Better Auth automatically:
- Generates new session ID on sign in
- Invalidates old tokens
- Rotates tokens on privilege changes

### Session Hijacking Prevention

```typescript
// Optional: Track IP and User Agent
interface Session {
  ipAddress?: string
  userAgent?: string
}

// Validate on each request
if (session.ipAddress !== getClientIp(request.headers)) { // @nextsparkjs/core/lib/api/client-ip
  // Potential hijacking
  await invalidateSession(session.id)
}
```

### Concurrent Session Management

```typescript
// Limit concurrent sessions per user
async function enforceSessionLimit(userId: string) {
  const sessions = await getSessionsByUser(userId)
  
  if (sessions.length > MAX_SESSIONS) {
    // Delete oldest sessions
    await deleteOldestSessions(userId, sessions.length - MAX_SESSIONS)
  }
}
```

## Row-Level Security (RLS)

### Database-Level Protection

```sql
-- Enable RLS on sensitive tables
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;

-- Users can only access their own data
CREATE POLICY "tasks_user_isolation" ON "tasks"
  USING ("userId" = auth.uid());

-- Admin can access all data
CREATE POLICY "tasks_admin_all" ON "tasks"
  USING (auth.user_role() = 'admin');
```

**Benefits:**
- Protection even if application logic fails
- Defense in depth
- Multi-tenant data isolation

## SQL Injection Prevention

### Parameterized Queries

```typescript
// ✅ Good: Parameterized query
await query(
  'SELECT * FROM "tasks" WHERE "userId" = $1',
  [userId]
)

// ❌ Bad: String concatenation
await query(
  `SELECT * FROM "tasks" WHERE "userId" = '${userId}'`
)
```

### Using Query Builders

```typescript
// Drizzle ORM provides automatic protection
const tasks = await db
  .select()
  .from(tasksTable)
  .where(eq(tasksTable.userId, userId))
```

## XSS Prevention

### Content Security Policy

```typescript
// next.config.mjs - Environment-aware CSP excerpt
const isProduction = process.env.NODE_ENV === 'production';
const basePath = '';

const cspDirectives = [
  "default-src 'self'",
  // unsafe-inline required for Next.js; unsafe-eval only in dev
  `script-src 'self' 'unsafe-inline'${!isProduction ? " 'unsafe-eval'" : ''} https://js.stripe.com`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${allowedImageDomains}`,
  "font-src 'self' data:",
  `connect-src 'self'${stripe ? ' https://api.stripe.com' : ''}${!isProduction ? ' wss:' : ''}`,
  `frame-src 'self'${stripe ? ' https://js.stripe.com https://hooks.stripe.com' : ''}`,
  // Same-origin frames are required by the page builder preview
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  `report-uri ${basePath}/api/csp-report`,
  "report-to csp-endpoint",
];
```

### Input Sanitization

```typescript
import DOMPurify from 'isomorphic-dompurify'

// Sanitize user input before displaying
const cleanHtml = DOMPurify.sanitize(userInput)
```

## Environment Variables

### Secure Configuration

```bash
# .env.local (NEVER commit to git)

# Required
BETTER_AUTH_SECRET=your-32-char-secret
DATABASE_URL=postgresql://user:pass@host:5432/db

# OAuth
GOOGLE_CLIENT_ID=your-client-id
GOOGLE_CLIENT_SECRET=your-client-secret

# Email
RESEND_API_KEY=re_xxxxxxxxxxxxx
```

### Secret Generation

```bash
# Generate secure secret
openssl rand -base64 32

# Or using Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### Secret Rotation

1. Generate new secret
2. Update `BETTER_AUTH_SECRET` in environment
3. Restart application
4. Old sessions invalidated
5. Users required to sign in again

With `BETTER_AUTH_SECRETS` (`<version>:<secret>` entries, the current one first), sessions are signed with the first entry, but a `BETTER_AUTH_SECRET` that is still set keeps being used to read data written under it. Do not leave a weak one around: remove it, or keep it only as long as it is a strong secret.

## HTTPS Enforcement

### Production Configuration

```typescript
// proxy.ts
export function proxy(request: NextRequest) {
  const proto = request.headers.get('x-forwarded-proto')
  
  if (proto === 'http' && process.env.NODE_ENV === 'production') {
    const url = request.url.replace('http://', 'https://')
    return NextResponse.redirect(url, 301)
  }
  
  return NextResponse.next()
}
```

## Rate Limiting

Rate limiting is built in; a project configures it, it does not write it.

### Login Rate Limiting

The sign-in `POST`s of `/api/auth/*` are limited twice: per client address (tier `auth`, 60 per 15 minutes) and per
email (tier `authIdentifier`, 5 per 15 minutes and budget). See
[Sign-in routes](../05-api/07-rate-limiting.md#sign-in-routes-the-auth-and-authidentifier-tiers).

### API Rate Limiting

- Every route wrapped with `withRateLimitTier`, and every Route Handler a project serves under `api/`, is limited
  per client address by its tier.
- A request made with an API key, or by an MCP connection, is also limited per credential (tier `credential`).
- Without Redis every counter is per process. Anything that runs as more than one process needs
  `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
- Set `NEXTSPARK_CLIENT_IP_SOURCE` so the address that is counted is the caller's and not a proxy's.
- Never set `DISABLE_RATE_LIMITING=true` in production.

See [Rate Limiting](../05-api/07-rate-limiting.md).

## MCP Browser Sign-in

This section applies to a project built with `features: { mcpOAuth: true }`, where the app is the OAuth 2.1
authorization server of its MCP endpoint. See [MCP Browser Sign-in](./14-mcp-browser-sign-in.md) for what the
feature does, and [MCP Browser Sign-In Deployment](../14-deployment/12-mcp-browser-sign-in.md) for the deployment
checklist.

**The framework enforces two of the following in production, and no others.** Sign-in does not start without Redis
(item 2), and it serves no OAuth request while the database role skips row-level security (item 3), unless the
deployment accepts the condition by name with `MCP_OAUTH_ACCEPT_RISKS`. See
[Production gate](./14-mcp-browser-sign-in.md#production-gate). The rest is the operator's to check: a list of
accepted applications with unusable entries is logged once, and nothing says that the list is absent.

### 1. List the applications that may connect

By default any application that publishes a valid metadata document can start a sign-in, and the only decision is
the user's on the consent screen. In production, name the hosts you accept:

```typescript
// config/app.config.ts
export const APP_CONFIG_OVERRIDES = {
  mcp: { oauth: { allowedClientHosts: ['claude.ai', 'chatgpt.com'] } },
}
```

Check the value after deploying. A list that names no usable host (a typo such as `'https//claude.ai'`, or `null`)
closes the server to **every** application, and says so once in the server log. Only an absent or empty list is
open.

### 2. Configure Redis for the shared rate limit

A connection is limited to 1000 charges per minute, and a generated tool costs two. Without Redis that count is per process, which on serverless
is close to no limit. Set both `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Vercel's Marketplace creates
the Upstash variables as `KV_REST_API_URL` and `KV_REST_API_TOKEN`; the framework does not read those names, so add
the two it reads by hand.

In production the feature does not start without them: `/api/mcp` takes API keys only and the server log says why.
`MCP_OAUTH_ACCEPT_RISKS=no-shared-rate-limit` starts it anyway, with the per-process count.

### 3. Run the app with a database role that does not own the tables

Every OAuth table has a service-only RLS policy: `jwks` holds the signing private key, and the token tables hold
credentials. PostgreSQL does not apply row-level security to the owner of a table, so those policies have no effect
while the runtime connection (`DATABASE_URL`) is the role that owns the tables. Run the app with the non-owner
runtime role and keep the owner for migrations. See [RLS Policies](../10-backend/03-rls-policies.md#enforcement-layer-beta167).

In production the feature serves no OAuth request while the role of `DATABASE_URL` owns the tables, is a superuser
or has `BYPASSRLS`: the authorization server and the OAuth path of `/api/mcp` answer `503`, and the server log says
why at start. Connecting as the owner is the default setup until the `nextspark_app` cutover, so a project that
turns the feature on needs the cutover, or `MCP_OAUTH_ACCEPT_RISKS=rls-not-enforced` to run without it (and `NEXTSPARK_ALLOW_RLS_BYPASS=true` in a project created with 0.1.0-beta.213 or later, which does not start otherwise).

### 4. Review connected applications

- Users see their connections in Settings > Security > Connected applications and can narrow or end each one.
- A member who holds the team permission `settings.integrations` (`owner` and `admin` by default) also sees, and can
  end, the other members' connections to that team. Decide who holds it: a connection acts with its user's role in
  the team.
- Changing a user's password or suspending the account ends every connection of that user.
- Removing a user from a team ends that user's connections to it, and so does deleting the team (a trigger of
  migration 052). They do not come back if the user joins again.

### 5. Read the audit log

Every MCP tool call that reaches its handler is recorded in `api_audit_log`, best effort, with the endpoint
`mcp:<tool>` and the real status (a failed audit write is logged and does not stop the call). Calls refused because the connection lacks a scope are recorded too, with status `403` and the scopes that
were missing: an application trying to do what it was not granted is worth looking for. Rows of an OAuth call carry
`credential: 'oauth'`, the client id and the token id in `requestBody`. Values of arguments whose key names a secret
are stored as `[redacted]`. See [MCP Server: audit trail](../05-api/20-mcp-server.md#audit-trail).

### 6. Know the switches

- `MCP_OAUTH_ENABLED=false` turns browser sign-in off at runtime, without a build. Existing connections stop
  working while it is off.
- `MCP_ENABLED=false` (or unset in production) turns the whole MCP endpoint off.
- `MCP_OAUTH_ACCEPT_RISKS` names the conditions of the production gate a deployment accepts:
  `no-shared-rate-limit`, `rls-not-enforced`, or both separated by a comma. Any other value accepts nothing.
- `nextspark mcp:revoke-scope <entity>:<read|write|delete>` takes a permission away from every connection that
  holds it. Run it, with `--yes`, after retiring a tool whose scope should not come back with a later tool. See
  [When a scope is retired](./14-mcp-browser-sign-in.md#when-a-scope-is-retired).
- Signing keys rotate every 30 days without intervention. Expired tokens and retired keys are purged when tokens
  are issued; there is no job to schedule.

## Security Headers

NextSpark includes comprehensive security headers configured in `next.config.mjs`. These headers are automatically applied to all routes.

### Default Security Headers

```typescript
// next.config.mjs - headers() function
const isProduction = process.env.NODE_ENV === 'production';
const basePath = '';

// Allowed image domains (must match remotePatterns)
const allowedImageDomains = [
  'https://lh3.googleusercontent.com',
  'https://*.public.blob.vercel-storage.com',
  'https://images.unsplash.com',
  'https://upload.wikimedia.org',
  'https://i.pravatar.cc',
  'https://*.supabase.co',
  'https://*.cloudinary.com',
].join(' ');

// Stripe's origins only when Stripe keys are set at build time (billing on)
const stripe = Boolean(process.env.STRIPE_SECRET_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

// CSP directives - environment-aware
const cspDirectives = [
  "default-src 'self'",
  // unsafe-eval only in development (Next.js hot reload)
  `script-src 'self' 'unsafe-inline'${!isProduction ? " 'unsafe-eval'" : ''}${stripe ? ' https://js.stripe.com' : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${allowedImageDomains}`,
  "font-src 'self' data:",
  // wss: only in development (hot reload)
  `connect-src 'self' https://api.stripe.com${!isProduction ? ' wss:' : ''}`,
  "frame-src 'self' https://js.stripe.com https://hooks.stripe.com",
  // Same-origin frames are required by the page builder preview
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  `report-uri ${basePath}/api/csp-report`,
  "report-to csp-endpoint",
];

const securityHeaders = [
  { key: 'Reporting-Endpoints', value: `csp-endpoint="${basePath}/api/csp-report"` },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: cspDirectives.join('; ') },
];

// HSTS only in production; `preload` only with NEXTSPARK_HSTS_PRELOAD=true at build time
if (isProduction) {
  securityHeaders.push({
    key: 'Strict-Transport-Security',
    value: `max-age=31536000; includeSubDomains${process.env.NEXTSPARK_HSTS_PRELOAD === 'true' ? '; preload' : ''}`
  });
}
```

### Header Purposes

| Header | Purpose | Security Benefit |
|--------|---------|------------------|
| `Reporting-Endpoints` | Configure CSP reporting | Directs browser CSP reports to the application endpoint |
| `X-Content-Type-Options: nosniff` | Prevent MIME sniffing | Stops browsers from interpreting files as different content types |
| `X-Frame-Options: SAMEORIGIN` | Limit framing | Blocks cross-origin framing while allowing same-origin page builder previews |
| `Referrer-Policy` | Control referrer info | Limits data sent in Referer header |
| `Permissions-Policy` | Restrict browser features | Disables camera, microphone, geolocation |
| `Content-Security-Policy` | Control resource loading | Prevents XSS, data injection attacks |
| `Strict-Transport-Security` | Enforce HTTPS | Forces HTTPS connections (production only) |

### HSTS Preload

The HSTS header carries the `preload` directive only when the project opts in with `NEXTSPARK_HSTS_PRELOAD=true` at build time. Preloading puts your domain in browser preload lists, which protects even the first request, before any HTTP response is received. The config also sets `poweredByHeader: false` (no `X-Powered-By`), and sends no `X-XSS-Protection`: the filter it turned on is gone from current browsers.

**Requirements for HSTS Preload submission:**

Before submitting to [hstspreload.org](https://hstspreload.org), ensure your site meets these requirements:

1. **Valid HTTPS certificate** - Must be valid and not self-signed
2. **Redirect HTTP to HTTPS** - All HTTP requests must redirect to HTTPS (301 redirect)
3. **Serve HSTS on base domain** - The header must be served on the root domain, not just subdomains
4. **Include all subdomains** - `includeSubDomains` must be present (it is by default)
5. **max-age at least 1 year** - Must be at least 31536000 seconds (it is by default)
6. **preload directive** - Must include `preload`: set `NEXTSPARK_HSTS_PRELOAD=true`

**Warning:** HSTS preload is difficult to undo. Once your domain is in browser preload lists, it can take months to remove. Only submit if you're committed to HTTPS permanently.

### Content Security Policy (CSP)

The CSP is configured with environment-aware settings:

**Production-specific hardening:**
- `unsafe-eval` is **removed** from script-src in production
- WebSocket wildcard (`wss:`) is **removed** in production
- Only specific image domains are allowed (no `https:` wildcard)

**Allowed resources:**
- **Self-hosted resources**: Scripts, styles, images from your domain
- **Stripe integration** (only with Stripe keys at build time): Scripts and iframes from `js.stripe.com`, API calls to `api.stripe.com`. Checkout and the customer portal are Stripe-hosted pages and need none of them; code of your own that loads Stripe.js in a build without the keys adds them with `csp` in `next.config.extend.mjs`
- **Specific image domains**: Google, Unsplash, Vercel Blob, Wikimedia, Pravatar, Supabase, and Cloudinary
- **Inline styles**: Required by shadcn/ui and many UI libraries
- **Data URIs**: For images and fonts

**Security directives:**
- `object-src 'none'`: Blocks Flash, Java, and other plugins
- `base-uri 'self'`: Prevents base tag injection attacks
- `frame-ancestors 'self'`: Blocks cross-origin framing while allowing same-origin page builder previews

#### Extending the headers, redirects, rewrites and CSP

`next.config.mjs` is a project file that upgrades do not update. Put your own additions in `next.config.extend.mjs`, next to it, which upgrades, `nextspark migrate` and `nextspark prepare` never touch. The file is optional (without it the config is exactly what core ships) and default-exports an object with any of `headers`, `redirects`, `rewrites` and `csp`. Each of the first three can be a value or a function returning one, sync or async.

```js
// next.config.extend.mjs
export default {
  // Header rules, added after core's. For a path both match, your value of a header wins
  headers: [
    { source: '/embed/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
  ],
  // Redirects, added after core's
  redirects: [{ source: '/old-pricing', destination: '/pricing', permanent: true }],
  // Rewrites (core has none): an array, or { beforeFiles, afterFiles, fallback }
  rewrites: [{ source: '/blog/:slug', destination: '/posts/:slug' }],
  // Sources appended to a CSP directive, or a directive core does not set
  csp: {
    'script-src': ['https://cdn.example.com'],
    'worker-src': ["'self'", 'blob:'],
  },
}
```

Merge order and duplicates:

- `redirects` and `headers` follow core's rules, in the order you write them. Next.js applies every header rule that matches a path and the later rule wins for the same header key, so a header you set again overrides core's value for the paths you match.
- `csp` only appends. A source that is already in the directive is not repeated, nothing core allows is removed, and a directive core does not set (for example `worker-src`) is added. The one exception is a directive whose value is `'none'` (for example `object-src`): a source cannot be combined with it, so adding one replaces `'none'`.
- To replace the policy altogether, send your own `Content-Security-Policy` header in `headers`; being later, it takes precedence over core's. Do this deliberately: the default directives no longer apply to the paths it matches.
- `rewrites` is only added to the config when the file provides it. It is an array, or Next's `{ beforeFiles, afterFiles, fallback }` object (each an array).

The file is checked when the config loads, and a problem stops it with an error that names `next.config.extend.mjs` and the key: the default export must be an object (not a function, and no named exports) with only the keys `headers`, `redirects`, `rewrites` and `csp`; `headers`, `redirects` and `rewrites` must be arrays (or functions returning them); `csp` must be an object whose names are lowercase directives (`script-src`, not `Script-Src`) and whose values are a source or a non-empty array of sources, each with no spaces, `;` or `,` (one source per entry, so a value cannot add a second directive). Directives without sources (`upgrade-insecure-requests`, `block-all-mixed-content`) cannot be added through this file.

#### Nonce-based CSP

For `script-src 'self' 'nonce-…'`, set the nonce in the project's request hook, forward it as `x-nonce` and set `security.cspNonce: true` in `config/app.config.ts`: core's root layout then passes it to the theme provider so the theme bootstrap script is not blocked. This needs the request-time root layout (`cacheComponents` off): with Cache Components on, Next.js does not support a nonce-based `script-src` (its prerendered shell carries every framework script without a nonce), so use hashes or `experimental.sri` instead. See [Nonce-based CSP](../10-backend/06-middleware.md#nonce-based-csp).

#### Customizing CSP

If you integrate additional third-party services, update the CSP in your `next.config.mjs`:

```typescript
// Example: Adding Google Analytics
const cspDirectives = [
  // ... existing directives
  `script-src 'self' 'unsafe-inline'${!isProduction ? " 'unsafe-eval'" : ''} https://js.stripe.com https://www.googletagmanager.com`,
  `connect-src 'self' https://api.stripe.com https://www.google-analytics.com${!isProduction ? ' wss:' : ''}`,
];

// Example: Adding a new image domain
const allowedImageDomains = [
  // ... existing domains
  'https://cdn.yourservice.com',
].join(' ');
```

### Testing Security Headers

With the application running, verify the framing policy returned by the server:

```bash
headers="$(curl --silent --show-error --dump-header - --output /dev/null http://localhost:3000/)" &&
  printf '%s\n' "$headers" | grep -qi '^X-Frame-Options: SAMEORIGIN' &&
  printf '%s\n' "$headers" | grep -qi "Content-Security-Policy: .*frame-ancestors 'self'"
```

Or verify manually in browser DevTools (Network tab > Response Headers).

## Audit Logging

### Authentication Events

```typescript
// Log security-relevant events
async function logAuthEvent(event: {
  userId: string
  action: string
  ipAddress: string
  userAgent: string
  success: boolean
}) {
  await query(
    `INSERT INTO "auth_audit_log" 
     ("userId", "action", "ipAddress", "userAgent", "success", "timestamp")
     VALUES ($1, $2, $3, $4, $5, NOW())`,
    [event.userId, event.action, event.ipAddress, event.userAgent, event.success]
  )
}

// Log events:
// - Login attempts (success/failure)
// - Password changes
// - Email changes
// - Role changes
// - API key creation/deletion
// - Session revocations
```

## Security Checklist

### Development

- [ ] Use environment variables for secrets
- [ ] Never commit `.env.local` files
- [ ] Use HTTPS in local development (optional)
- [ ] Enable Better Auth debug mode
- [ ] Test authentication flows thoroughly

### Production

- [ ] Enable `secure` cookies (HTTPS only)
- [ ] Set strong `BETTER_AUTH_SECRET`
- [ ] Configure CSP headers
- [ ] Enable RLS policies on all tables
- [ ] Implement rate limiting
- [ ] Set up security monitoring
- [ ] Configure backup and recovery
- [ ] Enable audit logging
- [ ] Review and rotate secrets regularly
- [ ] Monitor for suspicious activity
- [ ] Configure Redis (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`) so rate limits are shared between instances
- [ ] If MCP browser sign-in is on: set `mcp.oauth.allowedClientHosts`, configure Redis and run the app with a non-owner database role (the production gate refuses to serve sign-in without both, unless `MCP_OAUTH_ACCEPT_RISKS` names what is accepted), and review `api_audit_log` (see [MCP Browser Sign-in](#mcp-browser-sign-in))

## Security Headers Migration Guide

If you're upgrading from an older version of NextSpark or adding security headers to an existing application, follow this guide to ensure a smooth transition.

### Phase 1: Report-Only Mode (Recommended)

Before enforcing CSP, use report-only mode to identify potential issues:

```typescript
// next.config.mjs - Use Content-Security-Policy-Report-Only first
{
  key: 'Content-Security-Policy-Report-Only',  // Not enforced, just reports
  value: cspDirectives.join('; ')
}
```

Monitor `/api/csp-report` logs for violations before switching to enforced CSP.

The route reads the formats browsers send for both directives, `report-to` (the Reporting API) and the older `report-uri`. Each violation is one `[CSP Violation <id>]` entry in the server log. The route is public, so one request logs at most 20 violations and each text value is cut at 300 characters. Chrome sends no report from a plain `http://localhost` page with these headers: check it on an HTTPS deployment.

### Phase 2: Identify CSP Violations

Common issues when adding CSP:

| Issue | Symptom | Solution |
|-------|---------|----------|
| Inline scripts blocked | Scripts not executing | Add domain to `script-src` or use nonces |
| External images blocked | Images not loading | Add domain to `img-src` allowlist |
| Third-party widgets broken | Iframes not loading | Add domain to `frame-src` |
| API calls failing | Fetch/XHR blocked | Add domain to `connect-src` |
| Fonts not loading | @font-face failing | Add domain to `font-src` |

### Phase 3: Add Third-Party Integrations

Update CSP for common integrations:

```typescript
// Google Analytics
`script-src 'self' https://www.googletagmanager.com`,
`connect-src 'self' https://www.google-analytics.com`,

// Intercom
`script-src 'self' https://widget.intercom.io`,
`connect-src 'self' https://api.intercom.io`,
`frame-src https://widget.intercom.io`,

// Sentry
`connect-src 'self' https://*.sentry.io`,

// Cloudflare Analytics
`script-src 'self' https://static.cloudflareinsights.com`,
`connect-src 'self' https://cloudflareinsights.com`,
```

### Phase 4: Switch to Enforced Mode

Once violations are resolved:

```typescript
{
  key: 'Content-Security-Policy',  // Now enforced
  value: cspDirectives.join('; ')
}
```

### Phase 5: Monitor and Maintain

1. **Check CSP reports regularly** - Review `/api/csp-report` logs
2. **Test after dependency updates** - New library versions may require CSP changes
3. **Use security scanners** - Tools like [securityheaders.com](https://securityheaders.com) or [Mozilla Observatory](https://observatory.mozilla.org)
4. **Consider HSTS preload** - Once stable, submit to [hstspreload.org](https://hstspreload.org)

### Rollback Plan

If issues occur after enabling CSP:

1. **Immediate**: Comment out CSP header in `next.config.mjs`
2. **Investigate**: Check `/api/csp-report` logs for blocked resources
3. **Fix**: Add missing domains to appropriate directives
4. **Re-enable**: Uncomment CSP header

### X-XSS-Protection Deprecation Note

The `X-XSS-Protection` header is included for legacy browser support but is deprecated in modern browsers. It may be removed in future versions. Modern browsers rely on CSP for XSS protection instead.

See [MDN X-XSS-Protection documentation](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-XSS-Protection) for more details.

## Next Steps

1. **[Testing Authentication](./08-testing-authentication.md)** - Test security features
2. **[MCP Browser Sign-in](./14-mcp-browser-sign-in.md)** - The OAuth 2.1 authorization server of the MCP endpoint

---

> 💡 **Tip**: Security is a continuous process. Regularly review logs, update dependencies, and stay informed about new security best practices.
