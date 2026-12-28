/**
 * Configuration Type Definitions
 *
 * TypeScript interfaces and types for application configuration.
 * These provide type safety and auto-completion for config files.
 */

// Import icon names type (will be created in next step)
import type { IconName } from './icon-map'
import type { JobsConfig } from '../jobs/types'
import type { AppRoleBypass } from '../permissions/app-role-bypass-values'

/** A source `i18n.detectionStrategy` can turn on. */
export type LocaleDetectionSource = 'user_database' | 'cookie' | 'header' | 'default'

/**
 * Teams Mode
 *
 * Defines how teams work in the application.
 */
export type TeamsMode =
  | 'single-user'     // Usuario individual, sin colaboracion (ej: blog personal)
  | 'single-tenant'   // Una organizacion con invitaciones (ej: CRM empresarial)
  | 'multi-tenant'    // Multiples equipos por usuario (ej: agencia con clientes)

/**
 * Teams Configuration Options
 */
export interface TeamsConfigOptions {
  /**
   * Maximum number of teams a user can own (the signup team included; deleted teams do not count).
   * A number >= 0 sets the limit; -1, null or no value means no limit. Checked by POST /api/v1/teams
   * (multi-tenant mode), which refuses with 403 MAX_TEAMS_REACHED.
   */
  maxTeamsPerUser?: number | null
  /**
   * Maximum members per team. The seat limit that applies is the smaller finite value of this and the
   * plan's `team_members` limit; -1, null or no value means unlimited. A pending invitation that has not
   * expired holds a seat: inviting counts members plus pending invitations, accepting counts members only.
   * A full team refuses with 403 SEAT_LIMIT_REACHED (invite, accept and signup-with-invite).
   */
  maxMembersPerTeam?: number | null
  /** Allow users to leave all teams */
  allowLeaveAllTeams?: boolean
  /**
   * Allow users to create additional teams in multi-tenant mode
   * - true (default): Users can create teams, up to `maxTeamsPerUser` when it is set
   * - false: Users can only be owner of maximum 1 team (403 MAX_TEAMS_REACHED)
   * Note: Only applies to multi-tenant mode. Signup team is always created.
   */
  allowCreateTeams?: boolean
  /**
   * Days a deleted team is kept before the `teams:purge-deleted` scheduled action
   * removes it for good. Default: 30. `0` purges on the next run.
   */
  deletedRetentionDays?: number
}

/**
 * Teams Configuration
 */
export interface TeamsConfig {
  /** Teams mode */
  mode: TeamsMode
  /** Additional options */
  options?: TeamsConfigOptions
  /**
   * Which app roles (users.role) skip team permissions inside a team they belong to (#457):
   * - 'none': everyone follows their team role
   * - 'developer' (default): a developer skips them; a superadmin follows their team role
   * - 'developer-and-superadmin': both skip them
   * The server checks and the UI apply the same rule. The admin area, the row-level security bypass and acting as
   * another user are not affected.
   */
  appRoleBypass?: AppRoleBypass
  /**
   * Resolved team-role system (set, hierarchy, labels) for team_members.role.
   * Themes declare the active set declaratively via `teams.roles` in app.config
   * (REPLACE model); the merged value here is the fully resolved object.
   */
  roles?: TeamRolesConfig
}

/**
 * Mobile Navigation Item
 *
 * Represents a single item in the mobile bottom navigation bar.
 */
export interface MobileNavItem {
  /** Unique identifier for the nav item */
  id: string

  /** Translation key for the label (e.g., 'common.mobileNav.home') */
  labelKey: string

  /** Navigation href (optional if item triggers an action) */
  href?: string

  /** Icon name from Lucide icons */
  icon: IconName

  /** Whether this item is enabled and should be displayed */
  enabled: boolean

  /** Whether this is the central elevated button (e.g., Quick Create) */
  isCentral?: boolean

  /** Action to trigger instead of navigation */
  action?: 'quickCreate' | 'moreSheet'
}

/**
 * Mobile "More" Sheet Item
 *
 * Represents a single item in the mobile "More" options sheet.
 */
export interface MobileNavMoreItem {
  /** Unique identifier for the more sheet item */
  id: string

  /** Translation key for the label */
  labelKey: string

  /** Navigation href */
  href: string

  /** Icon name from Lucide icons */
  icon: IconName

  /** Whether this item is enabled and should be displayed */
  enabled: boolean

  /** Whether this link opens in a new tab */
  external?: boolean

  /**
   * Permission required to display this item.
   * If set, the item is only shown to users who have this permission in the current team.
   * If not set, the item is shown to all users (backward compatible).
   * Example: 'schedules.list', 'analytics.list'
   */
  requiresPermission?: string
}

/**
 * Mobile Navigation Configuration
 *
 * Complete configuration for mobile navigation system.
 */
export interface MobileNavConfig {
  /** Bottom navigation bar items */
  items: MobileNavItem[]

  /** "More" sheet secondary navigation items */
  moreSheetItems: MobileNavMoreItem[]
}

/**
 * Topbar Feature Flags
 *
 * Controls which features are enabled in the desktop topbar.
 */
export interface TopbarConfig {
  features: {
    quickCreate: boolean
    search: boolean
    help: boolean
    theme: boolean
    admin: boolean
    userMenu: boolean
  }
}

/**
 * Settings Page Configuration
 */
export interface SettingsPageConfig {
  enabled: boolean
  order?: number
}

export interface SettingsConfig {
  pages: {
    profile: SettingsPageConfig
    billing: SettingsPageConfig
    apiKeys: SettingsPageConfig
    password: SettingsPageConfig
  }
}

/**
 * Documentation Category Configuration
 *
 * Settings for one documentation category.
 *
 * `DocsSidebar` reads `enabled` and `label` only when this object is
 * `docs.public`. No component reads these settings when the object is
 * `docs.superadmin`.
 */
export interface DocsCategoryConfig {
  /**
   * In `docs.public`, `false` prevents `DocsSidebar` from rendering. In
   * `docs.superadmin`, this setting has no effect.
   */
  enabled: boolean

  /** No component currently reads this setting. */
  open?: boolean

  /**
   * In `docs.public`, `DocsSidebar` renders this as its heading. In
   * `docs.superadmin`, this setting has no effect.
   */
  label: string
}

/**
 * Documentation System Configuration
 *
 * `publicAccess` controls whether the proxy serves `/docs` without a session.
 * `public.enabled` and `public.label` configure `DocsSidebar`. The remaining
 * settings are retained for configuration compatibility but have no effect.
 *
 * Structure:
 * - public: User-facing documentation at /docs
 * - superadmin: Admin documentation at /superadmin/docs
 *
 * NOTE: Plugin docs are NOT in the registry - they are for developer reference only (IDE/LLM).
 */
export interface DocsConfig {
  /** No component, route, or proxy currently reads this setting. */
  enabled?: boolean

  /**
   * The proxy serves `/docs` without a session unless this is `false`. A
   * legacy boolean `public: false` also makes `/docs` require a session.
   */
  publicAccess?: boolean

  /** No component currently reads this setting. */
  searchEnabled?: boolean

  /** No component currently reads this setting. */
  breadcrumbs?: boolean

  /**
   * Sidebar settings for `/docs`.
   *
   * The boolean form is deprecated: it is the older way to say whether `/docs`
   * needs a session. `public: false` still makes `/docs` require one; write
   * `publicAccess` instead and keep `public` for the sidebar settings.
   */
  public?: DocsCategoryConfig | boolean

  /** No component or route currently reads these `/superadmin/docs` settings. */
  superadmin?: DocsCategoryConfig
}

/**
 * DevKeyring User Configuration
 *
 * Represents a test user for quick login during development.
 */
export interface DevKeyringUser {
  /** Unique identifier for the user */
  id: string

  /** User's email address */
  email: string

  /** User's display name */
  name: string

  /** User's password (for auto-fill) */
  password: string

  /** Team roles description (e.g., "TeamA (admin), TeamB (member)") */
  teamRoles?: string
}

/**
 * DevKeyring Configuration
 *
 * Configuration for development/QA quick login feature.
 * Only rendered in non-production environments.
 */
export interface DevKeyringConfig {
  /** Enable/disable the DevKeyring feature */
  enabled: boolean

  /** List of test users available for quick login */
  users: DevKeyringUser[]
}

/**
 * Team Roles Configuration
 *
 * Defines roles within teams (team_members.role).
 * Separate from global user roles (users.role).
 *
 * NOTE: Team PERMISSIONS are now defined in permissions.config.ts
 * under the `teams` section. This is the SINGLE SOURCE OF TRUTH
 * for all permissions. Use PermissionService.canDoAction() to check.
 */
export interface TeamRolesConfig {
  /** Protected core team roles - CANNOT be removed by themes */
  coreTeamRoles: readonly string[]

  /** Default role for new team members */
  defaultTeamRole: string

  /** All available team roles */
  availableTeamRoles: readonly string[]

  /** Role hierarchy (higher = more permissions within team) */
  hierarchy: Record<string, number>

  /** Role display names (translation keys) */
  displayNames: Record<string, string>

  /** Role descriptions */
  descriptions: Record<string, string>
}

/**
 * Webhook Endpoint Configuration
 *
 * Represents a single webhook endpoint with its URL source and event patterns.
 */
export interface WebhookEndpointConfig {
  /** Environment variable name containing the URL (security best practice) */
  envVar: string

  /** Description of this webhook's purpose */
  description?: string

  /**
   * Event patterns this webhook matches (for auto-routing)
   * Examples: 'task:*', 'subscription:created', '*:created'
   * Uses glob-like matching: * matches any segment
   */
  patterns?: string[]

  /** Whether this endpoint is enabled */
  enabled?: boolean
}

/**
 * Webhooks Configuration
 *
 * Defines multiple webhook endpoints, each identified by a unique key.
 * URLs are read from environment variables for security.
 */
export interface WebhooksConfig {
  /** Named webhook endpoints */
  endpoints: Record<string, WebhookEndpointConfig>

  /** Default endpoint key for fallback when no pattern matches */
  defaultEndpoint?: string
}

/**
 * Scheduled Actions Configuration
 *
 * Controls the scheduled actions system behavior.
 * Core provides defaults, themes can override.
 */
export interface ScheduledActionsConfig {
  /**
   * Enable/disable scheduled actions system. `false`: scheduling throws, the processor and the cron route do nothing
   * (the route answers 200 with `processed: 0`), and the server registers no handlers and seeds no recurring actions.
   */
  enabled: boolean

  /** Retention period for completed/failed actions in days; the cron route's cleanup uses it */
  retentionDays: number

  /** Maximum actions to process per cron run */
  batchSize: number

  /** Default timeout per action in milliseconds */
  defaultTimeout: number

  /**
   * Wait at server start for the recurring actions to be seeded, and stop the server when that fails.
   * Default: false (the seed runs in the background and a failure is logged as a warning).
   * Set it when the project depends on its recurring actions (token refresh, cleanup jobs). Not applied during `next build`.
   */
  requireRecurringSeed?: boolean

  /**
   * Maximum number of actions to execute in parallel.
   * Actions are executed concurrently up to this limit.
   * Default: 1 (sequential execution for backward compatibility)
   *
   * @example
   * concurrencyLimit: 5 -> Up to 5 actions run simultaneously
   */
  concurrencyLimit?: number

  /**
   * @deprecated Use webhooks.endpoints instead for multi-endpoint support
   * Legacy single webhook URL for backward compatibility
   */
  webhookUrl?: string

  /** Multi-endpoint webhook configuration */
  webhooks?: WebhooksConfig

  /**
   * Deduplication settings to prevent duplicate actions
   * Uses time-window approach: same entityId within window = duplicate
   *
   * Behavior:
   * - windowSeconds > 0: Updates existing action's payload (override)
   * - windowSeconds = 0: Disables deduplication (track all changes)
   */
  deduplication?: {
    /** Time window in seconds to detect duplicates (default: 5). Set to 0 to disable. */
    windowSeconds: number
  }
}

/** The optional categories a visitor can grant. `necessary` is always on and not listed. */
export type ConsentOptionalCategory = 'analytics' | 'marketing'

/**
 * Cookie consent (#272). Opt-in everywhere: until the visitor chooses, `analytics` and `marketing` are off.
 * Off by default; `enabled: true` in app.config.ts renders the banner and the configured loaders.
 */
export interface ConsentConfig {
  /** Master switch. Off: no banner, no loaders, and `useConsent()` reports everything as granted. */
  enabled: boolean
  /** Name of the first-party cookie that stores the choice. Default `nextspark_consent`. */
  cookieName?: string
  /** Lifetime of the choice in days, kept between 180 and 365 (6 to 12 months). Default 180. */
  maxAgeDays?: number
  /** Bump it to ask everyone again. A change of `categories` asks again on its own. Default 1. */
  version?: number | string
  /** The optional categories the banner offers. Default `['analytics', 'marketing']`. */
  categories?: ConsentOptionalCategory[]
  /** Analytics scripts core loads once `analytics` is granted. Each is off until it is configured. */
  loaders?: {
    plausible?: {
      /** The site's domain, as registered in Plausible. */
      domain?: string
      /** Script URL of a self-hosted Plausible. Default `https://plausible.io/js/script.js`. */
      scriptUrl?: string
    }
    googleAnalytics?: {
      /** GA4 measurement id, `G-XXXXXXXXXX`. */
      measurementId?: string
    }
  }
}

/**
 * Media Library Configuration
 *
 * Controls file upload limits and accepted types for the media system.
 * Themes can override these defaults in their app.config.ts.
 */
export interface MediaConfig {
  /** Maximum upload file size in MB (general fallback) */
  maxSizeMB: number
  /** Maximum image file size in MB (overrides maxSizeMB for images). Falls back to maxSizeMB if not set. */
  maxSizeImageMB?: number
  /** Maximum video file size in MB (overrides maxSizeMB for videos). Falls back to maxSizeMB if not set. */
  maxSizeVideoMB?: number
  /** Accepted MIME type patterns for the file input (e.g., ['image/*', 'video/*']) */
  acceptedTypes: string[]
  /** Specific MIME types allowed by the server-side upload endpoint */
  allowedMimeTypes: string[]
}

/**
 * Registration Mode
 *
 * Controls how new users can register in the application.
 *
 * - 'open': Anyone can register via email+password and Google OAuth (default)
 * - 'domain-restricted': Only Google OAuth for specific email domains. No email+password signup.
 *   Users with allowed domains are auto-created on first Google sign-in.
 * - 'domain-open': Email+password AND Google OAuth, but restricted to specific email domains.
 *   Both signup and login require an email from allowedDomains.
 * - 'invitation-only': Registration only via invitation link. First user bootstraps the team;
 *   subsequent users require an invite. Google OAuth is configurable.
 */
export type RegistrationMode = 'open' | 'domain-restricted' | 'domain-open' | 'invitation-only'

/**
 * Auth Registration Configuration
 */
export interface AuthRegistrationConfig {
  /** Registration mode */
  mode: RegistrationMode

  /**
   * Allowed email domains for 'domain-restricted' mode.
   * Only the domain part without @. e.g., ['nextspark.dev', 'mycompany.com']
   * Ignored for other modes.
   */
  allowedDomains?: string[]
}

/**
 * Auth Providers Configuration
 */
export interface AuthProviderEntry {
  /** `false` turns the provider off everywhere (button and API). Default: on. */
  enabled?: boolean
  /**
   * Extra non-secret Better Auth options for this provider (for example
   * `{ issuer: 'https://gitlab.example.com' }` for a self-hosted GitLab).
   * Credentials never go here: app.config.ts is bundled for the browser.
   */
  options?: Record<string, unknown>
}

/**
 * Auth Providers Configuration: the social provider map.
 *
 * - `google`, `github`, `microsoft`, `apple` are built in: listed in `methods`
 *   they get a login/sign-up button once their credentials are ready; listed
 *   only here they work through the API. `enabled: false` switches one off
 *   everywhere. The core default lists `google: { enabled: true }`.
 * - Any other key is a Better Auth social provider id (`discord`, `gitlab`,
 *   `linkedin`, ...). Listing it enables it through the API, with its
 *   credentials read from `<ID>_CLIENT_ID` / `<ID>_CLIENT_SECRET`. It gets no
 *   button. An id Better Auth does not know is ignored with a warning.
 */
export interface AuthProvidersConfig {
  google?: AuthProviderEntry
  github?: AuthProviderEntry
  microsoft?: AuthProviderEntry
  apple?: AuthProviderEntry
  [providerId: string]: AuthProviderEntry | undefined
}

/**
 * Auth Configuration
 *
 * Controls authentication behavior including registration modes
 * and provider visibility. Configured at theme level.
 */
/**
 * Signup intent → initial team role mapping.
 *
 * When enabled, a signup request can carry an intent (the `x-signup-intent`
 * header). After the user's team is auto-created, the intent is looked up in
 * `roleMap`; if it names a configured team role, the user's membership in that
 * team is set to that role. The mapping is app-controlled: only `roleMap` entries
 * that name a configured team role take effect.
 */
export interface SignupIntentConfig {
  /** Accept the `intent` field at signup and apply the role mapping. Default: false. */
  enabled?: boolean
  /** intent value → initial team_member role (must be a configured team role). */
  roleMap?: Record<string, string>
  /**
   * When true, a signup whose intent maps (via `roleMap`) to a NON-owner team
   * role creates NO auto-team at all: the account is intentionally team-less and
   * operates as a plain authenticated user (e.g. a consumer who books but runs no
   * team of their own). The resolved intent is recorded in `users_metas` under the
   * `signup_intent` key so the application can distinguish a deliberately
   * team-less account from a half-finished owner. Default: false — every signup
   * gets a team and the non-owner role is applied to it (the prior behavior).
   */
  skipTeamForNonOwnerIntents?: boolean
}

/**
 * Built-in security email notifications (issue #75).
 *
 * Better Auth does not ship new-device / password-changed / email-changed
 * emails. When enabled, the core auth route dispatches them best-effort after a
 * successful sign-in / change-password / change-email. Themes brand or localize
 * the emails via `registerSecurityEmailTemplate(type, locale, builder)` without
 * forking core.
 */
export interface SecurityNotificationsConfig {
  /** Master switch. When false the dispatcher is a complete no-op. */
  enabled: boolean

  /** Per-event switches (all default on). */
  events: {
    /** Email on a sign-in from a never-seen device fingerprint. */
    newDeviceLogin: boolean
    /** Email confirming a password change. */
    passwordChanged: boolean
    /** Email to the OLD address when the account email is being changed. */
    emailChanged: boolean
  }

  /**
   * How long a device fingerprint stays "known" before a re-login from it is
   * treated as new again.
   * - `null` (default): fingerprints never expire — one alert per device, ever.
   * - a positive number of days: re-alert if the last matching login is older.
   */
  fingerprintTtlDays: number | null
}

/**
 * Session lifetime configuration (all values in seconds).
 *
 * Maps 1:1 to Better Auth's `session` options so a theme can tune session
 * duration and renewal from its `app.config.ts` without patching the core:
 *
 * ```ts
 * auth: {
 *   session: {
 *     expiresIn: 60 * 60 * 24 * 90, // 90 days — long-lived sessions for an installed PWA
 *     updateAge: 60 * 60 * 24 * 7,  // extend the session (and re-issue the cookie) weekly
 *   },
 * }
 * ```
 *
 * Invalid values (non-positive, NaN) fall back to the core defaults with a
 * warning; `updateAge` is clamped to `expiresIn`. See
 * `lib/auth/session-config.ts` for the resolution rules.
 */
export interface AuthSessionConfig {
  /** Total session lifetime. Default: 7 days. */
  expiresIn?: number
  /**
   * How often a session that is actively used gets its expiration extended
   * (rolling session). Default: 1 day, or `expiresIn / 2` when `expiresIn` is
   * shorter than 2 days. Must be <= `expiresIn`.
   */
  updateAge?: number
  /**
   * Cookie cache: serve the session from a short-lived signed cookie instead
   * of hitting the database on every request.
   */
  cookieCache?: {
    /** Default: true */
    enabled?: boolean
    /** Cache lifetime. Default: 5 minutes. */
    maxAge?: number
  }
}

/**
 * Email OTP settings (`auth.otp`).
 *
 * Both values reach the client through `PUBLIC_AUTH_CONFIG.otp`: the login
 * form counts the code down and sizes its input from them, so they stay a
 * single source of truth rather than a literal repeated in the UI and in six
 * translation files.
 *
 * Invalid values (non-positive, NaN, out-of-range length) fall back to the
 * core defaults with a warning. See `lib/auth/otp-config.ts`.
 */
export interface AuthOtpConfig {
  /** Lifetime of an emailed code, in seconds. Default: 300 (5 minutes). */
  expiresIn?: number
  /** Digits per code, between 4 and 10. Default: 6. */
  otpLength?: number
}

/**
 * Login methods an app can offer.
 *
 * - `'email-otp'`: passwordless — a 6-digit one-time code is emailed to the
 *   user (Better Auth `emailOTP` plugin, sent through the configured email
 *   provider — Resend in the default setup). A first sign-in creates the
 *   account, so no separate signup form is needed.
 * - `'magic-link'`: passwordless — a single-use sign-in link is emailed to the
 *   user (Better Auth `magicLink` plugin, sent through the configured email
 *   provider). Opt-in: only an app that lists it serves its endpoints.
 * - `'google'`: Google OAuth (needs GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET;
 *   also gated by `providers.google.enabled`).
 * - `'github'`, `'microsoft'`, `'apple'`: the other built-in social providers
 *   (credentials in docs/06-authentication/03-oauth-providers.md; also gated
 *   by `providers.<id>.enabled`).
 * - `'email-password'`: classic email + password, with signup and
 *   forgot/reset-password flows.
 */
export type AuthLoginMethod = 'email-otp' | 'magic-link' | SocialLoginMethod | 'email-password'

/** The social providers the core ships a button, readiness check and profile mapping for. */
export type SocialLoginMethod = 'google' | 'github' | 'microsoft' | 'apple'

/**
 * Named bundles of login methods (see `AUTH_PRESETS` in
 * `lib/auth/auth-methods.ts`):
 * - `'passwordless'`: `['email-otp', 'google']` — the DEFAULT. No password field.
 * - `'classic'`: `['email-password', 'google']`.
 */
export type AuthPreset = 'passwordless' | 'classic'

export interface AuthConfig {
  /** Registration settings */
  registration: AuthRegistrationConfig

  /**
   * Login methods offered by the app, in priority order.
   *
   * Drives the login templates (web `LoginForm`, mobile login screen) and
   * `PUBLIC_AUTH_CONFIG.methods`. The first email method in the list
   * (`'email-otp'`, `'magic-link'` or `'email-password'`) is the one the login
   * form opens with; when several are listed the user can switch between them.
   *
   * Default: the passwordless preset `['email-otp', 'google']` — the login has
   * no password field at all. Themes override it in their app.config.ts:
   *
   * ```ts
   * auth: { methods: ['email-password', 'google'] }              // classic
   * auth: { methods: ['email-otp', 'email-password', 'google'] } // both, OTP first
   * ```
   *
   * This shapes the UI and the signup page, and decides whether Better Auth's
   * password endpoints run in production (see `emailAndPassword`).
   */
  methods?: AuthLoginMethod[]

  /**
   * Server-side switch for Better Auth's email + password endpoints
   * (`sign-in/email`, `sign-up/email`, forget/reset/change-password).
   *
   * Default (undeclared): on when `methods` lists `'email-password'`, and
   * outside production (`NODE_ENV !== 'production'`) so the dev keyring,
   * `db:seed` users and Cypress can sign in with a password. A production app
   * on the passwordless preset serves no password endpoint. Set
   * `{ enabled: true }` to keep password logins (API clients, test users) in
   * production, or `{ enabled: false }` to turn them off everywhere.
   */
  emailAndPassword?: {
    enabled?: boolean
  }

  /**
   * Session duration / renewal. Optional — every field falls back to the core
   * defaults (7 days, renewed daily, 5-minute cookie cache).
   */
  session?: AuthSessionConfig

  /**
   * Email OTP code lifetime / length. Optional — every field falls back to the
   * core defaults (5 minutes, 6 digits).
   */
  otp?: AuthOtpConfig

  /** Sign-in link settings (method `'magic-link'`). */
  magicLink?: {
    /** Lifetime of an emailed link, in seconds. Default: 300 (5 minutes). */
    expiresIn?: number
  }

  /** OAuth provider settings */
  providers?: AuthProvidersConfig

  /** Built-in security email notifications (new-device / password / email changed). */
  securityNotifications?: SecurityNotificationsConfig

  /**
   * Whether Better Auth should automatically send the built-in
   * verification email when a user signs up via `/api/auth/sign-up/email`.
   *
   * - `true` (default): preserves Better Auth's standard behavior — users
   *   receive a "Verify Your Email Address" link email immediately on signup.
   * - `false`: suppresses the automatic email. Use this when the project
   *   verifies email ownership through other means (OTP code, invitation
   *   token, claim-account flow, etc.) before or after signup.
   *
   * Note: this only controls the AUTOMATIC dispatch on signup.
   * `requireEmailVerification: true` and the `sendVerificationEmail`
   * function remain available regardless — projects can still trigger
   * link-based verification explicitly when they need to.
   */
  sendVerificationEmailOnSignup?: boolean

  /** Map a signup `intent` to the initial team role of the user's auto-created team. */
  signupIntent?: SignupIntentConfig
}

/**
 * Public Auth Config
 *
 * Subset of AuthConfig safe to expose to client components.
 * Does NOT include allowedDomains (security: prevents domain enumeration).
 */
export interface PublicAuthConfig {
  registration: {
    mode: RegistrationMode
  }
  providers: {
    google: {
      /** Google is offered: listed in `methods` AND not disabled in `providers`. */
      enabled: boolean
    }
  }
  /** Resolved login methods, in priority order (see `AuthConfig.methods`). */
  methods: AuthLoginMethod[]
  /**
   * Resolved email-OTP settings. The login form needs both: the deadline it
   * counts down to, and the number of digits its input accepts.
   *
   * Optional because this is a published type: a config written against an
   * earlier release still type-checks, and a reader without it falls back to
   * DEFAULT_OTP_CONFIG.
   */
  otp?: {
    /** Lifetime of an emailed code, in seconds. */
    expiresIn: number
    /** Digits per code. */
    otpLength: number
  }
}

/**
 * Complete Application Configuration
 *
 * Root configuration object structure.
 *
 * Note: This interface defines the core required types for type safety.
 * Additional properties can be added in app.config.ts and will be validated at runtime.
 */
export interface AppConfig {
  app: {
    name: string
    version: string
    /** One line shown under the name on the sign-in pages; the wizard writes the project's. */
    description?: string
  }

  i18n: {
    supportedLocales: string[]
    defaultLocale: string
    /**
     * Pick each request's locale from the locale cookie, the signed-in user's
     * language and the Accept-Language header. Default: true. With `false`, or
     * with a single supported locale, every page renders `defaultLocale` and
     * nothing is read from the request, so pages can be prerendered.
     */
    localeDetection?: boolean
    /**
     * Which sources may pick a request's locale: `'cookie'`, `'user_database'`
     * (the signed-in user's language) and `'header'` (Accept-Language). They
     * are always asked in that order, then `defaultLocale`; the list only turns
     * sources on, so `['cookie', 'user_database', 'default']` ignores
     * Accept-Language. Default: all of them. Without any of the three every page
     * renders `defaultLocale`.
     */
    detectionStrategy?: readonly LocaleDetectionSource[]
    /**
     * Cache Components only. By default the `(auth)` and `(public)` pages render the default locale's
     * messages and are prerendered, whatever the visitor's language. Set a group to `true` and its pages
     * render in the request's locale (same order as `detectionStrategy`): the prerendered part is a skeleton,
     * and the group's content is produced on each request. Each group is set on its own; write it as the literal
     * `requestLocale: { auth: true }`, since the build reads it from the file's text. No effect when the locale
     * is fixed. Default: both false.
     */
    requestLocale?: { auth?: boolean; public?: boolean }
    /**
     * Project namespaces an area's client components also receive, on top of core's own for that area
     * (`NAMESPACE_GROUPS` in core/lib/i18n/client-messages): `{ auth: ['signIn'], public: ['landing'] }`. Server
     * components read every namespace already; this is for a client component (`useTranslations`) of the project
     * that renders in that area. Only the areas listed carry the extra messages, and the `(auth)` and `(public)`
     * pages stay prerendered: their static messages (the default locale's, core and project) are filtered the same
     * way. A namespace an area lacks renders its keys, and development logs which one and where to add it.
     */
    clientNamespaces?: Partial<Record<'auth' | 'public' | 'dashboard' | 'superadmin' | 'devtools', string[]>>
    cookie: {
      name: string
      maxAge: number
      /**
       * Not applied: the locale cookie is always written readable, since client
       * code rewrites it (a language switch, a sign-in, the account's language)
       * and a script cannot replace a cookie written HttpOnly.
       */
      httpOnly: boolean
      secure: string | boolean
      sameSite: 'lax' | 'strict' | 'none'
      path: string
    }
    namespaces: string[]
    performance: {
      preloadCriticalNamespaces: string[]
    }
  }

  topbar: TopbarConfig

  settings: SettingsConfig

  mobileNav: MobileNavConfig

  /** Documentation system configuration */
  docs?: DocsConfig

  /**
   * DevKeyring configuration for development/QA quick login
   *
   * @deprecated DevKeyring configuration has moved to dev.config.ts
   * This property is kept for backwards compatibility but should not be used.
   * Use DEV_CONFIG from config-sync.ts instead.
   */
  devKeyring?: DevKeyringConfig

  /** Scheduled actions system configuration */
  scheduledActions?: ScheduledActionsConfig

  /** Optional pg-boss worker (`nextspark worker`) on the same Postgres. Off unless `jobs.enabled` is true (#275). */
  jobs?: JobsConfig

  /** Media library configuration */
  media?: MediaConfig

  /** Dashboard options of the app */
  dashboard?: {
    /**
     * Where a signed-in user lands when no `callbackUrl` asks for another page: a path inside the app
     * (`'/dashboard/tasks'`), or a map from a user role to a path with a `default` key for the other roles
     * (`{ default: '/dashboard', superadmin: '/superadmin' }`). It is the default destination of the email,
     * code and social sign-in, of the dashboard index and of the access-denied redirects. A value that leaves the app
     * (an absolute URL, `//host`) fails when the server loads. Without it: `/dashboard`.
     */
    homeRoute?: string | Record<string, string>
  }

  /** Cookie consent: banner, consent API and analytics loaders. Off unless `enabled` (#272). */
  consent?: ConsentConfig

  /**
   * Rate limit tiers: override the numbers of a built-in tier (`auth`, `authIdentifier`, `authAccount`, `api`, `strict`, `read`,
   * `write`, `webhook`, `ingest`, and `credential`, the limit of one API key or one MCP connection) or declare a
   * tier of your own, then pass its name to `withRateLimitTier`. A custom tier needs
   * both fields. An invalid or missing value never removes the limit: a built-in tier keeps its default and a custom
   * tier is limited as `api`. Without this entry, every tier keeps its default.
   */
  rateLimit?: {
    tiers?: Record<string, { limit?: number; windowMs?: number }>
  }

  /** Options of the MCP server (`/api/mcp`). */
  mcp?: {
    /** Options of MCP browser sign-in (`features.mcpOAuth` in nextspark.config.ts). */
    oauth?: {
      /**
       * The hosts whose applications may connect, such as `['claude.ai', 'chatgpt.com']`; `*.example.com` accepts
       * the subdomains of a host. With a list, an application is accepted only when its client id is an https URL
       * on one of them. Without one, or with an empty one, any application that publishes a valid Client ID
       * Metadata Document may start a sign-in and the user decides on the consent screen.
       */
      allowedClientHosts?: string[]
    }
  }

  /** Security options of the rendered app */
  security?: {
    /**
     * Pass the request nonce (`x-nonce`, forwarded by the project's request hook) to the theme provider,
     * so a nonce-only `script-src` does not block its bootstrap script. Read when the app is built.
     * Only the request-time root layout (`cacheComponents` off) can carry a nonce.
     */
    cspNonce?: boolean
    /**
     * A production server does not start when the role of `DATABASE_URL` skips row-level security (the owner of the
     * tables, a superuser, `BYPASSRLS`). A new project has it on; without it, the server logs an error and starts.
     * `NEXTSPARK_ALLOW_RLS_BYPASS=true` in the environment accepts the bypass there. See docs/10-backend/03-rls-policies.md.
     */
    requireRls?: boolean
  }

  /**
   * Where the app-wide client providers (React Query and the toaster) mount. Read from config/app.config.ts when the
   * registries are generated, so it must be the literal `'root'` or `'groups'`.
   * `'root'` (default): the root layout mounts them for every route. `'groups'`: the root layout does not, and ships
   * neither library to a route that does not mount them; the `(auth)` group mounts the toaster (`GroupToaster`), the
   * dashboard, superadmin and devtools areas get both from the fallback of `DashboardProviders`, and a public or auth
   * page that uses React Query hooks or toasts needs its layout wrapped in `GroupProviders` from
   * `@nextsparkjs/core/providers/group-providers`.
   */
  providers?: {
    scope?: 'root' | 'groups'
  }

  /** Authentication and registration configuration */
  auth?: AuthConfig

  /**
   * Cache Components only. Set it to `true` and the layouts leave out the Suspense boundary around the first page of an entity's
   * public archive the host generates (`/blog`) and around the pages of `/docs`, so their items and text are in their place in the
   * server HTML instead of in a hidden segment
   * that a script moves (see `lib/render-in-place`). Off by default: the `(public)` layout must then read no cookies or headers and
   * render no client component that waits for the browser (`useSearchParams()` without its own Suspense), or the build fails with
   * "client rendering was requested outside a Suspense boundary", "uncached or runtime data during prerendering", or the archive stops being prerendered (`ƒ` in the build output).
   * Read as the literal `true` when the registries are generated (`nextspark prepare`).
   */
  publicArchivesInPlace?: boolean

  /**
   * Keys of this file that client code of the project reads through `APP_CONFIG_MERGED` of `config-client`, as dotted
   * paths (`['pricing.banner', 'brand']`; a path keeps its whole subtree). The client bundle carries only the keys core's
   * client code reads and the ones listed here; the server always has the whole file. Read when the registries are generated.
   */
  clientKeys?: string[]

  // Allow additional properties
  [key: string]: any
}

/**
 * Development Configuration
 *
 * Contains development-only settings that should never affect production.
 * This configuration is loaded from dev.config.ts in each theme.
 *
 * @example
 * ```typescript
 * // config/dev.config.ts
 * export const DEV_CONFIG_OVERRIDES: DevConfig = {
 *   devKeyring: {
 *     enabled: true,
 *     users: [
 *       { id: 'dev', email: 'dev@test.com', name: 'Developer', password: 'test123' },
 *     ],
 *   },
 * }
 * ```
 */
export interface DevConfig {
  /** DevKeyring configuration for quick login in development */
  devKeyring?: DevKeyringConfig

  // Future extensions:
  // debugMode?: boolean
  // mockData?: boolean
  // logLevel?: 'debug' | 'info' | 'warn' | 'error'
}
