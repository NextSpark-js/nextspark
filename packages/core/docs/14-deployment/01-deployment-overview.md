# Deployment Overview

## Introduction

> **Experimental:** Deployment to Vercel is not part of the stable 1.0 surface and may change without a deprecation period. `next start` is the stable way to run a project, also behind a TLS reverse proxy with the settings in [Client address](./10-client-address.md). A Linux CI job (`standalone` in *Generated projects*, see [Self-hosting on Node](#self-hosting-on-node)) checks standalone output (`output: 'standalone'`). It becomes stable for 1.0 once that job passes on `main` before the release candidate; until the [Support matrix](../22-stability-and-support/02-support-matrix.md) says so, treat it as experimental.

This page describes deploying to **Vercel** (experimental) with an automated deployment script that handles environment configuration, variable management, and deployment in a single command.

**Current Status:** ⚠️ Deployment infrastructure is functional but actively being improved. This documentation covers the current working setup.

---

## Deployment Strategy

### Vercel-First Approach

```typescript
const DEPLOYMENT_STRATEGY = {
  platform: 'Vercel',
  automation: 'Vercel CLI (vercel, vercel --prod)',
  environments: {
    production: 'main branch → app.yourdomain.com',
    staging: 'staging branch → stg-app.yourdomain.com',
  },
  features: [
    'Automatic environment variable merging',
    'Project linking and domain configuration',
    'Environment-specific deployments',
    'Instant rollbacks via Vercel dashboard',
  ],
}
```

---

## Quick Start

### First Time Setup

```bash
# 1. Configure Vercel project in .env
VERCEL_TEAM=your-team-slug
VERCEL_PROJECT=your-project-name  # Optional: defaults to theme name

# 2. Create staging environment overrides
cat > .env.staging <<EOF
BETTER_AUTH_URL=https://stg-app.yourdomain.com
NEXT_PUBLIC_APP_URL=https://stg-app.yourdomain.com
EOF

# 3. Login to Vercel
vercel login

# 4. Deploy to staging
vercel deploy --target=staging
```

> Staging uses `vercel deploy --target=staging`, which needs a Vercel environment named `staging` (custom environments need a paid plan). Without it, deploy staging as a preview with `vercel`.

### Subsequent Deployments

```bash
# Deploy to staging (preview environment)
vercel deploy --target=staging

# Deploy to production
vercel --prod

# Environment variables live in the Vercel project: set them with
# `vercel env add` or in the dashboard before deploying
```

---

## Architecture

### Single Project + Multiple Environments

**Recommended setup** uses one Vercel project with two environments:

```text
Vercel Project: your-app
├── Production Environment
│   ├── Domain: app.yourdomain.com
│   ├── Branch: main (auto-deploy)
│   └── Variables: production scope
│
└── Preview Environment (Staging)
    ├── Domain: stg-app.yourdomain.com
    ├── Branch: staging (auto-deploy)
    └── Variables: preview scope
```

**Benefits:**
- ✅ Single project to manage
- ✅ Unified deployment history
- ✅ Easy promotion from staging → production
- ✅ Cost-effective
- ✅ Native Vercel environment separation

---

## Background jobs: external cron or a worker process

Scheduled Actions run from an external cron that calls the cron endpoint; that is the path on Vercel and other serverless hosts. On a host that keeps processes running (a VM, a container, a self-hosted deploy) you can instead run the optional pg-boss worker, `nextspark worker`, **as a second process next to the app**, with the same image and environment variables. Deploy and restart it together with the app. See [Worker (pg-boss)](../27-scheduled-actions/07-worker.md) for when to choose each.

---

## Deployment Helper Script

### What It Does

A generated project deploys with the Vercel CLI (`vercel`, `vercel --prod`) and keeps its environment variables in the Vercel project (`vercel env add` or the dashboard). The NextSpark repository also has a helper, `packages/core/scripts/deploy/vercel-deploy.mjs`, that only runs inside the monorepo checkout. It:

1. **Merges environment variables** from multiple sources:
   - `.env` (base configuration)
   - Plugin `.env` files
   - `.env.staging` or `.env.prod` (environment-specific)

2. **Normalizes values**:
   - Removes extra quotes
   - Cleans whitespace and newlines
   - Sanitizes debug variables (sets to `false`)

3. **Validates configuration**:
   - Checks critical variables
   - Shows diff of changes before upload

4. **Deploys to Vercel**:
   - Links project if first time
   - Uploads environment variables
   - Triggers deployment

---

## Pre-Deployment Checklist

### Before First Deployment

```typescript
const PRE_DEPLOYMENT_CHECKLIST = {
  required: [
    '✅ Code pushed to GitHub',
    '✅ Vercel account created',
    '✅ Database configured (Supabase)',
    '✅ VERCEL_TEAM and VERCEL_PROJECT in .env',
    '✅ Production URLs configured in .env.prod',
    '✅ Email service configured (Resend)',
    '✅ NEXTSPARK_CLIENT_IP_SOURCE set for the platform (see 10-client-address.md)',
  ],
  
  recommended: [
    '✅ Test locally with production build',
    '✅ Run migrations on database',
    '✅ Review environment variables',
    '✅ Set up custom domains in Vercel',
  ],
}
```

### Before Each Deployment

```bash
# 1. Test locally
pnpm build
pnpm --dir apps/dev exec next start -p 3010

# 2. Run migrations if needed
pnpm db:migrate

# 3. Review changes
git diff main

# 4. Deploy to staging first
vercel deploy --target=staging

# 5. Test staging environment
# Visit https://stg-app.yourdomain.com

# 6. Deploy to production
vercel --prod
```

---

## Environment Variables

### Critical Variables

```bash
# App URLs (must match Vercel domains)
BETTER_AUTH_URL=https://app.yourdomain.com
NEXT_PUBLIC_APP_URL=https://app.yourdomain.com

# Database
DATABASE_URL=postgresql://...

# Authentication
BETTER_AUTH_SECRET=your-secret-key

# Email (Resend)
RESEND_API_KEY=re_...
EMAIL_FROM=noreply@yourdomain.com

# Vercel deployment
VERCEL_TEAM=your-team-slug
VERCEL_PROJECT=your-project-name
```

**See:** [Environment Configuration](./02-environment-configuration.md) for complete list.

Optional features have variables of their own. The MCP endpoint is off in production unless `MCP_ENABLED=true`.
Rate limits are shared between instances only with `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` both
set. A project that turns on MCP browser sign-in (`features.mcpOAuth`) follows the checklist in
[MCP Browser Sign-In Deployment](./12-mcp-browser-sign-in.md): the framework does not check those items at start.

---

## Deployment Workflow

### Staging Deployment

```bash
# 1. Create/checkout staging branch
git checkout -b staging
# or
git checkout staging

# 2. Make changes and commit
git add .
git commit -m "Feature: new functionality"

# 3. Push to GitHub
git push origin staging

# 4. Deploy to staging
vercel deploy --target=staging

# 5. Test staging environment
# https://stg-app.yourdomain.com

# 6. If successful, merge to main
git checkout main
git merge staging
git push origin main
```

### Production Deployment

```bash
# Option 1: Manual deployment
vercel --prod

# Option 2: Automatic via GitHub
# Push to main branch triggers auto-deploy

# Option 3: Promote from Vercel dashboard
# Vercel UI → Deployments → Promote to Production
```

---

## Self-hosting on Node

A generated project does not need Vercel. Two ways of running it on your own machine or container were checked on `0.1.0-beta.193` (a new `starter` project: `next start` with and without Cache Components, standalone with Cache Components).

**`nextspark build` and `next start`** (the project directory must stay in place):

```bash
pnpm build        # nextspark build: generates src/app and the registries, then next build
pnpm start        # next start
```

**Standalone output** (a directory you copy without the project). Add `output: 'standalone'` to `next.config.mjs`, build, and copy three things:

```bash
pnpm build
mkdir -p deploy/.next
cp -R .next/standalone/. deploy/
cp -R .next/static deploy/.next/static
cp -R public deploy/public
cd deploy && PORT=3000 HOSTNAME=0.0.0.0 node server.js
```

With the project directory moved out of the way, `/`, `/login`, `/api/health` and the static assets answered from `deploy/` alone.

At startup the server runs core's `register()` from `src/instrumentation.ts`: it logs `[Instrumentation] Initializing scheduled actions system...`, starts the scheduled actions, and in production exits with code 1 when the session secret is a placeholder, is shorter than 32 characters, or is not set. The secret is the one Better Auth signs sessions with: the first `<version>:<secret>` entry of `BETTER_AUTH_SECRETS`, else `BETTER_AUTH_SECRET`, else `AUTH_SECRET`. The log line names the variables, never the value. Look for that line in the server's output. Next.js builds the instrumentation hook only from beside the app directory, here `src/` next to `src/app`. A project created before `0.1.0-beta.199` has `instrumentation.ts` at the project root, which a standalone build leaves out and a webpack build never builds, so none of this ran. `nextspark prepare` (which `pnpm build` runs) moves an unchanged core template to `src/instrumentation.ts`; a file of your own gets the `NS_INSTRUMENTATION_NOT_LOADED` warning with the `git mv` to run.

**Checked by CI.** The `standalone` job of the *Generated projects* workflow (Ubuntu 24.04, Node 24, PostgreSQL 16) runs `scripts/deploy/verify-standalone.sh` on every push to `main` and on pull requests that touch the packages. It creates a starter from the packed packages, migrates a database, builds with `output: 'standalone'`, copies the output to a directory with no checkout and starts `node server.js` there. It then checks health, public pages, static assets, sign-in by one-time code (against a local stand-in for Resend), protected pages with the session, a write, the write-origin rules and sign-out, first with the server alone and then behind a Node TLS proxy that sends `X-Forwarded-Proto: https`. It also checks that the server prints the `[Instrumentation]` startup line, and that `node server.js` with a weak `BETTER_AUTH_SECRET` exits non-zero. Behind the proxy it also checks that a redirect is an `https` URL, that the session cookies are `Secure`, and that a wrong-scheme `Origin` or a forged `X-Forwarded-Host` is refused. The script runs on a developer machine too: it needs `pnpm install` in the repository, PostgreSQL reachable through the `PG*` variables, `openssl` and `curl`; `--help` lists the options.

- Next copies the `.env` (and `.env.production`) it loaded into `.next/standalone`. Keep that file out of an image or archive you share, and give the server its configuration as environment variables.
- `DATABASE_URL`, `BETTER_AUTH_SECRET` and the rest of the project's variables are read when the server starts; export them where `node server.js` runs (the check above ran with the project's `.env` values exported in the shell and the copied `.env` removed). Without any of `BETTER_AUTH_SECRETS`, `BETTER_AUTH_SECRET` or `AUTH_SECRET` in the server's environment, the server stops at startup with `[auth-readiness] BETTER_AUTH_SECRET_MISSING`.
- A production server connects to PostgreSQL over SSL. Against a database without SSL (a local container, for one) `/api/health` answers 503 with `The server does not support SSL connections` until you add `sslmode=disable` to the connection string.
- Run `pnpm db:migrate` from the project (or any checkout with the same `migrations/`) before starting a new database; the standalone directory does not migrate.
- **Media uploads need a storage provider.** A production server does not write uploads to `public/` (Next serves `public/` from what it indexed at startup, so the file would answer 404 until a restart, and a container's disk is lost on redeploy). Set `STORAGE_DRIVER`: `s3` for any S3-compatible service (AWS S3, R2, MinIO, B2, Spaces), `local` for a directory on a persistent volume of a single server, or `vercel-blob` (`BLOB_READ_WRITE_TOKEN`, also used when `STORAGE_DRIVER` is unset). Without a driver `POST /api/v1/media/upload` answers `503` with code `STORAGE_NOT_CONFIGURED` and the media library shows that message. See `21-media-library/05-configuration.md`.

### Test a production build locally

To run `pnpm build` and `pnpm start` on your machine against a local PostgreSQL:

1. Set `DATABASE_URL` in `.env` with `?sslmode=disable`. A production server requires SSL unless `sslmode=disable` is explicit; a local PostgreSQL without SSL needs it. While that URL is the owner of the database, also set `NEXTSPARK_ALLOW_RLS_BYPASS=true`: a new project [does not start in production](../10-backend/03-rls-policies.md#a-production-server-that-does-not-start) without it.
2. Make a sign-in provider available. Unless you entered a provider's credentials in the wizard, a new project has none that works in production (the one-time-code email only prints to the console, which is development-only), so `pnpm build` stops with `Production auth readiness failed` until you either set `RESEND_API_KEY` and `EMAIL_FROM` (and/or `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`) in `.env`, or declare that your host injects them at runtime with `NEXTSPARK_AUTH_RUNTIME_ONLY=email,google`.
3. Set `NEXT_PUBLIC_APP_URL="http://localhost:3000"` before `pnpm build`. Next.js inlines public variables at build time, so if the port of `pnpm start` differs, update the variable and build again.
4. Build and start on the same URL:

   ```bash
   NEXTSPARK_AUTH_RUNTIME_ONLY=email,google pnpm build && PORT=3000 pnpm start
   ```

With `NEXTSPARK_AUTH_RUNTIME_ONLY` and no credentials the pages render but sign-in answers `503 AUTH_METHOD_UNAVAILABLE`; to sign in on a production build, set a real Resend key or Google credentials. `pnpm dev` is the mode that prints one-time codes to the server log.

---

## Troubleshooting

### Common Issues

```typescript
// Project not linked
// Solution: Run vercel link
// Follow prompts to link project

// Environment variables not updating
// Solution: Update them with `vercel env add` or in the dashboard, then redeploy
vercel deploy --target=staging

// Domain not working
// Solution: Check domain configuration in Vercel dashboard
// Settings → Domains → Add/Configure domain

// Build fails
// Solution: Check Vercel build logs
// Deployments → Click failed deployment → Logs
```

---

## Quick Reference

### Commands

```bash
# Deployment
vercel deploy --target=staging     # Deploy to staging
vercel --prod        # Deploy to production

# Vercel CLI (manual)
vercel login                     # Login to Vercel
vercel --prod                    # Deploy to production
vercel rollback                  # Rollback deployment

# Database
pnpm db:migrate                  # Run migrations
# Inspect the affected production schema with read-only queries in the database console
```

### Environment Files

```bash
.env              # Base configuration (development)
.env.staging      # Staging overrides (DO NOT commit)
.env.prod         # Production overrides (DO NOT commit)
.env.example      # Template (safe to commit)
```

---

## Next Steps

This deployment section covers:

1. **[Deployment Overview](./01-deployment-overview.md)** (this document) - Strategy and workflow
2. **[Environment Configuration](./02-environment-configuration.md)** - Environment variables
3. **[Vercel Deployment](./03-vercel-deployment.md)** - Detailed Vercel setup
4. **[CI/CD Pipeline](./04-ci-cd-pipeline.md)** - Automated deployments
5. **[Database Migrations](./05-database-migrations-production.md)** - Production migrations
6. **[Monitoring](./06-monitoring.md)** - Monitoring and analytics
7. **[Logging](./07-logging.md)** - Logging strategy
8. **[Rollback Procedures](./08-rollback-procedures.md)** - Rollback and recovery
9. **[Disaster Recovery](./09-disaster-recovery.md)** - Backup and recovery
10. **[Client Address](./10-client-address.md)** - The client address behind a proxy or a platform
11. **[Public Demo Instance](./11-demo-instance.md)** - Running a throwaway demo
12. **[MCP Browser Sign-In Deployment](./12-mcp-browser-sign-in.md)** - Checklist for the opt-in OAuth sign-in of the MCP endpoint

**Additional Resources:**
- [Environment Configuration](./02-environment-configuration.md) - Every variable a deployment needs
- [Vercel Documentation](https://vercel.com/docs) - Official Vercel docs

---

**Last Updated:** 2025-11-20  
**Version:** 1.0.0  
**Status:** In Development  
**Platform:** Vercel
