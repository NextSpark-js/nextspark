---
name: nextspark-auth
description: "Covers authentication in NextSpark (Better Auth): sign-in methods, registration modes, sessions on server and client, protected pages, auth emails, OAuth providers and API keys. Use when asked about login, sign up, passwords, magic link, Google or GitHub sign-in, sessions or API keys."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark auth

Better Auth is already configured: login, signup, verification, password reset and invitation pages, the `/api/auth/*` routes, sessions, teams and API keys exist. Change configuration; do not install an auth library, create an auth instance or write login routes.

## Rules

- The default sign-in is passwordless (emailed code, plus Google). There is no password field or `/signup` page unless `auth.methods` includes `'email-password'`.
- Credentials go in environment variables, never in `config/app.config.ts` (it is bundled for the browser).
- `/dashboard`, `/settings`, `/profile` and `/update-password` require a session; `/superadmin`, `/admin` and `/devtools` require a role. Other pages and all of `/api` are open unless you protect them.
- Check the session where the data is read, not only by hiding UI.

## Configuration

`auth` in `config/app.config.ts`:

```ts
auth: {
  methods: ['email-otp', 'google'],     // also 'magic-link', 'email-password', 'github', 'microsoft', 'apple'
  registration: { mode: 'open' },
  providers: { google: { enabled: true } },
  // session: { expiresIn: 60 * 60 * 24 * 30 },
  // otp: { expiresIn: 600, otpLength: 6 },
},
```

The first email method in `methods` is the form shown first. Lists replace the default, so write all you want.

| `registration.mode` | Who can create an account |
| --- | --- |
| `open` | anyone |
| `domain-open` | emails of `allowedDomains`, any method |
| `domain-restricted` | Google accounts of `allowedDomains` only |
| `invitation-only` | invited addresses (the first user bootstraps); needs a real email service |

Environment: `BETTER_AUTH_SECRET`, `NEXT_PUBLIC_APP_URL`, and per provider `<ID>_CLIENT_ID` / `<ID>_CLIENT_SECRET` (`GOOGLE_CLIENT_ID`, `GITHUB_CLIENT_ID`, ...). A social button appears once its credentials exist.

## Protect your own pages

For extra path prefixes, in the project's proxy file replace the re-export with:

```ts
import { createProxy } from '@nextsparkjs/core/proxy'

export const proxy = createProxy({ authenticatedPaths: ['/account'] })
```

Keep the `config` matcher that is already there.

## Session on the server

```tsx
import { Suspense } from 'react'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@nextsparkjs/core/lib/auth'

async function Account() {
  const session = await auth.api.getSession({
    headers: await headers(),
    query: { disableRefresh: true },
  })
  if (!session) redirect('/login')
  return <p>{session.user.email}</p>
}

export default function Page() {
  return (
    <Suspense>
      <Account />
    </Suspense>
  )
}
```

The `Suspense` boundary is needed: the app uses Cache Components, so reading `headers()` outside one fails the build. In Route Handlers use `authenticateRequest` (skill `nextspark-api`), which accepts sessions and API keys.

## Session on the client

```tsx
'use client'
import { useAuth } from '@nextsparkjs/core/hooks'

export function Greeting() {
  const { user, isLoading, signOut } = useAuth()
  if (isLoading || !user) return null
  return <button onClick={() => signOut()}>Sign out {user.email}</button>
}
```

Fixed texts like this one must go through the project's messages, in every locale it has.

## Emails

Without a provider key, emails are printed in the server log, including sign-in codes; in production, sign-in needs `RESEND_API_KEY` and `EMAIL_FROM`, or `EMAIL_PROVIDER=smtp` with `SMTP_HOST` (and `nodemailer`).

Override a template with a file in `emails/` named after it: `verify-email`, `reset-password`, `otp-verification`, `magic-link`, `team-invitation`. It default-exports `(data, locale) => Promise<{ subject, html }>`; `emails/verify-email.ts` is the example. Types: `@nextsparkjs/core/lib/email/types`.

## API keys

Users create them at `/dashboard/settings/api-keys`; they are sent as `Authorization: Bearer sk_...` or `x-api-key` to `/api/v1/*`, `/api/mcp` and project routes. Scopes are `<resource>:read|write|delete`; `*` is for superadmin and developer. Scopes of your own must be declared in `api.scopes`. A key can only hold what the user's team role allows: entity scopes follow the role's permissions, and any other scope can be given only to keys of a superadmin or developer. Never put a key in browser code.

## Development users

`pnpm db:seed` creates the users listed in `devKeyring` of `config/dev.config.ts`; password sign-in works for them outside production. `nextspark auth:otp <email>` prints the current sign-in code of an address.

## Check

1. Sign in and out with each method you enabled.
2. Open a protected page signed out: it redirects to `/login`.
3. For registration modes, try an address that must be refused.

Docs: [passwordless and methods](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/06-authentication/12-passwordless-preset.md), [registration modes](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/06-authentication/11-registration-modes.md), [API keys](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/06-authentication/04-api-keys.md).
