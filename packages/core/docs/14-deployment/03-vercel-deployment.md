# Vercel Deployment

> **Experimental:** Deployment to Vercel is not part of the stable 1.0 surface and may change without a deprecation period.

## Introduction

Vercel is an experimental deployment target, offering **zero-configuration deployments** for Next.js applications with automatic HTTPS, global CDN, and instant rollbacks.

---

## Initial Setup

### 1. Create Vercel Account

```bash
# Sign up at https://vercel.com
# Can use GitHub account for easy integration
```

### 2. Install Vercel CLI

```bash
# Install globally
npm install -g vercel

# Or use with pnpm
pnpm add -g vercel

# Verify installation
vercel --version
```

### 3. Login to Vercel

```bash
# Login via CLI
vercel login

# Follow prompts to authenticate
```

### 4. Configure Project

```bash
# Add to .env
VERCEL_TEAM=your-team-slug
VERCEL_PROJECT=your-project-name  # Optional

# Find team slug: Vercel Dashboard → Settings → General
```

### 5. Connect as the Restricted Role

A project created with 0.1.0-beta.213 or later does not start in production, previews included, while `DATABASE_URL` is the owner of the database: every page answers `500` and the function log says why. Follow the [cutover runbook](../10-backend/03-rls-policies.md#runtime-role--cutover) and set `DATABASE_URL`, `DATABASE_SERVICE_URL` and `MIGRATE_DATABASE_URL` in the project. For a preview with sample data only, `NEXTSPARK_ALLOW_RLS_BYPASS=true` accepts the owner's URL.

### 6. Set the Client Address Source

Rate limits and audit logs use the client address Vercel sets. With `NEXTSPARK_CLIENT_IP_SOURCE` unset, core detects Vercel from the `VERCEL=1` variable Vercel sets and uses `vercel`, saying so once at startup. Setting `NEXTSPARK_CLIENT_IP_SOURCE=vercel` in the production and preview environments makes it explicit; set another source only when something you trust sits in front of Vercel, such as `cloudflare`. See [Client Address](./10-client-address.md).

---

## Deploying with the Vercel CLI

### First Deployment

> Staging uses `vercel deploy --target=staging`, which needs a Vercel environment named `staging` (custom environments need a paid plan). Without it, deploy staging as a preview with `vercel`.

```bash
# Deploy to staging (first time)
vercel deploy --target=staging

# The CLI will prompt to:
# 1. Set up and link project
# 2. Select team/scope
# 3. Link to existing project or create new
# 4. Deploy (set environment variables first with `vercel env add` or the dashboard)
```

### Subsequent Deployments

```bash
# Deploy to staging
vercel deploy --target=staging

# Deploy to production
vercel --prod

```

---

## Project Linking

### Automatic Linking

The Vercel CLI handles project linking on the first deploy:

```bash
# First run creates .vercel directory
vercel deploy --target=staging

# Creates:
.vercel/
├── project.json      # Project configuration
└── README.txt        # Vercel CLI info
```

### Manual Linking

```bash
# Link to existing project
vercel link

# Create new project
vercel --yes
```

---

## Domain Configuration

### Adding Custom Domain

```bash
# 1. Go to Vercel Dashboard
# 2. Project → Settings → Domains
# 3. Add domain (e.g., app.yourdomain.com)
# 4. Configure DNS with your provider

# DNS Configuration (example)
Type: CNAME
Name: app
Value: cname.vercel-dns.com
```

### Environment-Specific Domains

```bash
# Production
app.yourdomain.com → Production environment

# Staging
stg-app.yourdomain.com → Preview environment (staging)

# Automatic preview URLs
your-project-git-branch-team.vercel.app
```

---

## Build Configuration

### Vercel Settings

```json
// vercel.json (optional customization)
{
  "buildCommand": "pnpm build",
  "installCommand": "pnpm install",
  "framework": "nextjs",
  "regions": ["iad1"]  // US East (optional)
}
```

### Build Settings in Dashboard

```bash
# Project Settings → General
Framework Preset: Next.js
Root Directory: ./
Build Command: pnpm build
Install Command: pnpm install
Output Directory: .next
Node Version: 22.x
```

### The Project's API Directory

Vercel treats a root `api/` directory as a directory of its own functions, also in a Next.js project with a custom Build Command. A project that keeps its Route Handlers in the default `api/` gets each file built twice: once by `next build`, through the generated route under `src/app/api/`, and once more as a separate function. Builds take much longer (the time grows with the number of files), and the deployment carries functions the application does not use.

It can also take the whole site down. To build those functions Vercel installs the dependencies a second time, after `next build` has recorded which files each function needs. In one project that left the deployment marked as ready, with every URL answering `500`, static files included:

```text
MIDDLEWARE_INVOCATION_FAILED
Cannot find module 'next/setup-node-env'
Require stack:
- /var/task/web/___next_launcher.cjs
```

Any other directory name avoids it. A project created from `0.1.0-beta.213` on already sets `apiDir: 'routes'`. An older one keeps `api/` until you move it. Vercel only looks at the `api/` directory at the root of the project. While the routes stay in `api/`, `nextspark prepare` logs `NS_HOST_VERCEL_API_DIR` on Vercel builds.

To move the directory:

1. Set `apiDir` in `nextspark.config.ts`:

   ```ts
   export default defineConfig({
     apiDir: 'routes', // or 'server/api'
   })
   ```

2. Move the files, for example with `git mv api routes`.
3. Replace the imports of the old location (`@/api/` becomes `@/routes/`).
4. Run `pnpm nextspark prepare`. A route file left in `api/` stops it with `NS_HOST_API_DIR_LEFTOVER`. A helper that is not a route does not stop it, but Vercel keeps building it while it stays in `api/`, so move those too. With the AI workflow installed, add `routes/**/*` to `allowedPaths` in `.claude/config/context.json`.
5. Restart `nextspark dev` if it was running.

The URLs do not change: the directory is still served at `/api/<path>`. `apiDir` is a relative path inside the project with segments of letters, digits, `-` and `_`. It cannot be, or live under, a root directory with another use (`app`, `public`, `node_modules`, `templates`, `lib` and the like), or `api/` itself.

The other options of `vercel.json` do not solve this:

| Option | Why not |
| --- | --- |
| `builds` with `@vercel/next` | It turns the detection off, but Vercel recommends against the property, it cannot be combined with `functions`, and nothing guarantees that your Build Command still runs, so a deployment could skip a step such as its migrations. |
| `.vercelignore` with `api/` | It removes the files the generated routes under `src/app/api/` import, so the build fails. |
| `functions` and `excludeFiles` | They configure a function that was already detected. `excludeFiles` leaves files out of its bundle. No option takes a path out of the detection. |

---

## Upstash Redis from Vercel's Marketplace

On Vercel every function instance is a process of its own, so a rate limit counted in memory is counted per
instance: with ten instances a limit of 100 lets 1000 through. Core counts its limits in Redis when
`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are both set, and every instance then shares the count.
This matters most for the per-credential limit of API keys and MCP connections (tier `credential`, 1000 charges
a minute).

**The variables Vercel creates are not the ones core reads.** An Upstash Redis database created from Vercel's
Marketplace and connected to the project adds these variables:

```bash
KV_REST_API_URL
KV_REST_API_TOKEN
KV_REST_API_READ_ONLY_TOKEN
KV_URL
REDIS_URL
```

Core reads none of them. With only these set, the limits stay per instance, and nothing in the logs says so.
Add the two names core reads, with the values of the first two:

| Add | With the value of |
| --- | --- |
| `UPSTASH_REDIS_REST_URL` | `KV_REST_API_URL` |
| `UPSTASH_REDIS_REST_TOKEN` | `KV_REST_API_TOKEN` (not the read-only token: the limiter writes) |

```bash
# In Project Settings → Environment Variables, or with the CLI (it asks for the value)
vercel env add UPSTASH_REDIS_REST_URL production
vercel env add UPSTASH_REDIS_REST_TOKEN production
```

Variables apply to new deployments: deploy again afterwards. Add them to the Preview scope too if preview
deployments should share their limits. Keep the token out of the repository.

To check that Redis is in use, send a few requests and look for keys with the prefix `ratelimit:` in the database
(its data browser, or its REST API). The full check of the per-credential limit is in
[Verifying the shared rate limit with Redis](../12-testing/12-shared-rate-limit-verification.md), with a sizing
figure: about 4 Redis commands for each per-credential check, and every per-address tier is counted in the same
database, so compare the expected traffic with the command quota of the plan.

---

## Deployment Scopes

### Production vs Preview

```typescript
const DEPLOYMENT_SCOPES = {
  production: {
    command: 'vercel --prod',
    environment: 'production',
    domain: 'app.yourdomain.com',
    variables: 'Production scope',
  },
  
  staging: {
    command: 'vercel deploy --target=staging',
    environment: 'staging (a Vercel custom environment; without it, deploy staging as a preview with vercel)',
    domain: 'stg-app.yourdomain.com',
    variables: 'Preview scope',
  },
}
```

---

## Monitoring Deployments

### Vercel Dashboard

```bash
# View deployments
1. Go to project in Vercel Dashboard
2. Deployments tab
3. See status, logs, and details

# Deployment states:
- Building  → In progress
- Ready     → Successful
- Error     → Failed (check logs)
```

### CLI Monitoring

```bash
# List deployments
vercel ls

# View deployment logs
vercel logs [deployment-url]

# Inspect deployment
vercel inspect [deployment-url]
```

---

## Troubleshooting

### Build Failures

```bash
# Check build logs in Vercel Dashboard
# Common issues:

# 1. Missing environment variables
Solution: Ensure all required vars are set
Check: Project Settings → Environment Variables

# 2. Build errors
Solution: Test build locally first
pnpm build

# 3. Node version mismatch
Solution: Set Node version in Project Settings
Recommended: 22.x

# 4. Out of memory
Solution: Contact Vercel support or optimize build
```

### Deployment Errors

```bash
# Domain not resolving
Solution: Check DNS configuration
Wait: DNS propagation can take 24-48 hours

# Environment variables not applied
Solution: Redeploy after variable changes
vercel deploy --target=staging

# Preview deployment not working
Solution: Check branch name matches Git branch
Ensure branch is pushed to GitHub
```

---

## Manual Deployment (Alternative)

### Using Vercel CLI Directly

```bash
# Deploy to preview
vercel

# Deploy to production
vercel --prod

# Deploy with specific environment
vercel --env VARIABLE=value --prod
```

### GitHub Integration

```bash
# 1. Connect repository in Vercel Dashboard
# 2. Configure automatic deployments:
#    - main branch → Production
#    - staging branch → Preview (staging)
#    - feature branches → Preview

# 3. Push to GitHub triggers automatic deployment
git push origin main  # Auto-deploys to production
```

---

## Quick Reference

### Commands

```bash
# Deploy
vercel deploy --target=staging     # Deploy staging
vercel --prod        # Deploy production

# Vercel CLI
vercel                           # Deploy preview
vercel --prod                    # Deploy production
vercel login                     # Login
vercel link                      # Link project
vercel env ls                    # List variables
vercel logs                      # View logs
vercel rollback                  # Rollback deployment
```

### Dashboard URLs

```bash
# Main dashboard
https://vercel.com/dashboard

# Project settings
https://vercel.com/[team]/[project]/settings

# Deployments
https://vercel.com/[team]/[project]/deployments

# Environment variables
https://vercel.com/[team]/[project]/settings/environment-variables
```

---

**Last Updated:** 2025-11-20  
**Version:** 1.0.0  
**Status:** In Development  
**Platform:** Vercel
