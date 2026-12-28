/**
 * NextSpark server startup, the public `@nextsparkjs/core/instrumentation` entry
 *
 * A project's `instrumentation.ts` re-exports `register` from here, or calls it
 * from its own `register()` before or after its own startup code. Next.js runs
 * it once when the server starts (not on every request), in development and
 * production. Initialization is idempotent - safe to call multiple times.
 *
 * @see https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 * A directory, not src/instrumentation.ts: see src/proxy/index.ts.
 *
 * @module core/instrumentation
 */

export async function register(): Promise<void> {
  // Only run on server (not during build or in edge runtime). Kept as an if block, not
  // an early return, so the bundler drops the imports below from the edge build.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // A demo never starts next to credentials of a real service. Names only, never a value
    if (process.env.NEXTSPARK_DEMO_MODE && process.env.NEXT_PHASE !== 'phase-production-build') {
      const { demoModeRefusal } = await import('../lib/demo/mode')
      const refusal = demoModeRefusal(process.env)
      if (refusal) {
        console.error(`[demo-mode] ${refusal} The server will not start.`)
        process.exit(1)
      }
    }

    // Sessions are signed with the secret the auth library resolves from BETTER_AUTH_SECRETS, BETTER_AUTH_SECRET or
    // AUTH_SECRET: a production server never starts without one, or with a template value or a short one. The next
    // build collects page data with NODE_ENV=production too, and the build's own readiness check judges it there.
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
      const { sessionSecretProblem } = await import('../lib/auth/readiness')
      const bad = sessionSecretProblem(process.env, { requirePresent: true })
      if (bad) {
        // Code and fixed message only, never the value
        console.error(`[auth-readiness] ${bad.code}: ${bad.message} The server will not start.`)
        process.exit(1)
      }
    }

    // NEXTSPARK_E2E_FIXED_OTP: no server starts with it on a production deployment (lib/auth/e2e-fixed-otp, #460);
    // wherever it starts it warns at every start, louder in a production build
    {
      const { isE2eFixedOtpSet, e2eFixedOtpRefusal, E2E_FIXED_OTP_ENV, E2E_FIXED_OTP_PRODUCTION_BUILD_WARNING } = await import('../lib/auth/e2e-fixed-otp')
      if (isE2eFixedOtpSet(process.env)) {
        const refusal = e2eFixedOtpRefusal(process.env)
        if (refusal) {
          console.error(`[auth] ${refusal.code}: ${refusal.message} The server will not start.`)
          process.exit(1)
        }
        console.warn(`[auth] ${E2E_FIXED_OTP_ENV} is set: email sign-in codes are the fixed one and no code email is sent. For end-to-end runs only.${process.env.NODE_ENV === 'production' ? ` ${E2E_FIXED_OTP_PRODUCTION_BUILD_WARNING}` : ''}`)
      }
    }

    // Re-validate login providers at startup: logs one safe error in production when none can work. Awaited for the
    // sample-password check's query (bounded by SAMPLE_ACCOUNTS_CHECK_WAIT_MS), so it ends before the first response
    try {
      const { logAuthReadinessAtStartup } = await import('../lib/auth/runtime-readiness')
      await logAuthReadinessAtStartup()
    } catch {
      // Fixed text only: what failed to load can carry configuration values
      console.error('[auth-readiness] startup readiness check could not run; per-request gates still apply')
    }

    // A misconfigured STORAGE_DRIVER, and the local driver's volume caveat, show at startup, not on the first upload
    // Without STORAGE_DRIVER there is nothing to check, so the storage module (and its drivers) is not loaded at all (#478)
    if (process.env.STORAGE_DRIVER?.trim()) {
      try {
        const { logStorageAtStartup } = await import('../lib/media/storage')
        logStorageAtStartup()
      } catch {
        console.error('[storage] startup storage check could not run; uploads still check it per request')
      }
    }

    // Production only: says when DATABASE_URL's role skips RLS, or applies RLS with no DATABASE_SERVICE_URL (#492). Awaited,
    // for RLS_CHECK_WAIT_MS at most, only in a project that sets security.requireRls: the server does not start then (#758)
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
      try {
        const [{ logRlsBypassAtStartup, RLS_CHECK_WAIT_MS }, { APP_CONFIG_MERGED }] = await Promise.all([import('../lib/rls-runtime'), import('../lib/config/config-sync')])
        const required = APP_CONFIG_MERGED.security?.requireRls === true
        const check = logRlsBypassAtStartup(undefined, process.env, required).then(refused => { if (refused) process.exit(1) })
        if (required) await Promise.race([check, new Promise<void>(resolve => { setTimeout(resolve, RLS_CHECK_WAIT_MS).unref?.() })])
      } catch {
        console.error('[rls] the startup check could not run')
      }
    }

    // Plugin onLoad hooks run here, once per server: the root layout of a cacheComponents project (layout.ppr.tsx)
    // never calls initializeAll() (#743). Idempotent and shared with layout.tsx, which still calls it. Not during
    // next build: onLoad is server runtime setup. A failure of the initialization itself (one plugin's onLoad error
    // is caught inside the service) stops the server: nothing else would initialize the plugins.
    if (process.env.NEXT_PHASE !== 'phase-production-build') {
      try {
        const { PluginService } = await import('../lib/services/plugin.service')
        await PluginService.initializeAll()
      } catch (error) {
        console.error(`[Instrumentation] Failed to initialize plugins (#743): ${error instanceof Error ? error.message : error}. The server will not start.`)
        throw error
      }
    }

    // MCP browser sign-in (#541), production only, not awaited: what its production gate refuses is said at start
    // (no Redis, or a database role that skips row-level security), not found out on the first OAuth request.
    // Nothing is loaded or asked in a project built without `features.mcpOAuth`, nor during next build.
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
      void import('../lib/mcp/oauth/built')
        .then(async ({ isMcpOAuthBuilt }) => {
          if (!isMcpOAuthBuilt()) return
          const { isMcpOAuthEnabled } = await import('../lib/mcp/oauth/config')
          if (!isMcpOAuthEnabled()) return
          const { mcpOAuthRefusedByGate } = await import('../lib/mcp/oauth/production-gate')
          await mcpOAuthRefusedByGate()
        })
        .catch(() => {})
    }

    console.log('[Instrumentation] Initializing scheduled actions system...')

    // A project whose work depends on the recurring actions sets scheduledActions.requireRecurringSeed: the server
    // waits for the seed and does not start without it (#435). Never during next build, which runs register() too.
    let requireSeed = false
    let seeding = false
    try {
      const { APP_CONFIG_MERGED } = await import('../lib/config/config-sync')
      // scheduledActions.enabled: false: no handlers, no recurring seed, and requireRecurringSeed has nothing to wait for
      if (APP_CONFIG_MERGED.scheduledActions?.enabled === false) {
        console.log('[Instrumentation] Scheduled actions are disabled (scheduledActions.enabled is false), skipping')
        return
      }
      requireSeed = Boolean(APP_CONFIG_MERGED.scheduledActions?.requireRecurringSeed) && process.env.NEXT_PHASE !== 'phase-production-build'
      const {
        initializeScheduledActions,
        initializeRecurringActions,
      } = await import('../lib/scheduled-actions')

      // Register scheduled action handlers (includes entity hooks for automatic scheduling)
      // This registers hooks like 'entity.contents.updated' that create scheduled actions
      initializeScheduledActions()

      if (requireSeed) {
        seeding = true
        await initializeRecurringActions()
        console.log('[Instrumentation] ✅ Scheduled action handlers initialized; recurring actions seeded')
      } else {
        // Seed the recurring scheduled actions (token refresh, cleanup jobs, etc.) without holding register():
        // Next.js serves nothing until it resolves, and after the first boot the seed only finds its rows already
        // there. Safe to run late or twice: scheduleRecurringAction is idempotent under an advisory lock, and the
        // cron only needs the handlers above. A failure is logged here and the next boot seeds again.
        void initializeRecurringActions().catch((error) => {
          console.warn(`[Instrumentation] ⚠️ Failed to seed recurring actions: ${error instanceof Error ? error.message : error}`)
        })
        console.log('[Instrumentation] ✅ Scheduled action handlers initialized; recurring actions seeding in the background')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : error
      if (requireSeed) {
        // the seed itself, or the handlers and the module before it: each says which
        const what = seeding ? 'Failed to seed recurring actions' : 'Failed to initialize scheduled actions'
        console.error(`[Instrumentation] ${what}: ${message}. scheduledActions.requireRecurringSeed is set: the server will not start.`)
        process.exit(1)
      }
      console.warn(`[Instrumentation] ⚠️ Failed to initialize scheduled actions: ${message}`)
      console.warn('[Instrumentation] Server will continue without recurring actions')
    }
  }
}
