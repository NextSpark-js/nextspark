/**
 * Starter Theme - Application Configuration
 *
 * This file allows the theme to override core application configuration values.
 * Only include properties you want to override - missing properties will use core defaults.
 *
 * Related config files:
 * - permissions.config.ts: Roles, team/entity/feature permissions (Single Source of Truth)
 * - billing.config.ts: Plans, features, limits, subscriptions
 * - dashboard.config.ts: UI configuration (topbar, sidebar, settings)
 * - dev.config.ts: Development tools (devKeyring, debug settings)
 * - theme.config.ts: Visual styling (colors, fonts, spacing)
 */

export const APP_CONFIG_OVERRIDES = {
  // In production, the server does not start when DATABASE_URL connects as a role that skips the row-level security of
  // the database (its owner, for example). Development is not affected. How to connect: docs/10-backend/03-rls-policies.md of NextSpark, "Runtime role + cutover".
  security: { requireRls: true },

  // Mount React Query and the toaster per route group, so public pages do not load them. Set 'root' to mount them in the root layout again.
  providers: { scope: 'groups' },

  // The first page of each public entity archive is in its place in the server HTML (see docs/13-performance/ppr-migration.md): this layout reads no request data.
  publicArchivesInPlace: true,

  // =============================================================================
  // APPLICATION METADATA
  // =============================================================================
  app: {
    name: 'Starter',
    version: '1.0.0',
  },

  // =============================================================================
  // TEAMS CONFIGURATION
  // =============================================================================
  /**
   * Team modes available:
   * - 'multi-tenant': Multiple teams, team switching enabled (e.g., CRM, Project Management)
   * - 'single-tenant': One organization, no team switching (e.g., Internal tools)
   * - 'single-user': Personal app, no teams (e.g., Blog, Personal dashboard)
   */
  teams: {
    mode: 'multi-tenant' as const,
    /**
     * Available team roles for this theme
     * Core roles: owner, admin, member, viewer
     * Custom roles can be added here and configured in permissions.config.ts
     */
    availableTeamRoles: ['owner', 'admin', 'member', 'viewer'],
    /**
     * Which app roles skip team permissions inside a team they belong to:
     * 'none' | 'developer' (default) | 'developer-and-superadmin'
     */
    appRoleBypass: 'developer' as const,
    options: {
      maxMembersPerTeam: 50,
      allowLeaveTeam: true,
      allowCreateTeams: true,
    },
  },

  // =============================================================================
  // INTERNATIONALIZATION
  // =============================================================================
  i18n: {
    /**
     * Supported locales for your theme
     */
    supportedLocales: ['en', 'es', 'fr', 'it', 'de', 'pt'],

    /**
     * Default locale
     */
    defaultLocale: 'en' as const,

    /**
     * Translation namespaces used by this theme
     * Core namespaces are automatically included
     */
    namespaces: [
      'common',
      'dashboard',
      'settings',
      'auth',
      'public',
      'validation',
      // Theme-specific namespaces:
      'tasks',
    ],
  },

  // =============================================================================
  // API CONFIGURATION
  // =============================================================================
  api: {
    cors: {
      // Theme-specific CORS origins (extends core defaults, does not replace)
      // Core already includes: localhost:3000, localhost:5173, and their 127.0.0.1 variants
      additionalOrigins: {
        development: [
          // Add your development origins here
          // 'http://localhost:4200', // Angular dev server
          // 'http://localhost:8081', // Expo mobile web
        ],
        production: [
          // Add your production origins here
          // 'https://mobile.yourapp.com',
        ],
      },
    },
  },

  // =============================================================================
  // AUTHENTICATION
  // =============================================================================
  /**
   * Registration modes:
   * - 'open': Anyone can register (email+password and Google OAuth) - DEFAULT
   * - 'domain-restricted': Only Google OAuth for specific email domains
   * - 'invitation-only': Registration only via invitation link
   */
  auth: {
    registration: {
      mode: 'open' as const,
      // allowedDomains: ['yourcompany.com'], // Only for 'domain-restricted' mode
    },
    providers: {
      google: {
        enabled: false,
      },
    },
    /**
     * Login methods, in priority order. Core default = passwordless preset:
     * a one-time code by email + Google, no password field (needs an email
     * provider — RESEND_API_KEY — and GOOGLE_CLIENT_ID/SECRET for Google).
     *
     * Uncomment to switch to the classic email + password preset, or list both
     * (the first email method is the form shown first):
     */
    // methods: ['email-password', 'google'],
    // methods: ['email-otp', 'email-password', 'google'],

    /**
     * Password endpoints (sign-in/email, sign-up/email, reset). Left undeclared
     * they follow `methods` in production (off under the passwordless preset) and
     * stay on in development (dev keyring, `pnpm db:seed` users, Cypress).
     * Uncomment to keep password logins in production (API clients, test users):
     */
    // emailAndPassword: { enabled: true },

    /**
     * Session duration / renewal in seconds (defaults: 7 days, renewed daily).
     * Long-lived sessions for an installed PWA, for example:
     */
    // session: {
    //   expiresIn: 60 * 60 * 24 * 90, // 90 days
    //   updateAge: 60 * 60 * 24 * 7,  // renew weekly
    // },

    /**
     * Email OTP code lifetime (seconds) and length (digits) — defaults: 300
     * (5 minutes) / 6. Drives the `emailOTP` plugin, the login form's
     * countdown, and the OTP email's "expires in" notice together, so they
     * can't drift apart:
     */
    // otp: { expiresIn: 60 * 10, otpLength: 6 },
    /**
     * Whether Better Auth automatically sends the verification email on signup.
     *
     * - `true` (default): users get a "Verify Your Email Address" link email
     *   immediately when they sign up via `/api/auth/sign-up/email`.
     * - `false`: suppress the automatic email. Use this when your project
     *   verifies email ownership through other means (OTP code, invitation
     *   token, claim-account flow). The `sendVerificationEmail` function
     *   remains available — you can still trigger link-based verification
     *   explicitly when you need to.
     *
     * `requireEmailVerification: true` is enforced regardless: users with
     * `emailVerified: false` cannot sign in.
     */
    sendVerificationEmailOnSignup: true,
  },

  // =============================================================================
  // DOCUMENTATION
  // =============================================================================
  /**
   * Documentation system configuration
   *
   * Structure:
   * - public: User-facing documentation at /docs
   * - superadmin: Admin documentation at /superadmin/docs
   *
   * NOTE: Plugin docs are NOT in the registry - they are for developer reference only (IDE/LLM).
   */
  docs: {
    enabled: true,
    publicAccess: true,
    searchEnabled: true,
    breadcrumbs: true,
    public: {
      enabled: true,
      open: true,
      label: 'Documentation',
    },
    superadmin: {
      enabled: true,
      label: 'Admin Docs',
    },
  },

  // =============================================================================
  // MOBILE NAVIGATION
  // =============================================================================
  mobileNav: {
    /**
     * Bottom navigation bar items
     * Icon names use lucide-react icons (https://lucide.dev)
     */
    items: [
      {
        id: 'home',
        labelKey: 'common.mobileNav.home',
        href: '/dashboard',
        icon: 'Home',
        enabled: true,
      },
      {
        id: 'create',
        labelKey: 'common.mobileNav.create',
        icon: 'Plus',
        isCentral: true,
        action: 'quickCreate',
        enabled: true,
      },
      {
        id: 'settings',
        labelKey: 'common.mobileNav.settings',
        href: '/dashboard/settings',
        icon: 'Settings',
        enabled: true,
      },
      {
        id: 'more',
        labelKey: 'common.mobileNav.more',
        icon: 'Menu',
        action: 'moreSheet',
        enabled: true,
      },
    ],

    /**
     * "More" sheet secondary navigation items
     */
    moreSheetItems: [
      {
        id: 'profile',
        labelKey: 'common.navigation.profile',
        href: '/dashboard/settings/profile',
        icon: 'User',
        enabled: true,
      },
      {
        id: 'billing',
        labelKey: 'common.navigation.billing',
        href: '/dashboard/settings/billing',
        icon: 'CreditCard',
        enabled: true,
        requiresPermission: 'settings.billing',
      },
      {
        id: 'help',
        labelKey: 'common.navigation.help',
        href: '/support',
        icon: 'HelpCircle',
        enabled: false,
        external: true,
      },
    ],
  },
}

export default APP_CONFIG_OVERRIDES
