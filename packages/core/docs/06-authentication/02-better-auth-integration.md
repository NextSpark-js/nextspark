# Better Auth Integration

This guide covers the complete Better Auth 1.7 configuration in NextSpark, including database setup, user model customization, email verification, password reset, and session management.

## Installation

Better Auth is already included in the project. These are the ranges `packages/core/package.json` declares:

```json
{
  "dependencies": {
    "better-auth": "~1.7.27",
    "@better-auth/core": "~1.7.27",
    "@better-auth/oauth-provider": "~1.7.27",
    "@better-auth/mcp": "~1.7.27",
    "@better-auth/cimd": "~1.7.27",
    "pg": "^8.16.3"
  }
}
```

A generated project declares the same `better-auth` range and pins `@better-fetch/fetch` to `1.3.3`, the exact
version Better Auth pins.

The four `@better-auth/*` packages are the OAuth provider plugins: they make the app an OAuth 2.1 authorization
server for its own MCP endpoint. They are installed with core and registered only in a project that turns on
[MCP browser sign-in](./14-mcp-browser-sign-in.md). The supported line of each dependency is kept in the
[support matrix](../22-stability-and-support/02-support-matrix.md).

## Configuration Files

### Server Configuration

**File**: `packages/core/src/lib/auth.ts`

This file contains the main Better Auth server configuration.

### Client Configuration

**File**: `packages/core/src/lib/auth-client.ts`

This file exports the client-side auth hooks and utilities.

## Database Setup

### PostgreSQL Connection Pool

Better Auth reads users, sessions and verifications before anyone is signed in, so it runs on the **service connection**: `DATABASE_SERVICE_URL`, falling back to `DATABASE_URL` while that is still the owner role. Both variables, the RLS cutover and the migration URL are explained once, in [Environment Configuration](../02-getting-started/05-environment-configuration.md); do not set them from this page.

```typescript
// packages/core/src/lib/auth.ts (simplified)
const databaseUrl = process.env.DATABASE_SERVICE_URL || process.env.DATABASE_URL!;

// Only a pooler URL (port 6543, or "pooler" in the host) gets pgbouncer=true;
// a direct connection is used as is.
const connectionString = isPoolerUrl ? withPgbouncerParam(stripSSLParams(databaseUrl)) : stripSSLParams(databaseUrl);

const pool = createPool('auth', {
  connectionString,
  ssl: parseSSLConfig(databaseUrl),
});
```

**Key Points:**
- You do not add `pgbouncer=true` yourself: the code appends it only to a transaction-pooler URL, and never to a direct one.
- `createPool` (`db-pool.ts`) sets `max: 20` and short idle and connection timeouts, so a connection the provider dropped is replaced instead of failing a request.
- One pool per process and URL is shared by every copy of the module the bundler loads.
- `ssl: parseSSLConfig(databaseUrl)` - Environment-aware SSL configuration:
  - **Production**: Validates SSL certificates (`rejectUnauthorized: true`)
  - **Development**: Disables SSL for localhost
  - **Explicit sslmode**: Respects `sslmode` parameter in the URL

## Better Auth Configuration

### Main Configuration Object

```typescript
export const auth = betterAuth({
  database: pool,
  secret: process.env.BETTER_AUTH_SECRET!,
  baseURL: process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL,
  
  // User model configuration
  user: {
    modelName: "users",
    additionalFields: { /* ... */ }
  },
  
  // Email/password authentication
  emailAndPassword: { /* ... */ },
  
  // Email verification
  emailVerification: { /* ... */ },
  
  // Social providers
  socialProviders: { /* ... */ },
  
  // Session configuration
  session: { /* ... */ },
  
  // Callbacks
  callbacks: { /* ... */ },
  
  // Advanced settings
  advanced: { /* ... */ },
  
  // Plugins (see "Plugins" below for the full list)
  plugins: [/* ... */, nextCookies()]
});
```

## User Model Configuration

### Additional Fields

Better Auth allows extending the user model with custom fields:

```typescript
user: {
  modelName: "users", // Use plural table name
  additionalFields: {
    firstName: {
      type: "string",
      required: false,
      input: true, // Allow during signup
    },
    lastName: {
      type: "string",
      required: false,
      input: true,
    },
    language: {
      type: "string",
      required: false,
      input: true,
      defaultValue: I18N_CONFIG.defaultLocale,
    },
    role: {
      type: "string",
      required: false,
      input: false, // Don't allow users to set their own role
      defaultValue: USER_ROLES_CONFIG.defaultRole,
    },
  },
}
```

**Field Options:**
- `type` - Field data type: `string`, `number`, `boolean`, `date`
- `required` - Whether field is required
- `input` - Allow users to provide value during signup
- `defaultValue` - Default value if not provided

**Purpose:**
- `firstName` / `lastName` - Separate name fields for better UX
- `language` - User's preferred language for i18n
- `role` - User role for permissions (set server-side only)

## Email/Password Authentication

### Configuration

```typescript
emailAndPassword: {
  enabled: true,
  requireEmailVerification: true,
  minPasswordLength: 8,
  maxPasswordLength: 128,
  resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
  
  sendResetPassword: async ({ user, url, token }) => {
    const resetUrl = `${url}?token=${token}`;
    const template = emailTemplates.resetPassword({
      userName: user.firstName || '',
      resetUrl: resetUrl,
      appName: process.env.NEXT_PUBLIC_APP_NAME || 'Your App',
      expiresIn: '1 hour'
    });
    
    await emailService.send({
      to: user.email,
      ...template
    });
  },
}
```

**Security Settings:**
- `minPasswordLength: 8` - Minimum password length
- `maxPasswordLength: 128` - Maximum password length
- `requireEmailVerification: true` - Users must verify email before access
- `resetPasswordTokenExpiresIn: 3600` - Reset tokens expire after 1 hour

### Password Reset Flow

```text
1. User requests password reset
2. Better Auth generates secure token
3. sendResetPassword callback sends email
4. User clicks link with token
5. Better Auth validates token
6. User sets new password
```

## Email Verification

### Configuration

```typescript
emailVerification: {
  sendVerificationEmail: async ({ user, token }) => {
    const verifyUrl = `${baseUrl}/api/auth/verify-email?token=${token}`;
    const template = emailTemplates.verifyEmail({
      userName: user.firstName || '',
      verificationUrl: verifyUrl,
      appName: process.env.NEXT_PUBLIC_APP_NAME || 'Your App'
    });
    
    await emailService.send({
      to: user.email,
      ...template
    });
  },
  verifyTokenExpiresIn: 60 * 60 * 24, // 24 hours
}
```

**Flow:**
1. User signs up with email/password
2. Better Auth generates verification token
3. `sendVerificationEmail` callback sends email via Resend
4. User clicks verification link
5. Better Auth verifies token and updates `emailVerified` field

**Token Expiration**: 24 hours (configurable)

## Email Service Integration

The system uses a factory pattern for email providers:

```typescript
import { EmailFactory } from './email';

const emailService = EmailFactory.create();
```

**Email Templates** (`core/lib/email.ts`):

```typescript
export const emailTemplates = {
  verifyEmail: ({ userName, verificationUrl, appName }) => ({
    subject: `Welcome to ${appName}!`,
    html: `
      <h1>Hi ${userName || 'there'}!</h1>
      <p>Please verify your email address:</p>
      <a href="${verificationUrl}">Verify Email</a>
    `
  }),
  
  resetPassword: ({ userName, resetUrl, appName, expiresIn }) => ({
    subject: `Reset your ${appName} password`,
    html: `
      <h1>Hi ${userName || 'there'}!</h1>
      <p>Click the link below to reset your password:</p>
      <a href="${resetUrl}">Reset Password</a>
      <p>This link expires in ${expiresIn}.</p>
    `
  })
};
```

## Session Configuration

### Session Settings

```typescript
session: {
  expiresIn: 60 * 60 * 24 * 7, // 1 week
  updateAge: 60 * 60 * 24, // 1 day
  cookieCache: {
    enabled: true,
    maxAge: 60 * 5, // 5 minutes
  },
}
```

**Settings Explained:**
- `expiresIn: 604800` - Sessions last 7 days
- `updateAge: 86400` - Session refreshed every 24 hours
- `cookieCache.maxAge: 300` - Cookie cached for 5 minutes to reduce DB queries

### Cookie Cache Benefits

The cookie cache stores session data in the cookie itself for 5 minutes:

- **Reduces database queries** - No DB lookup for cached sessions
- **Improves performance** - Faster authentication checks
- **Auto-invalidation** - Cache expires after 5 minutes

## Callbacks System

### onSignIn Callback

Load user flags when user signs in:

```typescript
callbacks: {
  session: {
    async onSignIn({ user, session }) {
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
        console.error('Error loading user flags:', error);
        return {
          user: {
            ...user,
            flags: []
          },
          session
        };
      }
    }
  }
}
```

**Purpose**: Attach user flags to session for entity permission checks.

### onSessionUpdate Callback

Refresh user flags on session update:

```typescript
async onSessionUpdate({ user, session }) {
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
    console.error('Error loading user flags:', error);
    return {
      user: {
        ...user,
        flags: user.flags || []
      },
      session
    };
  }
}
```

## Advanced Configuration

### Trusted Origins

Configure allowed origins for CORS:

```typescript
trustedOrigins: [
  process.env.BETTER_AUTH_URL,
  process.env.NEXT_PUBLIC_APP_URL,
  'http://localhost:3010',
  'http://localhost:3000',
  'http://localhost:3008',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3008',
].filter(Boolean)
```

### Cookie Settings

```typescript
advanced: {
  crossSubDomainCookies: {
    enabled: false,
  },
  useSecureCookies: process.env.NODE_ENV === 'production',
  defaultCookieAttributes: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: "lax",
    path: "/",
  },
}
```

**Cookie Attributes:**
- `httpOnly: true` - Prevents JavaScript access (XSS protection)
- `secure: true` - HTTPS only in production
- `sameSite: "lax"` - CSRF protection
- `path: "/"` - Cookie available site-wide

## Plugins

`core/lib/auth.ts` registers these plugins, in this order:

| Plugin | When | Purpose |
|---|---|---|
| `registrationGuardPlugin()` | Always | Applies the registration mode to sign-ups |
| `emailOTP()` | When an email provider is usable at runtime | One-time code by email |
| `magicLink()` | When an email provider is usable at runtime | Sign-in link by email |
| `mcpOAuthPlugins()` | Only with MCP browser sign-in on (`features.mcpOAuth`, and not `MCP_OAUTH_ENABLED=false`) | The OAuth 2.1 authorization server of the MCP endpoint |
| `accountThemePlugin()` | Always | The account's saved theme in a readable cookie |
| `nextCookies()` | Always, last | Next.js cookie handling |

### OAuth Provider Plugins (MCP browser sign-in)

`mcpOAuthPlugins()` (`core/lib/mcp/oauth/plugins.ts`) returns no plugin while the feature is off, so nothing is
mounted and no table is touched. When it is on it returns four:

- `jwt()` from `better-auth/plugins`: signs the access tokens (EdDSA keys in the table `jwks`, rotated every 30 days).
- `mcp()` from `@better-auth/mcp`: the OAuth provider bound to the MCP resource. Authorization code with PKCE and
  refresh token; access tokens valid for 10 minutes.
- `cimd()` from `@better-auth/cimd`: lets a client identify itself with a Client ID Metadata Document.
- `consentWithinRolePlugin()`, the project's own: holds a consent to what the user's role can hold, and applies the
  list of accepted applications.

They add the endpoints under `/api/auth/oauth2/*` and `/api/auth/jwks`, and they need migration
`052_oauth_provider.sql`. This is the app acting as an authorization server; it is unrelated to
`socialProviders`, where the app is a client of Google and others. See
[MCP Browser Sign-in](./14-mcp-browser-sign-in.md).

### Next.js Cookies Plugin

Required for Next.js cookie handling:

```typescript
import { nextCookies } from "better-auth/next-js";

plugins: [
  nextCookies() // MUST be the last plugin
]
```

**Important**: This plugin must be the last in the plugins array.

## Client Configuration

### Auth Client Setup

**File**: `packages/core/src/lib/auth-client.ts`

```typescript
import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import type { auth } from "./auth";

export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3010",
  plugins: [
    inferAdditionalFields<typeof auth>()
  ]
});

export const {
  signIn,
  signUp,
  signOut,
  useSession,
  forgetPassword,
  resetPassword,
  verifyEmail,
  sendVerificationEmail,
} = authClient;
```

**inferAdditionalFields Plugin**: Automatically infers TypeScript types for custom user fields.

### Using Auth Hooks

```typescript
'use client'

import { useSession, signIn, signOut } from '@nextsparkjs/core/lib/auth-client'

export function UserProfile() {
  const { data: session, isPending } = useSession()
  
  if (isPending) return <div>Loading...</div>
  
  if (!session) {
    return <button onClick={() => signIn.email({
      email: 'user@example.com',
      password: 'password'
    })}>
      Sign In
    </button>
  }
  
  return (
    <div>
      <p>Welcome, {session.user.firstName}!</p>
      <p>Role: {session.user.role}</p>
      <button onClick={() => signOut()}>Sign Out</button>
    </div>
  )
}
```

## TypeScript Types

### Session Types

```typescript
// Inferred from Better Auth configuration
export type Session = typeof auth.$Infer.Session;

// Extended with custom fields
export type SessionUser = typeof auth.$Infer.Session.user & {
  name?: string;
  firstName?: string;
  lastName?: string;
  country?: string;
  timezone?: string;
  language?: string;
  flags?: UserFlag[];
};
```

## Environment Variables

Required environment variables:

```bash
# Required
BETTER_AUTH_SECRET=your-32-char-secret-key
DATABASE_URL=postgresql://user:pass@host:5432/db

# Recommended
BETTER_AUTH_URL=https://your-app.com
NEXT_PUBLIC_APP_URL=https://your-app.com
NEXT_PUBLIC_APP_NAME=Your App Name

# For email (Resend)
RESEND_API_KEY=re_xxxxxxxxxxxxx

# For OAuth (see OAuth Providers guide)
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
```

**Generating BETTER_AUTH_SECRET:**

```bash
# Generate a secure 32-character secret
openssl rand -base64 32
```

## Server-Side Usage

### In Server Components

```typescript
import { auth } from '@nextsparkjs/core/lib/auth'

export default async function ServerPage() {
  const session = await auth.api.getSession({
    headers: await headers()
  })
  
  if (!session) {
    redirect('/login')
  }
  
  return <div>Hello, {session.user.firstName}!</div>
}
```

### In API Routes

```typescript
import { auth } from '@nextsparkjs/core/lib/auth'
import { NextRequest } from 'next/server'

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({
    headers: request.headers
  })
  
  if (!session) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  
  return Response.json({ user: session.user })
}
```

### In Middleware

```typescript
// proxy.ts
import { auth } from '@nextsparkjs/core/lib/auth'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export async function proxy(request: NextRequest) {
  const session = await auth.api.getSession({
    headers: request.headers
  })
  
  if (!session) {
    return NextResponse.redirect(new URL('/login', request.url))
  }
  
  return NextResponse.next()
}

export const config = {
  matcher: ['/dashboard/:path*', '/profile/:path*']
}
```

## Troubleshooting

### Common Issues

**Issue**: "Database connection failed"

```typescript
// Solution: check DATABASE_URL (and DATABASE_SERVICE_URL, which Better Auth uses first).
// Run `pnpm exec nextspark doctor`; see Environment Configuration for what each one must be.
```

**Issue**: "Verification emails not sending"

```typescript
// Solution: Check Resend API key and email templates
console.log('Email service:', emailService);
console.log('Template:', template);
```

**Issue**: "Session not persisting"

```typescript
// Solution: Verify cookie settings and HTTPS in production
advanced: {
  useSecureCookies: process.env.NODE_ENV === 'production',
}
```

## Next Steps

1. **[OAuth Providers](./03-oauth-providers.md)** - Set up Google, GitHub, Microsoft and Apple sign-in
2. **[Session Management](./05-session-management.md)** - Deep dive into sessions
3. **[Security Best Practices](./07-security-best-practices.md)** - Security implementation
4. **[MCP Browser Sign-in](./14-mcp-browser-sign-in.md)** - The OAuth provider plugins in use

---

> 💡 **Tip**: Better Auth handles password hashing, token generation, and security automatically. Focus on configuring the callbacks and email templates for your specific needs.
