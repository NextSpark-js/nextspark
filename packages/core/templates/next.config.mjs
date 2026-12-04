import createNextIntlPlugin from 'next-intl/plugin';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// For npm mode, use local i18n.ts that re-exports from @nextsparkjs/core
const withNextIntl = createNextIntlPlugin('./i18n.ts');

// The app's Next.js basePath. Next.js adds it to routes and to <Link>, and to
// nothing a header names: the CSP report endpoints below are URLs the browser
// resolves against the origin, so they carry it from here.
const basePath = '';

/**
 * Silences the Node built-ins that client bundles reach transitively, and points
 * `@nextsparkjs/registries` at the generated directory.
 *
 * Only webpack reads this, and either major can build with it: Next 15 by
 * default, Next 16 with `--webpack`. Turbopack resolves `@nextsparkjs/registries`
 * through the `paths` of tsconfig.json, which Next's webpack skips for imports
 * made from inside node_modules, as core's are, and leaves a Node built-in alone
 * unless client code imports it for real.
 */
const applyWebpackFallbacks = (config, { isServer }) => {
  if (!isServer) {
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      net: false,
      tls: false,
      crypto: false,
      path: false,
      os: false,
      stream: false,
      http: false,
      https: false,
      zlib: false,
      dns: false,
    }
  }

  // Add alias for @nextsparkjs/registries to fix ChunkLoadError
  config.resolve.alias = {
    ...config.resolve.alias,
    'pg-native': false,
    '@nextsparkjs/registries': path.resolve(__dirname, '.nextspark/registries'),
  }

  return config
}

/**
 * A visitor with no session cookie at all is sent to login before /superadmin and
 * /devtools render, with a 307. With Cache Components a page's prerendered shell
 * goes out with a 200 before core's server-side role check runs, so without this
 * the refusal would be a client-side redirect. It only looks at whether a cookie
 * is there: a signed-in user without the role still reaches core's check (and
 * src/proxy.ts), which decides. Better Auth names the cookie with the __Secure-
 * prefix over HTTPS and without it over HTTP; `missing` applies only when every
 * item is missing. Next.js adds basePath to source and destination; callbackUrl
 * is the path inside the app, as the proxy writes it.
 */
const SESSION_COOKIES = ['__Secure-better-auth.session_token', 'better-auth.session_token']
const ROLE_GATED_AREAS = ['superadmin', 'devtools']

const roleGatedAreaRedirects = () => {
  const missing = SESSION_COOKIES.map((key) => ({ type: 'cookie', key }))
  return ROLE_GATED_AREAS.flatMap((area) => [
    { source: `/${area}`, destination: `/login?callbackUrl=/${area}`, permanent: false, missing },
    { source: `/${area}/:path*`, destination: `/login?callbackUrl=/${area}/:path*`, permanent: false, missing },
  ])
}

/**
 * What the CSP allows for the analytics loaders of cookie consent (#272): the script and connect origins, and for Google
 * Analytics the image origins its pixel fallback uses. Nothing is added for a loader that is not configured. The loaders
 * read the same NEXT_PUBLIC_* variables as the defaults of `consent.loaders` in app.config; a loader set in app.config
 * only needs its origins added to the directives below by hand.
 */
const originOf = (url) => {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

const consentCspOrigins = (env = process.env) => {
  const origins = { script: [], connect: [], img: [] }
  if (env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN) {
    const plausible = originOf(env.NEXT_PUBLIC_PLAUSIBLE_SCRIPT_URL) ?? 'https://plausible.io'
    origins.script.push(plausible)
    origins.connect.push(plausible)
  }
  if (env.NEXT_PUBLIC_GA_MEASUREMENT_ID) {
    origins.script.push('https://www.googletagmanager.com')
    origins.connect.push('https://www.google-analytics.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com')
    origins.img.push('https://www.google-analytics.com', 'https://*.google-analytics.com', 'https://*.googletagmanager.com')
  }
  return origins
}

/**
 * Your own additions live in `next.config.extend.mjs` next to this file, which upgrades never touch. It is optional; without
 * it the config below is exactly what core ships. It default-exports an object with any of:
 *   headers:   rules (or a function returning them), added after core's, so for a path both match, your value of a header wins
 *   redirects: rules (or a function), added after core's
 *   rewrites:  an array, or `{ beforeFiles, afterFiles, fallback }` (or a function returning either); core has none
 *   csp:       `{ 'script-src': ['https://cdn.example.com'], ... }` sources appended to a directive of the Content-Security-Policy,
 *              or a directive core does not set. Nothing core allows is removed; to replace the policy, send your own
 *              Content-Security-Policy header in `headers`.
 */
const EXTENSION_FILE = 'next.config.extend.mjs'
const extensionError = (key, problem) => new Error(`${EXTENSION_FILE}: "${key}" ${problem}`)
const CSP_DIRECTIVE = /^[a-z-]+$/
const CSP_SOURCE = /^[\x21-\x7e]+$/

/** The extension's default export, checked: any problem stops the config with an error naming the file and the key. */
const loadExtension = async () => {
  const file = path.join(__dirname, EXTENSION_FILE)
  if (!fs.existsSync(file)) return {}
  const mod = await import(pathToFileURL(file).href)
  const named = Object.keys(mod).filter((key) => key !== 'default')
  if (named.length > 0) throw extensionError(named[0], 'is a named export; export one object with export default { headers, redirects, rewrites, csp }')
  const value = mod.default
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw extensionError('default', 'must be an object: export default { headers, redirects, rewrites, csp }')
  }
  for (const key of Object.keys(value)) {
    if (!['headers', 'redirects', 'rewrites', 'csp'].includes(key)) throw extensionError(key, 'is not a known key (headers, redirects, rewrites, csp)')
  }
  if (value.csp !== undefined) {
    if (typeof value.csp !== 'object' || value.csp === null || Array.isArray(value.csp)) throw extensionError('csp', "must be an object of directive names to sources: { 'script-src': ['https://cdn.example.com'] }")
    for (const [name, sources] of Object.entries(value.csp)) {
      if (!CSP_DIRECTIVE.test(name)) throw extensionError(`csp.${name}`, 'is not a directive name (lowercase letters and hyphens, for example script-src)')
      const list = typeof sources === 'string' ? [sources] : sources
      if (!Array.isArray(list) || list.length === 0) throw extensionError(`csp.${name}`, 'must be a source or a non-empty array of sources')
      for (const source of list) {
        if (typeof source !== 'string' || !CSP_SOURCE.test(source) || /[;,]/.test(source)) throw extensionError(`csp.${name}`, `has an invalid source ${JSON.stringify(source)}: one source per entry, with no spaces, ";" or ","`)
      }
    }
  }
  return value
}
const extension = await loadExtension()

/** The rules of one key: a value or a function returning one, checked to be an array (rewrites may also be Next's { beforeFiles, afterFiles, fallback }). */
const resolveRules = async (key, value) => {
  const rules = typeof value === 'function' ? await value() : value
  if (rules === undefined) return []
  if (Array.isArray(rules)) return rules
  if (key === 'rewrites' && typeof rules === 'object' && rules !== null) {
    for (const [phase, list] of Object.entries(rules)) {
      if (!['beforeFiles', 'afterFiles', 'fallback'].includes(phase) || !Array.isArray(list)) throw extensionError(`rewrites.${phase}`, 'must be beforeFiles, afterFiles or fallback, each an array of rewrites')
    }
    return rules
  }
  throw extensionError(key, key === 'rewrites' ? 'must be an array of rewrites or { beforeFiles, afterFiles, fallback }' : 'must be an array of rules')
}

/** Appends `additions` to the matching directives of `directives` (an array of "name sources" strings), skipping sources already there. */
const addCspSources = (directives, additions = {}) => {
  const result = [...directives]
  for (const [name, sources] of Object.entries(additions)) {
    const extra = [sources].flat()
    const index = result.findIndex((directive) => directive.split(' ')[0] === name)
    if (index === -1) {
      result.push([name, ...extra].join(' '))
      continue
    }
    const present = result[index].split(' ').slice(1)
    // 'none' cannot be combined with a source: adding one replaces it
    const kept = present.length === 1 && present[0] === "'none'" ? [] : present
    result[index] = [name, ...kept, ...extra.filter((source) => !kept.includes(source))].join(' ')
  }
  return result
}

/**
 * Next.js reads and keeps up to `experimental.proxyClientMaxBodySize` of every request body that goes through the proxy
 * (src/proxy.ts), 10 MB unless it is raised, and a larger body reaches the route cut, so it does not parse. A file the media
 * library allows above 10 MB (`media.maxSizeMB`, `maxSizeImageMB` or `maxSizeVideoMB` in config/app.config.ts) would be
 * refused at the server upload, so the limit is the biggest of them plus 1 MB for the rest of the multipart body (#660). It
 * stays 11 MB when none is above 10, or when the file cannot be read (a project without `jiti`, a config that does not load).
 */
const proxyBodyLimitMB = async () => {
  const fallback = 11
  try {
    const file = path.join(__dirname, 'config', 'app.config.ts')
    if (!fs.existsSync(file)) return fallback
    const { createJiti } = await import('jiti')
    const mod = await createJiti(import.meta.url, { fsCache: false, moduleCache: false, interopDefault: true }).import(file)
    const media = (mod?.APP_CONFIG_OVERRIDES ?? mod?.default ?? mod)?.media ?? {}
    const sizes = [media.maxSizeMB, media.maxSizeImageMB, media.maxSizeVideoMB].filter((size) => Number.isFinite(size) && size > 0)
    return Math.ceil(Math.max(10, ...sizes)) + 1
  } catch {
    return fallback
  }
}
const proxyClientMaxBodySize = `${await proxyBodyLimitMB()}mb`

/** @type {import('next').NextConfig} */
const nextConfig = {
  basePath,
  // No `X-Powered-By: Next.js` on responses
  poweredByHeader: false,
  // Cache Components + PPR is the default rendering mode. For legacy ISR, remove this line or set it to false.
  cacheComponents: true,
  // `true` doubled the RSC payload in authenticated documents on Next.js 16.4.5, so it stays false (see CHANGELOG); unset warns
  partialPrefetching: false,
  // `next dev` under an AI agent would append its agent-rules block to the tracked AGENTS.md (Next 16.3+); the project's
  // own AGENTS.md is the guidance, and the tree stays clean
  agentRules: false,
  transpilePackages: ['@nextsparkjs/core'],
  serverExternalPackages: ['handlebars'],
  turbopack: {
    root: __dirname,
  },
  experimental: {
    externalDir: true,
    proxyClientMaxBodySize,
  },
  // Include markdown files in Vercel deployment for dynamic file reads
  // Required because fs.readFileSync() reads are not automatically traced
  outputFileTracingIncludes: {
    '/docs/**/*': ['./docs/**/*', './plugins/*/docs/**/*'],
    '/superadmin/docs/**/*': ['./docs/**/*', './plugins/*/docs/**/*'],
    '/devtools/tests/**/*': ['./tests/**/*', './plugins/*/tests/**/*'],
    // nodemailer (EMAIL_PROVIDER=smtp) and aws4fetch (STORAGE_DRIVER=s3) are imported at runtime past the
    // bundler, so the tracer cannot see them; without this `output: 'standalone'` leaves them out. Each glob
    // matches nothing when its package is not installed.
    '/**/*': ['./node_modules/nodemailer/**/*', './node_modules/aws4fetch/**/*'],
  },
  // Optimize imports from @nextsparkjs/core to reduce bundle size and improve tree-shaking
  modularizeImports: {
    '@nextsparkjs/core/components/ui': {
      transform: '@nextsparkjs/core/components/ui/{{member}}',
    },
    '@nextsparkjs/core/hooks': {
      transform: '@nextsparkjs/core/hooks/{{member}}',
    },
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    // Hosts the server may fetch and resize through /_next/image.
    // Keep this list to the exact hosts you use.
    remotePatterns: [
      // Google profile pictures shown for accounts that sign in with Google.
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
        pathname: '/**',
      },
      // Examples: add the exact host of your own store, e.g. your Vercel Blob store
      // (`<store-id>.public.blob.vercel-storage.com`) once uploads use it.
      // { protocol: 'https', hostname: '<store-id>.public.blob.vercel-storage.com', pathname: '/**' },
      // { protocol: 'https', hostname: '<project-ref>.supabase.co', pathname: '/**' },
      // { protocol: 'https', hostname: 'res.cloudinary.com', pathname: '/<cloud-name>/**' },
      // { protocol: 'https', hostname: 'images.unsplash.com', pathname: '/**' },
    ],
  },
  // Next.js sets TURBOPACK before it loads this file whenever Turbopack builds
  // (on 15 with --turbopack, on 16 unless given --webpack), and next-intl picks
  // its own webpack or Turbopack setup from the same variable.
  ...(process.env.TURBOPACK ? {} : { webpack: applyWebpackFallbacks }),
  // The project's own redirects come from next.config.extend.mjs, after these.
  async redirects() {
    return [...roleGatedAreaRedirects(), ...(await resolveRules('redirects', extension.redirects))]
  },
  ...(extension.rewrites ? { async rewrites() { return resolveRules('rewrites', extension.rewrites) } } : {}),
  async headers() {
    const isProduction = process.env.NODE_ENV === 'production';

    // Image hosts the browser may load directly (CSP img-src). The server only fetches the hosts in
    // images.remotePatterns above; add a host there too when next/image should serve it.
    // NOTE: Wildcard patterns (*.public.blob.vercel-storage.com, *.supabase.co, *.cloudinary.com)
    // allow images from any account on these services for development flexibility.
    // For production with stricter security, consider restricting to specific account subdomains.
    const allowedImageDomains = [
      'https://lh3.googleusercontent.com',
      'https://*.public.blob.vercel-storage.com',
      'https://images.unsplash.com',
      'https://upload.wikimedia.org',
      'https://i.pravatar.cc',
      'https://*.supabase.co',
      'https://*.cloudinary.com',
    ].join(' ');

    // CSP directives
    // Note: 'unsafe-inline' for styles is required by many UI libraries including shadcn/ui
    // Note: 'unsafe-eval' is required by Next.js in development for hot reload
    //
    // SECURITY NOTE: 'unsafe-inline' for scripts
    // ==========================================
    // 'unsafe-inline' is required because:
    // 1. Next.js injects inline scripts for hydration and routing
    // 2. Many React patterns rely on inline event handlers
    // 3. Implementing nonces requires middleware changes and affects all components
    //
    // To implement nonce-based CSP (stricter security):
    // 1. Create middleware to generate nonce per request
    // 2. Pass nonce to all Script components: <Script nonce={nonce} />
    // 3. Update CSP: script-src 'self' 'nonce-${nonce}'
    // See: https://nextjs.org/docs/app/building-your-application/configuring/content-security-policy
    const consent = consentCspOrigins()
    const withConsent = (list) => list.map((origin) => ` ${origin}`).join('')
    // Stripe's origins only for a project with Stripe keys at build time (billing on). Checkout and the customer portal
    // are Stripe-hosted pages and need none; code of your own that loads Stripe.js without them at build adds the
    // origins in next.config.extend.mjs (`csp`).
    const stripe = Boolean(process.env.STRIPE_SECRET_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
    const cspDirectives = [
      "default-src 'self'",
      // unsafe-inline required for Next.js hydration; unsafe-eval only in dev for hot reload
      `script-src 'self' 'unsafe-inline'${!isProduction ? " 'unsafe-eval'" : ''}${stripe ? ' https://js.stripe.com' : ''}${withConsent(consent.script)}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: ${allowedImageDomains}${withConsent(consent.img)}`,
      "font-src 'self' data:",
      // wss: needed for Next.js hot reload in development
      `connect-src 'self'${stripe ? ' https://api.stripe.com' : ''}${!isProduction ? ' wss:' : ''}${withConsent(consent.connect)}`,
      `frame-src 'self'${stripe ? ' https://js.stripe.com https://hooks.stripe.com' : ''}`,
      // Allow embedding in iframes from same origin (needed for page builder preview)
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      // CSP violation reporting - sends violations to /api/csp-report
      // report-uri is deprecated but has wider browser support
      // report-to is the modern replacement (configured via Reporting-Endpoints header)
      `report-uri ${basePath}/api/csp-report`,
      "report-to csp-endpoint",
    ];
    const mergedCsp = addCspSources(cspDirectives, extension.csp)

    // Security headers for all routes
    const securityHeaders = [
      // Reporting API endpoint for modern browsers (used by report-to CSP directive)
      {
        key: 'Reporting-Endpoints',
        value: `csp-endpoint="${basePath}/api/csp-report"`
      },
      {
        key: 'X-Content-Type-Options',
        value: 'nosniff'
      },
      {
        // SAMEORIGIN allows same-origin iframes (needed for page builder preview)
        key: 'X-Frame-Options',
        value: 'SAMEORIGIN'
      },
      {
        key: 'Referrer-Policy',
        value: 'strict-origin-when-cross-origin'
      },
      {
        key: 'Permissions-Policy',
        value: 'camera=(), microphone=(), geolocation=()'
      },
      {
        key: 'Content-Security-Policy',
        value: mergedCsp.join('; ')
      },
    ];

    // HSTS only in production (a browser ignores it over plain http). `preload` only when the project opts in with
    // NEXTSPARK_HSTS_PRELOAD=true at build time, before submitting the domain to https://hstspreload.org
    if (isProduction) {
      securityHeaders.push({
        key: 'Strict-Transport-Security',
        value: `max-age=31536000; includeSubDomains${process.env.NEXTSPARK_HSTS_PRELOAD === 'true' ? '; preload' : ''}`
      });
    }

    return [
      // Security headers for all routes
      {
        source: '/:path*',
        headers: securityHeaders
      },
      ...(await resolveRules('headers', extension.headers)),
      // No CORS headers here: core's API routes answer CORS per request (addCorsHeaders), so the
      // origins in api.cors.allowedOrigins and CORS_ADDITIONAL_ORIGINS get their grant in production too
    ]
  },
}

export default withNextIntl(nextConfig)
