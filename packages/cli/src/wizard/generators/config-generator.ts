/**
 * Config Generator
 *
 * Generates and updates configuration files based on wizard responses.
 */

import crypto from 'crypto'
import fs from 'fs-extra'
import path from 'path'
import type { WizardConfig } from '../types.js'
import { authMethods } from '../auth-methods.js'
import { showWarning } from '../banner.js'

/**
 * Get the target themes directory in the user's project
 */
function getProjectRoot(): string {
  return path.resolve(process.cwd())
}

/**
 * Update authentication config in app.config.ts based on wizard responses.
 *
 * Updates:
 * - auth.registration.mode (open/domain-restricted/invitation-only/closed)
 * - auth.providers.google.enabled (true/false)
 * - auth.methods, when the answers are not the passwordless default (an email code, with or without Google)
 */
export async function updateAuthConfig(config: WizardConfig): Promise<void> {
  const appConfigPath = path.join(
    getProjectRoot(),
    'config',
    'app.config.ts'
  )

  if (!await fs.pathExists(appConfigPath)) {
    return
  }

  let content = await fs.readFile(appConfigPath, 'utf-8')

  // The login methods the answers ask for. The core default is the email code plus Google, so leave `methods` out for
  // that; any other answer is written, or a password or Google-only project would sign in with a code (#646)
  const methods = authMethods(config.auth)
  const isDefault = methods.join() === 'email-otp' || methods.join() === 'email-otp,google'

  // The crm and productivity templates have no auth block: say so instead of dropping the answers silently
  if (!/\n[ \t]*auth:\s*\{/.test(content)) {
    if (!isDefault || config.auth.registrationMode !== 'open') showWarning('config/app.config.ts of this template has no `auth` block, so the registration and sign-in answers were not applied: the project signs in with core\'s default (an email code, and Google when configured). Add an `auth` block as in the starter template to change it.')
    return
  }

  // Update registration mode
  content = content.replace(
    /(mode:\s*)'open'(\s*as\s*const)/,
    `$1'${config.auth.registrationMode}'$2`
  )

  // Update Google OAuth enabled
  content = content.replace(
    /(google:\s*{\s*enabled:\s*)(?:true|false)/s,
    `$1${config.auth.googleOAuth}`
  )

  if (!isDefault && methods.length > 0 && !/^\s*methods:/m.test(content)) {
    const list = `methods: [${methods.map((method) => `'${method}'`).join(', ')}],`
    content = /\/\/ methods: \['email-password', 'google'\],/.test(content)
      ? content.replace(/\/\/ methods: \['email-password', 'google'\],/, list)
      : content.replace(/(\n([ \t]*)auth:\s*\{)/, `$1\n$2  ${list}`)
  }

  // For domain-restricted mode, uncomment allowedDomains with user-provided values
  if (config.auth.registrationMode === 'domain-restricted') {
    const domains = config.auth.allowedDomains?.length
      ? config.auth.allowedDomains.map((d) => `'${d}'`).join(', ')
      : "'yourcompany.com'"
    content = content.replace(
      /\/\/\s*allowedDomains:\s*\['yourcompany\.com'\],\s*\/\/\s*Only for 'domain-restricted' mode/,
      `allowedDomains: [${domains}],`
    )
  }

  await fs.writeFile(appConfigPath, content, 'utf-8')
}

/**
 * Update dashboard UI config based on wizard responses
 */
export async function updateDashboardUIConfig(config: WizardConfig): Promise<void> {
  const dashboardConfigPath = path.join(
    getProjectRoot(),
    'config',
    'dashboard.config.ts'
  )

  if (!await fs.pathExists(dashboardConfigPath)) {
    return
  }

  let content = await fs.readFile(dashboardConfigPath, 'utf-8')

  // Update search enabled
  content = content.replace(
    /(search:\s*{[^}]*enabled:\s*)(?:true|false)/gs,
    `$1${config.dashboard.search}`
  )

  // Update theme toggle enabled
  content = content.replace(
    /(themeToggle:\s*{[^}]*enabled:\s*)(?:true|false)/gs,
    `$1${config.dashboard.themeToggle}`
  )

  // Update support enabled
  content = content.replace(
    /(support:\s*{[^}]*enabled:\s*)(?:true|false)/gs,
    `$1${config.dashboard.support}`
  )

  // Update quickCreate enabled
  content = content.replace(
    /(quickCreate:\s*{[^}]*enabled:\s*)(?:true|false)/gs,
    `$1${config.dashboard.quickCreate}`
  )

  // Update superadminAccess enabled (the key core reads, #676)
  content = content.replace(
    /(superadminAccess:\s*{[^}]*enabled:\s*)(?:true|false)/gs,
    `$1${config.dashboard.superadminAccess}`
  )

  // Update devtoolsAccess enabled
  content = content.replace(
    /(devtoolsAccess:\s*{[^}]*enabled:\s*)(?:true|false)/gs,
    `$1${config.dashboard.devtoolsAccess}`
  )

  // Update sidebar collapsed default
  content = content.replace(
    /(defaultCollapsed:\s*)(?:true|false)/g,
    `$1${config.dashboard.sidebarCollapsed}`
  )

  await fs.writeFile(dashboardConfigPath, content, 'utf-8')
}

/**
 * Update dev tools config based on wizard responses
 */
export async function updateDevToolsConfig(config: WizardConfig): Promise<void> {
  const devConfigPath = path.join(
    getProjectRoot(),
    'config',
    'dev.config.ts'
  )

  if (!await fs.pathExists(devConfigPath)) {
    return
  }

  let content = await fs.readFile(devConfigPath, 'utf-8')

  // Update dev keyring enabled
  content = content.replace(
    /(devKeyring:\s*{[^}]*enabled:\s*)(?:true|false)/gs,
    `$1${config.dev.devKeyring}`
  )

  await fs.writeFile(devConfigPath, content, 'utf-8')
}

/**
 * Generate permissions config based on team roles
 */
export async function updatePermissionsConfig(config: WizardConfig): Promise<void> {
  const permissionsConfigPath = path.join(
    getProjectRoot(),
    'config',
    'permissions.config.ts'
  )

  if (!await fs.pathExists(permissionsConfigPath)) {
    return
  }

  let content = await fs.readFile(permissionsConfigPath, 'utf-8')

  // Update role arrays in permissions based on selected roles
  const availableRoles = config.teamRoles

  // Build regex pattern to match role arrays
  // This updates roles: ['owner', 'admin', 'member', 'viewer'] patterns
  const roleArrayPattern = /roles:\s*\[(.*?)\]/g

  content = content.replace(roleArrayPattern, (match, rolesStr) => {
    // Parse current roles
    const currentRoles = rolesStr
      .split(',')
      .map((r: string) => r.trim().replace(/['"]/g, ''))
      .filter((r: string) => r.length > 0)

    // Filter to only include available roles
    const filteredRoles = currentRoles.filter((r: string) => availableRoles.includes(r))

    // If no roles remain, keep at least owner
    if (filteredRoles.length === 0) {
      filteredRoles.push('owner')
    }

    return `roles: [${filteredRoles.map((r: string) => `'${r}'`).join(', ')}]`
  })

  await fs.writeFile(permissionsConfigPath, content, 'utf-8')
}

/**
 * Uncomment entity permissions based on content feature selection
 * The starter template has pages/posts permissions commented out with markers
 */
export async function updateEntityPermissions(config: WizardConfig): Promise<void> {
  const permissionsConfigPath = path.join(
    getProjectRoot(),
    'config',
    'permissions.config.ts'
  )

  if (!await fs.pathExists(permissionsConfigPath)) {
    return
  }

  let content = await fs.readFile(permissionsConfigPath, 'utf-8')

  // Uncomment pages permissions if pages feature is enabled
  if (config.contentFeatures.pages) {
    content = uncommentPermissionBlock(content, 'PAGES')
  }

  // Uncomment posts permissions if blog feature is enabled
  if (config.contentFeatures.blog) {
    content = uncommentPermissionBlock(content, 'POSTS')
  }

  // A template without the entity's permissions (blog, productivity, crm) gets them with the entity (#603)
  if (config.contentFeatures.pages) {
    content = addEntityPermissions(content, 'pages', config.teamRoles)
  }
  if (config.contentFeatures.blog) {
    content = addEntityPermissions(content, 'posts', config.teamRoles)
  }

  await fs.writeFile(permissionsConfigPath, content, 'utf-8')
}

export const ALL_ROLES = ['owner', 'admin', 'member', 'viewer']

/** The permissions of the entities the content features add, as the starter template has them (roles before the project's are filtered in). */
export interface EntityPermissionEntry { action: string; roles: string[]; dangerous?: boolean }

const FEATURE_ENTITY_PERMISSIONS: Record<string, EntityPermissionEntry[]> = {
  pages: [
    { action: 'create', roles: ['owner', 'admin'] },
    { action: 'read', roles: ALL_ROLES },
    { action: 'list', roles: ALL_ROLES },
    { action: 'update', roles: ['owner', 'admin'] },
    { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    { action: 'publish', roles: ['owner', 'admin'] },
  ],
  posts: [
    { action: 'create', roles: ['owner', 'admin', 'member'] },
    { action: 'read', roles: ALL_ROLES },
    { action: 'list', roles: ALL_ROLES },
    { action: 'update', roles: ['owner', 'admin', 'member'] },
    { action: 'delete', roles: ['owner', 'admin'], dangerous: true },
    { action: 'publish', roles: ['owner', 'admin'] },
  ],
}

/**
 * `content` with the text of comments and strings blanked out (same length, same line breaks), so a search sees only code.
 * A string that is a property key (`'pages': [`, `"pages": [`) is kept: it names the entry the way a bare key does (#652).
 */
function codeOnly(content: string): string {
  let out = ''
  for (let i = 0; i < content.length; ) {
    const quote = content[i]
    const two = content.slice(i, i + 2)
    let end = -1
    if (two === '//') {
      end = content.indexOf('\n', i)
      if (end === -1) end = content.length
    } else if (two === '/*') {
      end = content.indexOf('*/', i + 2)
      end = end === -1 ? content.length : end + 2
    } else if (quote === "'" || quote === '"' || quote === '`') {
      end = i + 1
      while (end < content.length && content[end] !== quote) end += content[end] === '\\' ? 2 : 1
      end = Math.min(end + 1, content.length)
      if (/^\s*:/.test(content.slice(end))) {
        out += content.slice(i, end)
        i = end
        continue
      }
    }
    if (end === -1) {
      out += content[i++]
    } else {
      out += content.slice(i, end).replace(/[^\n]/g, ' ')
      i = end
    }
  }
  return out
}

/** A property named `key` whose value starts with `open`: the key bare or quoted, then a colon (#652). */
function keyedBy(key: string, open: string): RegExp {
  return new RegExp(`(?:\\b${key}\\b|(['"\`])${key}\\1)\\s*:\\s*${open}`)
}

/**
 * Add the permissions of a content feature's entity to `entities` in the project's permissions config, for the roles the
 * project has (`teamRoles`; at least `owner`), unless the config already has an entry for it. The block goes right after
 * the `{` of `entities`, so it lands inside the object however the file is formatted; a config with no `entities` object
 * stops the wizard with a message instead of getting a file that does not compile (#610).
 */
export function addEntityPermissions(
  content: string,
  slug: string,
  teamRoles: string[],
  entries: EntityPermissionEntry[] = FEATURE_ENTITY_PERMISSIONS[slug],
  origin = `${slug} content feature`
): string {
  const code = codeOnly(content)
  if (keyedBy(slug, '\\[').test(code)) return content
  const open = code.match(keyedBy('entities', '\\{'))
  if (!open) {
    throw new Error(
      `config/permissions.config.ts has no \`entities: {\` object to add the ${slug} permissions to. Add them by hand, as in the starter template, or run the wizard without the ${slug} content feature.`
    )
  }
  const indent = (code.slice(code.lastIndexOf('\n', open.index!) + 1, open.index!).match(/^\s*/) ?? [''])[0] + '  '
  const roles = (list: string[]) => {
    const kept = list.filter(role => teamRoles.includes(role))
    return `[${(kept.length ? kept : ['owner']).map(role => `'${role}'`).join(', ')}]`
  }
  const lines = entries.map(
    ({ action, roles: list, dangerous }) => `${indent}  { action: '${action}', roles: ${roles(list)}${dangerous ? ', dangerous: true' : ''} },`
  )
  const key = /^[A-Za-z_$][\w$]*$/.test(slug) ? slug : `'${slug}'`
  const block = ['', `${indent}// ${slug.toUpperCase()} (added with the ${origin})`, `${indent}${key}: [`, ...lines, `${indent}],`, ''].join('\n')
  const at = open.index! + open[0].length
  return content.slice(0, at) + block + content.slice(at)
}

/**
 * Take the permissions of an entity out of `entities` in the project's permissions config: its list and the comment
 * lines right above it, and no more. Content that has no such entry comes back as it was.
 */
export function removeEntityPermissions(content: string, slug: string): string {
  const code = codeOnly(content)
  const found = code.match(keyedBy(slug, '\\['))
  if (!found) return content
  let depth = 0
  let end = found.index! + found[0].length - 1
  for (; end < code.length; end++) {
    if (code[end] === '[') depth++
    else if (code[end] === ']' && --depth === 0) break
  }
  if (depth !== 0) return content
  const lines = content.split('\n')
  const startLine = content.slice(0, found.index!).split('\n').length - 1
  const endLine = content.slice(0, end).split('\n').length - 1
  // only a list that has its lines to itself is taken out whole
  if (!new RegExp(`^\\s*(?:${slug}|'${slug}'|"${slug}")\\s*:\\s*\\[\\s*$`).test(lines[startLine]) || !/^\s*\]\s*,?\s*$/.test(lines[endLine])) return content
  let first = startLine
  while (first > 0 && lines[first - 1].trim().startsWith('//')) first--
  let count = endLine - first + 1
  if (lines[first + count]?.trim() === '' && lines[first - 1]?.trim() === '') count++
  lines.splice(first, count)
  return lines.join('\n')
}

/**
 * Uncomment a permission block by its marker name
 * Removes the // comments and the marker lines
 */
function uncommentPermissionBlock(content: string, markerName: string): string {
  const startMarker = `// __${markerName}_PERMISSIONS_START__`
  const endMarker = `// __${markerName}_PERMISSIONS_END__`

  const startIndex = content.indexOf(startMarker)
  const endIndex = content.indexOf(endMarker)

  if (startIndex === -1 || endIndex === -1) {
    return content
  }

  // Extract the block between markers
  const beforeBlock = content.slice(0, startIndex)
  const block = content.slice(startIndex + startMarker.length, endIndex)
  const afterBlock = content.slice(endIndex + endMarker.length)

  // Uncomment the block by removing leading "// " from each line
  const uncommentedBlock = block
    .split('\n')
    .map(line => {
      // Remove "    // " at the start of entity permission lines
      if (line.match(/^\s*\/\/\s+/)) {
        return line.replace(/^(\s*)\/\/\s*/, '$1')
      }
      return line
    })
    .join('\n')

  return beforeBlock + uncommentedBlock + afterBlock
}

/**
 * Update dashboard config with feature flags
 */
export async function updateDashboardConfig(config: WizardConfig): Promise<void> {
  const dashboardConfigPath = path.join(
    getProjectRoot(),
    'config',
    'dashboard.config.ts'
  )

  if (!await fs.pathExists(dashboardConfigPath)) {
    return
  }

  let content = await fs.readFile(dashboardConfigPath, 'utf-8')

  // Update analytics visibility
  if (!config.features.analytics) {
    // Comment out analytics-related navigation items or set enabled: false
    content = content.replace(
      /(id:\s*['"]analytics['"].*?enabled:\s*)true/gs,
      '$1false'
    )
  }

  // Update billing visibility
  if (!config.features.billing) {
    content = content.replace(
      /(id:\s*['"]billing['"].*?enabled:\s*)true/gs,
      '$1false'
    )
  }

  // Update teams visibility based on team mode
  if (config.teamMode === 'single-user') {
    content = content.replace(
      /(id:\s*['"]team['"].*?enabled:\s*)true/gs,
      '$1false'
    )
    content = content.replace(
      /(id:\s*['"]members['"].*?enabled:\s*)true/gs,
      '$1false'
    )
  }

  await fs.writeFile(dashboardConfigPath, content, 'utf-8')
}

/**
 * Generate .env.example file with project-specific values
 */
export async function generateEnvExample(config: WizardConfig): Promise<void> {
  const envExamplePath = path.resolve(process.cwd(), '.env.example')

  // Build OAuth section based on enabled providers. The placeholder values
  // are documentation, never real credentials, so they stay commented out
  // either way (matching the Resend placeholder below) — a project is only
  // production-ready for Google sign-in once the wizard's production
  // sign-in step (or the project owner) sets real values in `.env` (#202).
  let oauthSection = ''
  if (config.auth.googleOAuth) {
    oauthSection = `# =============================================================================
# OAUTH PROVIDERS
# =============================================================================
# Google OAuth is enabled in app.config.ts. Set real credentials in .env to
# activate "Continue with Google" — this file only documents the shape.
# GOOGLE_CLIENT_ID="your-google-client-id"
# GOOGLE_CLIENT_SECRET="your-google-client-secret"
`
  } else {
    oauthSection = `# =============================================================================
# OAUTH (Optional - enable in auth.config.ts)
# =============================================================================
# GOOGLE_CLIENT_ID=""
# GOOGLE_CLIENT_SECRET=""
`
  }

  const envContent = `# NextSpark Environment Configuration
# Generated for: ${config.projectName}

# =============================================================================
# DATABASE
# =============================================================================
DATABASE_URL="postgresql://user:password@localhost:5432/database"
# SERVICE connection (RLS bypass) for system ops (sign-in, API keys, scheduler, webhooks).
# Optional only while DATABASE_URL is the owner role (it falls back to DATABASE_URL).
# REQUIRED once DATABASE_URL is the non-owner \`nextspark_app\` role: point it at the owner or a
# BYPASSRLS role. Without it, sign-in and API keys answer 401.
# DATABASE_SERVICE_URL=
# In production the server does not start while DATABASE_URL is the owner role (security.requireRls in
# config/app.config.ts). true accepts it in this environment: the policies of the database are not applied.
# NEXTSPARK_ALLOW_RLS_BYPASS=
# Owner connection used to run migrations/seeds. Optional — falls back to DATABASE_URL.
# MIGRATE_DATABASE_URL=

# =============================================================================
# AUTHENTICATION (better-auth)
# =============================================================================
# Generate with: openssl rand -base64 32
BETTER_AUTH_SECRET="your-secret-key-here"

# =============================================================================
# APPLICATION
# =============================================================================
NEXT_PUBLIC_APP_URL="http://localhost:3000"
NODE_ENV="development"

# =============================================================================
# RATE LIMITING AND CLIENT ADDRESS
# =============================================================================
# Without these the rate limits (sign-in and code attempts per email included) are counted in each server
# process: on several instances or serverless each counts on its own. Set both (Upstash Redis REST) to share them.
# UPSTASH_REDIS_REST_URL=
# UPSTASH_REDIS_REST_TOKEN=
# Where the per-address limits read the client address: vercel, cloudflare, xff (with NEXTSPARK_TRUSTED_PROXY_HOPS),
# header:<name> or none. Unset, the rightmost X-Forwarded-For is read, which a client that reaches the server directly can set.
# NEXTSPARK_CLIENT_IP_SOURCE=

${config.features.billing ? `# =============================================================================
# STRIPE (Billing)
# =============================================================================
# Left empty on purpose: a placeholder value would pass the "not configured" check and
# end in raw Stripe API errors. Uncomment and set the real keys from the Stripe dashboard.
# STRIPE_SECRET_KEY=
# STRIPE_WEBHOOK_SECRET=
# NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=
` : '# Billing is disabled - no Stripe configuration needed'}

# =============================================================================
# EMAIL (Resend)
# =============================================================================
# Without a key, emails are printed in the server log and are not sent.
# To send email, uncomment this and set a real Resend API key.
# RESEND_API_KEY="re_..."
# The sender of every email provider (RESEND_FROM_EMAIL is still read when it is unset)
# EMAIL_FROM_NAME=
# EMAIL_FROM=

${oauthSection}`

  // Only create if it doesn't exist
  if (!await fs.pathExists(envExamplePath)) {
    await fs.writeFile(envExamplePath, envContent, 'utf-8')
  }
}

/**
 * The README of a new project: how to run it, its environment, its database and where to start.
 * (The README a template ships describes the template, so the copy leaves it out.)
 */
export function projectReadme(config: WizardConfig, root: string = getProjectRoot()): string {
  const description = config.projectDescription?.trim()
  // Only the folders this project has: `blocks/` comes with the pages or blog content (or the starter), `docs/` with the starter
  const has = (folder: string) => fs.pathExistsSync(path.join(root, folder))
  const pages = has('blocks') ? '- `templates/` and `blocks/`: the pages and page-builder blocks of the project.' : '- `templates/`: the pages of the project.'
  const docs = has('docs') ? '- `docs/` and `AGENTS.md`: the documentation of the project.' : '- `AGENTS.md`: guidance for AI assistants working on the project.'
  return `# ${config.projectName}

${description ? `${description}\n\n` : ''}Built with NextSpark.

## Run it

\`\`\`bash
pnpm install       # the wizard already did it; run it again after cloning
pnpm db:migrate    # create the tables in the database of .env
pnpm db:seed       # optional, for local development: sample users and data
pnpm dev           # starts the app at http://localhost:3000
\`\`\`

For production, \`pnpm build\` and then \`pnpm start\`. \`pnpm exec nextspark doctor\` checks the setup.
Before the first production start, connect the app with the restricted role \`nextspark_app\`: while \`DATABASE_URL\` is the
owner of the database, its row-level security is not applied and the server does not start. The steps are in
[the NextSpark docs](https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/10-backend/03-rls-policies.md#runtime-role--cutover).
To accept it in one environment, for example to try the build on your computer, set \`NEXTSPARK_ALLOW_RLS_BYPASS=true\` there.

## Environment

\`.env\` was created from \`.env.example\`. Set \`DATABASE_URL\` to your PostgreSQL database and keep your own
\`BETTER_AUTH_SECRET\`. \`.env.example\` lists the optional variables (email, storage, OAuth).

To develop on another port, set \`PORT\` in \`.env\` together with the address in \`NEXT_PUBLIC_APP_URL\` and
\`BETTER_AUTH_URL\`: sign-in only accepts the address of the app.

## Where to start

- \`config/app.config.ts\`: the name, languages, teams, authentication and billing of the app.
- \`entities/\`: the data models; each one gets its API and its screens from its config.
${pages}
- \`messages/\`: the texts, one folder per language.
${docs}
`
}

/**
 * Update README.md with project-specific information; a project without one gets a README of its own
 */
export async function updateReadme(config: WizardConfig): Promise<void> {
  const readmePath = path.join(getProjectRoot(), 'README.md')

  if (!await fs.pathExists(readmePath)) {
    await fs.writeFile(readmePath, projectReadme(config), 'utf-8')
    return
  }

  let content = await fs.readFile(readmePath, 'utf-8')

  // Update title and description
  content = content.replace(/# Starter Theme/g, `# ${config.projectName}`)
  content = content.replace(
    /Minimal starter theme for NextSpark/g,
    config.projectDescription
  )

  await fs.writeFile(readmePath, content, 'utf-8')
}

/**
 * Copy .env.example to .env for immediate use
 * This allows the project to compile out-of-the-box
 *
 * The placeholder BETTER_AUTH_SECRET in .env.example is intentional (it's a
 * template meant to be read), but copying it verbatim into .env leaves every
 * generated project signing sessions with the same public, well-known
 * string — including in the non-interactive/preset path CI and automation
 * actually use, where nothing else ever prompts for or generates a real one
 * (#165). Generate a real secret for .env specifically; .env.example keeps
 * the placeholder as documentation.
 */
export async function copyEnvExampleToEnv(): Promise<void> {
  const projectRoot = process.cwd()
  const envExamplePath = path.resolve(projectRoot, '.env.example')
  const envPath = path.resolve(projectRoot, '.env')

  if (await fs.pathExists(envExamplePath) && !await fs.pathExists(envPath)) {
    await fs.copy(envExamplePath, envPath)

    const secret = crypto.randomBytes(32).toString('hex')
    let content = await fs.readFile(envPath, 'utf-8')
    content = content.replace(
      /^BETTER_AUTH_SECRET=.*$/m,
      `BETTER_AUTH_SECRET="${secret}"`
    )
    await fs.writeFile(envPath, content, 'utf-8')
  }
}
