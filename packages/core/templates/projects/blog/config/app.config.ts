/**
 * Blog Theme - Application Configuration
 *
 * Multi-author blog platform with single-user mode.
 * Each author has their own isolated team but content is aggregated publicly.
 */

export const APP_CONFIG_OVERRIDES = {
  // In production, the server does not start when DATABASE_URL connects as a role that skips the row-level security of
  // the database (its owner, for example). Development is not affected. How to connect: docs/10-backend/03-rls-policies.md of NextSpark, "Runtime role + cutover".
  security: { requireRls: true },

  // Mount React Query and the toaster per route group, so public pages do not load them. Set 'root' to mount them in the root layout again.
  providers: { scope: 'groups' },

  // =============================================================================
  // APPLICATION METADATA
  // =============================================================================
  // The blog's name: the navbar, footer, titles, og:site_name, feed and llms.txt read it. The description of the home and
  // llms.txt is the translated `blog.publicFeed.subtitle`; set `description` here to replace it (it is part of the client
  // config, so it adds its few bytes to every page)
  app: {
    name: 'My Blog',
    version: '2.0.0',
  },

  // =============================================================================
  // TEAMS CONFIGURATION - SINGLE USER MODE
  // =============================================================================
  /**
   * Single-user mode:
   * - No team switching
   * - No invitations
   * - No team creation
   * - Each author has their personal team
   * - Content aggregates publicly across all authors
   */
  teams: {
    mode: 'single-user' as const,
    options: {
      maxTeamsPerUser: 1,
      maxMembersPerTeam: 1,
      allowLeaveAllTeams: false,
    },
  },

  // =============================================================================
  // REGISTRATION
  // =============================================================================
  /**
   * Who can publish on this blog: every account has its own team and can publish on the public site, so registration
   * is closed by default (#721).
   *
   * - The first account needs no invitation: while no team exists (a production database has no sample data), the first
   *   sign-up creates the owner and their team. After that registration is closed: this template uses the 'single-user'
   *   teams mode, which has no invitations. Existing accounts sign in as usual.
   * - Local development: the sample authors come with the sample-data migrations; sign in with the dev keyring
   *   (config/dev.config.ts).
   * - To add authors, set mode to 'open' while they sign up (the value is in the client build, so rebuild) and set it back
   *   afterwards; or create the project with --teams single-tenant, which has invitations. See
   *   docs/06-authentication/11-registration-modes.md.
   */
  auth: {
    registration: {
      mode: 'invitation-only' as const,
    },
  },

  // =============================================================================
  // TOPBAR CONFIGURATION
  // =============================================================================
  topbar: {
    features: {
      quickCreate: true,
      search: false, // No search in MVP
      help: false,
      theme: true,
      superadmin: false,
      userMenu: true,
    },
  },

  // =============================================================================
  // SETTINGS PAGES CONFIGURATION
  // =============================================================================
  settings: {
    pages: {
      profile: { enabled: true, order: 1 },
      billing: { enabled: true, order: 2 }, // Billing enabled for Pro/Enterprise plans
      apiKeys: { enabled: false },
      password: { enabled: true, order: 3 },
      teams: { enabled: false }, // Hidden in single-user mode
    },
  },

  // =============================================================================
  // INTERNATIONALIZATION
  // =============================================================================
  i18n: {
    supportedLocales: ['en', 'es'],
    defaultLocale: 'en' as const,
    namespaces: [
      'common',
      'dashboard',
      'settings',
      'auth',
      'public',
      'validation',
      // Theme specific
      'posts',
      'blog',
    ],
  },

  // =============================================================================
  // API CONFIGURATION
  // =============================================================================
  api: {
    cors: {
      // Theme-specific CORS origins (extends core defaults, does not replace)
      // No additional origins needed for blog theme - uses core defaults
      additionalOrigins: {
        development: [],
        production: [],
      },
    },
  },

  // =============================================================================
  // DOCUMENTATION
  // =============================================================================
  docs: {
    enabled: true,
    // Off: a blog has no public documentation, and an empty /docs page is thin content for search engines (/docs asks for a session)
    publicAccess: false,
    searchEnabled: true,
    breadcrumbs: true,
    public: {
      enabled: true,
      open: true,
      label: "Blog Theme",
    },
    superadmin: {
      enabled: true,
      open: false,
      label: "Admin Docs",
    },
  },

  // =============================================================================
  // SCHEDULED ACTIONS
  // =============================================================================
  scheduledActions: {
    enabled: true,
    retentionDays: 7,
    batchSize: 10,
    defaultTimeout: 30000,
  },

  // =============================================================================
  // MOBILE NAVIGATION
  // =============================================================================
  mobileNav: {
    items: [
      {
        id: 'home',
        labelKey: 'common.mobileNav.home',
        href: '/dashboard',
        icon: 'Home',
        enabled: true,
      },
      {
        id: 'posts',
        labelKey: 'posts.title',
        href: '/dashboard/posts',
        icon: 'FileText',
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
        id: 'view-blog',
        labelKey: 'blog.viewBlog',
        href: '/',
        icon: 'ExternalLink',
        enabled: true,
      },
    ],
    moreSheetItems: [
      {
        id: 'profile',
        labelKey: 'common.navigation.profile',
        href: '/dashboard/settings/profile',
        icon: 'User',
        enabled: true,
      },
    ],
  },

  // =============================================================================
  // DEV KEYRING - MOVED TO dev.config.ts
  // =============================================================================
  // DevKeyring configuration has been moved to config/dev.config.ts
  // This separates development-only settings from production configuration.
}
