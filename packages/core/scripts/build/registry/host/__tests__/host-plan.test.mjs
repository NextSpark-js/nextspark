import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { CoreRouteManifestError, loadCoreRouteManifest, loadProtectedTargets } from '../core-routes.mjs'
import { HostPlanError, PLAN_DIAGNOSTICS, planHost, resolveHostPlan } from '../plan.mjs'

const PAGE = 'export default function Page() { return null }\n'
const ROUTE = 'export async function GET() { return Response.json({}) }\n'

function project(files) {
  const root = mkdtempSync(join(tmpdir(), 'nextspark-host-plan-'))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

const core = (target, kind = 'page', extra = {}) => ({ kind, target, specifier: `@nextsparkjs/core/routes/${target.replace(/\.tsx?$/, '')}`, file: `/core/${target}`, protected: false, ...extra })

const summary = routes => routes.map(route => `${route.target} <- ${route.origin}:${route.specifier}${route.overrides ? ` (overrides ${route.overrides})` : ''}`)

test('core < plugin < project: a higher layer replaces a lower one at the same route file', () => {
  const { root, cleanup } = project({
    'templates/about/page.tsx': PAGE,
    'templates/pricing/page.tsx': PAGE,
    'api/notes/route.ts': ROUTE,
    'plugins/blog/templates/about/page.tsx': PAGE,
    'plugins/blog/templates/blog/page.tsx': PAGE,
    'plugins/blog/api/posts/route.ts': ROUTE,
  })
  try {
    const routes = resolveHostPlan({
      coreRoutes: [core('layout.tsx', 'layout'), core('about/page.tsx'), core('blog/page.tsx'), core('page.tsx')],
      plugins: [{ name: 'blog', root: join(root, 'plugins/blog'), importBase: '@/plugins/blog' }],
      project: { root },
    })
    assert.deepEqual(summary(routes), [
      'about/page.tsx <- project:@/templates/about/page (overrides plugins/blog/templates/about/page.tsx)',
      'api/notes/route.ts <- project:@/api/notes/route',
      'api/plugins/blog/posts/route.ts <- plugin:@/plugins/blog/api/posts/route',
      'blog/page.tsx <- plugin:@/plugins/blog/templates/blog/page (overrides core route @nextsparkjs/core/routes/blog/page)',
      'layout.tsx <- core:@nextsparkjs/core/routes/layout',
      'page.tsx <- core:@nextsparkjs/core/routes/page',
      'pricing/page.tsx <- project:@/templates/pricing/page',
    ])
    assert.equal(routes.find(route => route.target === 'about/page.tsx').file, join(root, 'templates/about/page.tsx'))
  } finally {
    cleanup()
  }
})

test('a project robots.ts replaces the robots route core ships (#214)', () => {
  const { root, cleanup } = project({ 'templates/robots.ts': 'export default function robots() { return { rules: { userAgent: "*", disallow: "/" } } }\n' })
  try {
    const routes = resolveHostPlan({ coreRoutes: [core('robots.ts', 'robots')], plugins: [], project: { root } })
    assert.deepEqual(summary(routes), ['robots.ts <- project:@/templates/robots (overrides core route @nextsparkjs/core/routes/robots)'])
  } finally {
    cleanup()
  }
})

test('the extension does not decide the slot: templates/about/page.ts replaces core about/page.tsx', () => {
  const { root, cleanup } = project({ 'templates/about/page.ts': PAGE })
  try {
    const routes = resolveHostPlan({ coreRoutes: [core('about/page.tsx')], project: { root } })
    assert.deepEqual(summary(routes), ['about/page.ts <- project:@/templates/about/page (overrides core route @nextsparkjs/core/routes/about/page)'])
  } finally {
    cleanup()
  }
})

test('two project files for one route are a collision naming both sources', () => {
  const { root, cleanup } = project({ 'templates/api/notes/route.ts': ROUTE, 'api/notes/route.ts': ROUTE, 'templates/x/page.tsx': PAGE, 'templates/x/page.ts': PAGE })
  try {
    const { diagnostics } = planHost({ coreRoutes: [], project: { root } })
    assert.deepEqual(diagnostics.map(d => [d.code, d.sources]), [
      [PLAN_DIAGNOSTICS.COLLISION, ['api/notes/route.ts', 'templates/api/notes/route.ts']],
      [PLAN_DIAGNOSTICS.COLLISION, ['templates/x/page.ts', 'templates/x/page.tsx']],
    ])
    assert.match(diagnostics[0].message, /src\/app\/api\/notes\/route\.ts: two project files provide this route: api\/notes\/route\.ts and templates\/api\/notes\/route\.ts/)
    assert.throws(() => resolveHostPlan({ coreRoutes: [], project: { root } }), HostPlanError)
  } finally {
    cleanup()
  }
})

test('two plugins providing one route collide, naming both plugins', () => {
  const { root, cleanup } = project({ 'plugins/a/templates/shop/page.tsx': PAGE, 'plugins/b/templates/shop/page.tsx': PAGE })
  try {
    const plugins = ['b', 'a'].map(name => ({ name, root: join(root, 'plugins', name), importBase: `@/plugins/${name}` }))
    const { diagnostics } = planHost({ coreRoutes: [core('shop/page.tsx')], plugins, project: { root: join(root, 'none') } })
    assert.equal(diagnostics.length, 1)
    assert.equal(diagnostics[0].code, PLAN_DIAGNOSTICS.COLLISION)
    assert.deepEqual(diagnostics[0].sources, ['plugins/a/templates/shop/page.tsx', 'plugins/b/templates/shop/page.tsx'])
    assert.match(diagnostics[0].message, /two plugins provide this route: plugins\/a\/templates\/shop\/page\.tsx and plugins\/b\/templates\/shop\/page\.tsx/)
  } finally {
    cleanup()
  }
})

test('a plugin or project file over a protected core route is refused, naming both', () => {
  const { root, cleanup } = project({ 'plugins/a/templates/dashboard/layout.tsx': PAGE, 'templates/dashboard/layout.tsx': PAGE })
  try {
    const { routes, diagnostics } = planHost({
      coreRoutes: [core('dashboard/layout.tsx', 'layout', { protected: true })],
      plugins: [{ name: 'a', root: join(root, 'plugins/a'), importBase: '@/plugins/a' }],
      project: { root },
    })
    assert.deepEqual(diagnostics.map(d => [d.code, d.sources]), [
      [PLAN_DIAGNOSTICS.PROTECTED, ['core route @nextsparkjs/core/routes/dashboard/layout', 'templates/dashboard/layout.tsx']],
      [PLAN_DIAGNOSTICS.PROTECTED, ['core route @nextsparkjs/core/routes/dashboard/layout', 'plugins/a/templates/dashboard/layout.tsx']],
    ])
    assert.match(diagnostics[1].message, /plugins\/a\/templates\/dashboard\/layout\.tsx would replace the protected core route @nextsparkjs\/core\/routes\/dashboard\/layout/)
    assert.equal(routes[0].origin, 'core')
  } finally {
    cleanup()
  }
})

test('a page and a Route Handler left in one directory conflict', () => {
  const { root, cleanup } = project({ 'templates/feed/route.ts': ROUTE })
  try {
    const { diagnostics } = planHost({ coreRoutes: [core('feed/page.tsx')], project: { root } })
    assert.deepEqual(diagnostics.map(d => d.code), [PLAN_DIAGNOSTICS.PAGE_ROUTE_CONFLICT])
    assert.deepEqual(diagnostics[0].sources, ['core route @nextsparkjs/core/routes/feed/page', 'templates/feed/route.ts'])
  } finally {
    cleanup()
  }
})

test('only route files are planned: components, tests, dotfiles and node_modules are ignored', () => {
  const { root, cleanup } = project({
    'templates/blog/page.tsx': PAGE,
    'templates/blog/components/Card.tsx': PAGE,
    'templates/blog/page.test.tsx': PAGE,
    'templates/blog/page.meta.ts': 'export const x = 1\n',
    'templates/.hidden/page.tsx': PAGE,
    'templates/node_modules/x/page.tsx': PAGE,
    'templates/blog/opengraph-image2.tsx': PAGE,
  })
  try {
    assert.deepEqual(resolveHostPlan({ coreRoutes: [], project: { root } }).map(route => `${route.kind}:${route.target}`), ['opengraph-image:blog/opengraph-image2.tsx', 'page:blog/page.tsx'])
  } finally {
    cleanup()
  }
})

test('cache-mode suffixes are separate slots only for a host that declares the modes', () => {
  const { root, cleanup } = project({ 'templates/isr/page.isr.tsx': PAGE, 'templates/cached/page.cc.tsx': PAGE })
  try {
    assert.deepEqual(resolveHostPlan({ coreRoutes: [], project: { root } }), [])
    assert.deepEqual(resolveHostPlan({ coreRoutes: [], project: { root }, modes: ['isr', 'cc'] }).map(route => [route.target, route.mode]), [
      ['cached/page.cc.tsx', 'cc'],
      ['isr/page.isr.tsx', 'isr'],
    ])
  } finally {
    cleanup()
  }
})

test('a symlinked route source is reported, not followed', () => {
  const { root, cleanup } = project({ 'elsewhere/page.tsx': PAGE })
  try {
    mkdirSync(join(root, 'templates/linked'), { recursive: true })
    symlinkSync(join(root, 'elsewhere/page.tsx'), join(root, 'templates/linked/page.tsx'))
    const { routes, diagnostics } = planHost({ coreRoutes: [], project: { root } })
    assert.deepEqual(routes, [])
    assert.deepEqual(diagnostics.map(d => d.code), [PLAN_DIAGNOSTICS.SOURCE_SYMLINK])
  } finally {
    cleanup()
  }
})

test('the plan is deterministic: input order does not change it', () => {
  const { root, cleanup } = project({ 'templates/b/page.tsx': PAGE, 'templates/a/page.tsx': PAGE, 'plugins/z/api/x/route.ts': ROUTE, 'plugins/y/api/x/route.ts': ROUTE })
  try {
    const plugins = ['z', 'y'].map(name => ({ name, root: join(root, 'plugins', name), importBase: `@/plugins/${name}` }))
    const coreRoutes = [core('b/page.tsx'), core('layout.tsx', 'layout'), core('Z/page.tsx')]
    const one = resolveHostPlan({ coreRoutes, plugins, project: { root } })
    const two = resolveHostPlan({ coreRoutes: [...coreRoutes].reverse(), plugins: [...plugins].reverse(), project: { root } })
    assert.deepEqual(one, two)
    // Code-unit order (uppercase first), not locale order
    assert.deepEqual(one.map(route => route.target), ['Z/page.tsx', 'a/page.tsx', 'api/plugins/y/x/route.ts', 'api/plugins/z/x/route.ts', 'b/page.tsx', 'layout.tsx'])
  } finally {
    cleanup()
  }
})

test('loadCoreRouteManifest: null without a manifest; entries validated; files resolved; protection applied', async () => {
  const { root, cleanup } = project({
    'src/routes/manifest.json': JSON.stringify([
      { kind: 'layout', target: 'layout.tsx', specifier: '@nextsparkjs/core/routes/layout' },
      { kind: 'page', target: 'dashboard/page.tsx', specifier: '@nextsparkjs/core/routes/dashboard/page', protected: true },
    ]),
    'src/routes/layout.tsx': PAGE,
    'dist/routes/dashboard/page.js': PAGE,
    'package.json': JSON.stringify({ name: '@nextsparkjs/core', exports: { './routes/*': { types: './dist/routes/*.d.ts', import: './dist/routes/*.js' } } }),
  })
  try {
    assert.equal(await loadCoreRouteManifest({ coreRoot: join(root, 'missing') }), null)
    const manifest = await loadCoreRouteManifest({ coreRoot: root })
    assert.match(manifest.hash, /^[0-9a-f]{64}$/)
    assert.deepEqual(manifest.routes.map(route => [route.target, route.file.slice(root.length), route.protected]), [
      ['layout.tsx', '/src/routes/layout.tsx', false],
      ['dashboard/page.tsx', '/dist/routes/dashboard/page.js', true],
    ])
    await assert.rejects(loadCoreRouteManifest({ coreRoot: root, entries: [{ kind: 'pagee', target: '../x', specifier: '' }] }), error => {
      assert.ok(error instanceof CoreRouteManifestError)
      assert.equal(error.problems.length, 3)
      return true
    })
    await assert.rejects(loadCoreRouteManifest({ coreRoot: root, entries: [{ kind: 'page', target: 'x/page.tsx', specifier: '@nextsparkjs/core/routes/nowhere' }] }), /no module found for @nextsparkjs\/core\/routes\/nowhere/)
  } finally {
    cleanup()
  }
})

test("core's PROTECTED_PATHS are protected targets (any protection level)", async () => {
  const coreRoot = join(import.meta.dirname, '../../../../..')
  const isProtected = await loadProtectedTargets(coreRoot)
  assert.equal(isProtected('dashboard/layout.tsx'), true)
  assert.equal(isProtected('layout.tsx'), true)
  assert.equal(isProtected('about/page.tsx'), false)
})

test('core route variants: variants.json replaces entries by target only when the host has cacheComponents on', async () => {
  const { root, cleanup } = project({
    'src/routes/manifest.json': JSON.stringify([
      { kind: 'layout', target: 'layout.tsx', specifier: '@nextsparkjs/core/routes/layout' },
      { kind: 'page', target: 'page.tsx', specifier: '@nextsparkjs/core/routes/page' },
    ]),
    'src/routes/variants.json': JSON.stringify({ cacheComponents: [{ kind: 'layout', target: 'layout.tsx', specifier: '@nextsparkjs/core/routes/layout.ppr' }] }),
    'src/routes/layout.tsx': PAGE,
    'src/routes/layout.ppr.tsx': PAGE,
    'src/routes/page.tsx': PAGE,
  })
  try {
    const specifiers = manifest => manifest.routes.map(route => `${route.target}=${route.specifier}`)
    const off = await loadCoreRouteManifest({ coreRoot: root, cacheComponents: false })
    const unknown = await loadCoreRouteManifest({ coreRoot: root })
    const on = await loadCoreRouteManifest({ coreRoot: root, cacheComponents: true })
    assert.deepEqual(specifiers(off), ['layout.tsx=@nextsparkjs/core/routes/layout', 'page.tsx=@nextsparkjs/core/routes/page'])
    assert.deepEqual(specifiers(unknown), specifiers(off))
    assert.deepEqual(specifiers(on), ['layout.tsx=@nextsparkjs/core/routes/layout.ppr', 'page.tsx=@nextsparkjs/core/routes/page'])
    assert.equal(on.routes[0].file, join(root, 'src/routes/layout.ppr.tsx'))
    assert.deepEqual(on.variantsApplied, ['layout.tsx'])
    assert.notEqual(on.hash, off.hash, 'the setting is part of the input hash')

    for (const [variants, expected] of [
      [{ cacheComponents: [{ kind: 'page', target: 'nowhere/page.tsx', specifier: '@nextsparkjs/core/routes/x' }] }, /replaces no manifest entry/],
      [{ cacheComponents: [{ kind: 'page', target: 'layout.tsx', specifier: '@nextsparkjs/core/routes/x' }] }, /kind page differs from the manifest's layout/],
      [{ turbo: [] }, /unknown setting "turbo"/],
    ]) {
      await assert.rejects(loadCoreRouteManifest({ coreRoot: root, variants, cacheComponents: false }), expected)
    }
  } finally {
    cleanup()
  }
})

test("readArchivesInPlace reads the real value of the key in 14 forms, or stops with a message; none ends in a wrong value in silence", async () => {
  const { readArchivesInPlace } = await import('../prepare.mjs')
  const file = body => `export const APP_CONFIG_OVERRIDES = {\n${body}\n}\n`
  const cases = [
    ['no file', null, false],
    ['absent', file("  app: { name: 'x' },"), false],
    ['literal true', file('  publicArchivesInPlace: true,'), true],
    ['literal false', file('  publicArchivesInPlace: false,'), false],
    ['true as const', file('  publicArchivesInPlace: true as const,'), true],
    ['commented out', file('  // publicArchivesInPlace: true,'), false],
    ['quoted key', file("  'publicArchivesInPlace': true,"), true],
    ['a url with // on the same line', file("  cdn: '//cdn.example.com', publicArchivesInPlace: true,"), true],
    ['a /api/* string before a block comment', file("  exclude: ['/api/*'], /* later */ publicArchivesInPlace: true,"), true],
    ['the text inside a string', file("  note: 'publicArchivesInPlace: true',"), false],
    ['the key in another object', file('  other: { publicArchivesInPlace: true },'), false],
    ['repeated key, the last wins', file('  publicArchivesInPlace: true,\n  publicArchivesInPlace: false,'), false],
    ['variable', file('  publicArchivesInPlace: flag,'), /must be the literal true or false \(found flag\)/],
    ['expression', file('  publicArchivesInPlace: true && false,'), /found true && false/],
    ['shorthand', file('  publicArchivesInPlace,'), /found a shorthand property/],
    ['a spread (development warns when the merged config says true)', file('  ...shared,'), false],
    ['a spread before the key', file('  ...shared,\n  publicArchivesInPlace: true,'), true],
    ['a spread after the key', file('  publicArchivesInPlace: true,\n  ...shared,'), /spread after publicArchivesInPlace.*put the key after the spread/],
  ]
  for (const [name, text, expected] of cases) {
    const { root, cleanup } = project(text === null ? {} : { 'config/app.config.ts': text })
    try {
      if (expected instanceof RegExp) assert.throws(() => readArchivesInPlace(root), expected, name)
      else assert.equal(readArchivesInPlace(root), expected, name)
    } finally {
      cleanup()
    }
  }
  const { root, cleanup } = project({ 'config/app.config.ts': file('  publicArchivesInPlace: flag,') })
  try {
    assert.throws(() => readArchivesInPlace(root), /config\/app\.config\.ts.*publicArchivesInPlace|publicArchivesInPlace in config\/app\.config\.ts/)
    assert.throws(() => readArchivesInPlace(root), /Write `publicArchivesInPlace: true` or remove the key/)
  } finally {
    cleanup()
  }
})

test("readCacheComponents reads only a literal next.config setting", async () => {
  const { readCacheComponents } = await import('../prepare.mjs')
  const cases = [
    [{}, undefined],
    [{ 'next.config.ts': 'export default { cacheComponents: true }\n' }, true],
    [{ 'next.config.mjs': 'const c = {\n  // cacheComponents: true,\n  cacheComponents: false,\n}\nexport default c\n' }, false],
    [{ 'next.config.js': 'module.exports = { cacheComponents: process.env.CC === "1" }\n' }, undefined],
    [{ 'next.config.ts': 'export default { cacheComponents: flag }\n' }, undefined],
    [{ 'next.config.ts': 'export default a ? { cacheComponents: true } : { cacheComponents: false }\n' }, undefined],
  ]
  for (const [files, expected] of cases) {
    const { root, cleanup } = project(files)
    try {
      assert.equal(readCacheComponents(root), expected, JSON.stringify(files))
    } finally {
      cleanup()
    }
  }
})

// ---------------------------------------------------------------------------
// Stage 4: composed layouts in the core manifest
// ---------------------------------------------------------------------------

test('a manifest layout may declare the wrapper its overrides are composed with; anything else about compose is a problem', async () => {
  const { root, cleanup } = project({ 'src/routes/layout.tsx': 'export default function L() {}\n', 'src/routes/_internal/root-layout.tsx': 'export function withRootLayout() {}\n', 'src/routes/page.tsx': PAGE })
  try {
    const compose = { wrapper: 'withRootLayout', specifier: '@nextsparkjs/core/routes/_internal/root-layout' }
    const manifest = await loadCoreRouteManifest({
      coreRoot: root,
      entries: [{ kind: 'layout', target: 'layout.tsx', specifier: '@nextsparkjs/core/routes/layout', compose }],
      isProtected: () => false,
    })
    assert.deepEqual(manifest.routes[0].compose, { ...compose, file: join(root, 'src/routes/_internal/root-layout.tsx') })

    const bad = entries => assert.rejects(loadCoreRouteManifest({ coreRoot: root, entries, isProtected: () => false }), CoreRouteManifestError)
    const layout = extra => ({ kind: 'layout', target: 'layout.tsx', specifier: '@nextsparkjs/core/routes/layout', ...extra })
    await bad([{ kind: 'page', target: 'page.tsx', specifier: '@nextsparkjs/core/routes/page', compose }])
    await bad([layout({ compose: 'withRootLayout' })])
    await bad([layout({ compose: { ...compose, wrapper: 'with Root' } })])
    await bad([layout({ compose: { ...compose, specifier: '../_internal/root-layout' } })])
    await bad([layout({ compose: { ...compose, specifier: './root-layout' } })])
    await bad([layout({ compose: { ...compose, specifier: '@x/pkg/../../etc' } })])
    await bad([layout({ compose: { ...compose, specifier: '@x/pkg/a b' } })])
    await bad([layout({ compose: { ...compose, extra: 1 } })])
    await assert.rejects(
      loadCoreRouteManifest({ coreRoot: root, entries: [layout({ compose: { ...compose, specifier: '@nextsparkjs/core/routes/_internal/nowhere' } })], isProtected: () => false }),
      /no module found for @nextsparkjs\/core\/routes\/_internal\/nowhere/
    )
  } finally {
    cleanup()
  }
})

test('core\'s routes carry their protection level, so a composed layout can be told from a replaceable one', async () => {
  const coreRoot = join(import.meta.dirname, '../../../../..')
  const isProtected = await loadProtectedTargets(coreRoot)
  assert.equal(isProtected.level('layout.tsx'), 'protected_render')
  assert.equal(isProtected.level('dashboard/layout.tsx'), 'protected_all')
  assert.equal(isProtected.level('about/page.tsx'), null)
  const manifest = await loadCoreRouteManifest({ coreRoot })
  const level = target => manifest.routes.find(route => route.target === target)
  assert.equal(level('layout.tsx').protectionLevel, 'protected_render')
  assert.equal(level('dashboard/layout.tsx').protectionLevel, 'protected_all')
  assert.equal(level('(auth)/login/page.tsx').protected, false)
  assert.equal('protectionLevel' in level('(auth)/login/page.tsx'), false)
  // The five wrapped layouts declare their wrapper, and every wrapper module resolves
  assert.deepEqual(manifest.routes.filter(route => route.compose).map(route => [route.target, route.compose.wrapper]), [
    ['(auth)/layout.tsx', 'withAuthMessages'],
    ['(public)/layout.tsx', 'withPublicMessages'],
    ['devtools/layout.tsx', 'withDevtoolsGuard'],
    ['layout.tsx', 'withRootLayout'],
    ['superadmin/layout.tsx', 'withSuperadminGuard'],
  ])
  const withCc = await loadCoreRouteManifest({ coreRoot, cacheComponents: true })
  assert.equal(withCc.routes.find(route => route.target === 'layout.tsx').compose.specifier, '@nextsparkjs/core/routes/_internal/root-layout.ppr')
  assert.equal(withCc.routes.find(route => route.target === '(auth)/login/page.tsx').specifier, '@nextsparkjs/core/routes/(auth)/login/page.cc')
  assert.deepEqual(withCc.variantsApplied.sort(), [
    '(auth)/layout.tsx', '(auth)/login/page.tsx', '(auth)/oauth/consent/page.tsx', '(auth)/oauth/select-team/page.tsx', '(auth)/signup/page.tsx', '(public)/docs/[section]/[page]/page.tsx', '(public)/layout.tsx',
    'dashboard/(main)/layout.tsx', 'dashboard/layout.tsx', 'devtools/layout.tsx', 'layout.tsx', 'superadmin/docs/[section]/[page]/page.tsx', 'superadmin/layout.tsx',
  ])
  // The layouts that load messages keep their wrapper (from the Cache Components module) and their protection level
  const ccLevel = target => withCc.routes.find(route => route.target === target)
  const INTERNAL = '@nextsparkjs/core/routes/_internal/'
  assert.deepEqual(withCc.routes.filter(route => route.compose && route.target !== 'layout.tsx').map(route => [route.target, route.compose.wrapper, route.compose.specifier]), [
    ['(auth)/layout.tsx', 'withAuthMessages', `${INTERNAL}auth-layout.cc`],
    ['(public)/layout.tsx', 'withPublicMessages', `${INTERNAL}public-layout.cc`],
    ['devtools/layout.tsx', 'withDevtoolsGuard', `${INTERNAL}devtools-layout.cc`],
    ['superadmin/layout.tsx', 'withSuperadminGuard', `${INTERNAL}superadmin-layout.cc`],
  ])
  assert.equal(ccLevel('dashboard/layout.tsx').specifier, '@nextsparkjs/core/routes/dashboard/layout.cc')
  for (const target of ['layout.tsx', 'dashboard/layout.tsx']) assert.equal(ccLevel(target).protectionLevel, level(target).protectionLevel, target)
})

test('a core route that yieldsToUrl is planned alone, and gives way to a project page at its URL in any route group (#452)', () => {
  const profile = core('dashboard/profile/route.ts', 'route', { yieldsToUrl: true })
  const layout = core('dashboard/layout.tsx', 'layout')
  const targets = files => {
    const { root, cleanup } = project(files)
    try {
      const { routes, diagnostics } = planHost({ coreRoutes: [layout, profile], project: { root } })
      return [routes.map(route => route.target), diagnostics]
    } finally {
      cleanup()
    }
  }
  assert.deepEqual(targets({}), [['dashboard/layout.tsx', 'dashboard/profile/route.ts'], []])
  // Another route group, the same directory, a Route Handler, and a page elsewhere
  assert.deepEqual(targets({ 'templates/dashboard/(staff)/profile/page.tsx': PAGE }), [['dashboard/(staff)/profile/page.tsx', 'dashboard/layout.tsx'], []])
  assert.deepEqual(targets({ 'templates/dashboard/profile/page.tsx': PAGE }), [['dashboard/layout.tsx', 'dashboard/profile/page.tsx'], []])
  assert.deepEqual(targets({ 'templates/dashboard/profile/route.ts': ROUTE }), [['dashboard/layout.tsx', 'dashboard/profile/route.ts'], []])
  assert.deepEqual(targets({ 'templates/dashboard/profiles/page.tsx': PAGE }), [['dashboard/layout.tsx', 'dashboard/profile/route.ts', 'dashboard/profiles/page.tsx'], []])
  // A slot or an intercepting route is not the page of the URL: core's route stays
  const kept = ['dashboard/layout.tsx', 'dashboard/profile/route.ts']
  for (const path of ['templates/dashboard/@panel/profile/page.tsx', 'templates/dashboard/@modal/(.)profile/page.tsx', 'templates/dashboard/(.)profile/page.tsx']) {
    const [planned] = targets({ [path]: PAGE })
    assert.ok(kept.every(target => planned.includes(target)), path)
  }
  // A core route without the flag still collides with a page in another group
  const { root, cleanup } = project({ 'templates/dashboard/(staff)/profile/page.tsx': PAGE })
  try {
    const { diagnostics } = planHost({ coreRoutes: [layout, core('dashboard/profile/route.ts', 'route')], project: { root } })
    assert.ok(diagnostics.some(diagnostic => diagnostic.code === PLAN_DIAGNOSTICS.PAGE_ROUTE_CONFLICT || diagnostic.code === PLAN_DIAGNOSTICS.URL_CONFLICT))
  } finally {
    cleanup()
  }
})

test('the core manifest ships dashboard/profile as a route that yields to a project page (#452)', async () => {
  const manifest = await loadCoreRouteManifest({ coreRoot: new URL('../../../../..', import.meta.url).pathname })
  const profile = manifest.routes.find(route => route.target === 'dashboard/profile/route.ts')
  assert.equal(profile?.kind, 'route')
  assert.equal(profile?.yieldsToUrl, true)
})

test('core ships the default home as a route that yields to a project page at /, in any route group (#724)', async () => {
  const manifest = await loadCoreRouteManifest({ coreRoot: new URL('../../../../..', import.meta.url).pathname })
  const home = manifest.routes.find(route => route.target === '(public)/route.ts')
  assert.equal(home?.kind, 'route')
  assert.equal(home?.yieldsToUrl, true)
  assert.equal(manifest.routes.some(route => route.target === '(public)/page.tsx'), false, 'a prerendered page would only redirect for a browser with JavaScript')
  const layout = core('(public)/layout.tsx', 'layout')
  const targets = files => {
    const { root, cleanup } = project(files)
    try {
      const { routes, diagnostics } = planHost({ coreRoutes: [layout, core('(public)/route.ts', 'route', { yieldsToUrl: true })], project: { root } })
      return [routes.map(route => route.target), diagnostics]
    } finally {
      cleanup()
    }
  }
  assert.deepEqual(targets({}), [['(public)/layout.tsx', '(public)/route.ts'], []])
  assert.deepEqual(targets({ 'templates/(public)/page.tsx': PAGE }), [['(public)/layout.tsx', '(public)/page.tsx'], []])
  assert.deepEqual(targets({ 'templates/(marketing)/page.tsx': PAGE }), [['(marketing)/page.tsx', '(public)/layout.tsx'], []])
})

test('planHost without a project (or a project without a root) plans core and the plugins only, without throwing', () => {
  const routes = [core('layout.tsx', 'layout'), core('about/page.tsx')]
  const only = ({ routes: planned, diagnostics }) => [planned.map(route => route.target), diagnostics]
  assert.deepEqual(only(planHost({ coreRoutes: routes })), [['about/page.tsx', 'layout.tsx'], []])
  assert.deepEqual(only(planHost({ coreRoutes: routes, project: undefined })), [['about/page.tsx', 'layout.tsx'], []])
  assert.deepEqual(only(planHost({ coreRoutes: routes, project: {} })), [['about/page.tsx', 'layout.tsx'], []])
  const { root, cleanup } = project({ 'plugins/blog/api/posts/route.ts': ROUTE })
  try {
    const planned = planHost({ coreRoutes: routes, plugins: [{ name: 'blog', root: join(root, 'plugins/blog'), importBase: '@/plugins/blog' }] })
    assert.deepEqual(planned.routes.map(route => route.target), ['about/page.tsx', 'api/plugins/blog/posts/route.ts', 'layout.tsx'])
  } finally {
    cleanup()
  }
})
