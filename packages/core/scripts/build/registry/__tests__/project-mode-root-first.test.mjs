import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { resolveProjectPaths, resolveProjectPluginSources } from '../project-mode.mjs'

async function project(files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nextspark-root-first-'))
  for (const [name, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), contents)
  }
  return root
}

test('the nearest nextspark.config.ts owns every project source path', async () => {
  const root = await project({
    'package.json': JSON.stringify({ dependencies: { next: '16.4.5' } }),
    'nextspark.config.ts': 'export default {}\n',
  })
  const nested = join(root, 'entities', 'tasks')
  await mkdir(nested, { recursive: true })

  try {
    const paths = resolveProjectPaths(nested)
    assert.equal(paths.projectRoot, root)
    assert.equal(paths.projectSourceDir, root)
    assert.equal(paths.pluginsDir, join(root, 'plugins'))
    assert.equal('generatedAppDir' in paths, false)
    assert.equal('generatedTemplatesDir' in paths, false)
    assert.equal(paths.outputDir, join(root, '.nextspark', 'registries'))
    assert.equal('themesDir' in paths, false)
    assert.equal('contentsDir' in paths, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a next.config file cannot select a project without nextspark.config.ts', async () => {
  const root = await project({
    'package.json': JSON.stringify({ dependencies: { next: '16.4.5' } }),
    'next.config.mjs': 'export default {}\n',
  })
  try {
    assert.throws(() => resolveProjectPaths(root), /nextspark\.config\.ts/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a project root must declare Next.js', async () => {
  const root = await project({
    'package.json': JSON.stringify({ dependencies: {} }),
    'nextspark.config.ts': 'export default {}\n',
  })
  try {
    assert.throws(() => resolveProjectPaths(root), /declare a non-empty "next" dependency/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an enabled packaged plugin resolves through the project dependency tree', async () => {
  const root = await project({
    'package.json': JSON.stringify({
      dependencies: {
        next: '16.4.5',
        '@example/plugin-search': '1.0.0',
      },
    }),
    'nextspark.config.ts': 'export default {}\n',
    'node_modules/@example/plugin-search/package.json': JSON.stringify({
      name: '@example/plugin-search',
      main: './plugin.config.ts',
      nextspark: { type: 'plugin', name: 'search' },
    }),
    'node_modules/@example/plugin-search/plugin.config.ts': 'export const searchPlugin = {}\n',
  })

  try {
    const physicalRoot = await realpath(root)
    assert.deepEqual(resolveProjectPluginSources(root, ['@example/plugin-search']), [{
      name: 'search',
      request: '@example/plugin-search',
      packageName: '@example/plugin-search',
      sourceDir: join(physicalRoot, 'node_modules', '@example', 'plugin-search'),
      importBase: '@example/plugin-search',
      kind: 'packaged',
    }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an enabled packaged plugin that is not installed fails with an actionable error', async () => {
  const root = await project({
    'package.json': JSON.stringify({
      dependencies: {
        next: '16.4.5',
        '@example/plugin-search': '1.0.0',
      },
    }),
    'nextspark.config.ts': 'export default {}\n',
  })

  try {
    assert.throws(
      () => resolveProjectPluginSources(root, ['@example/plugin-search']),
      /Packaged plugin "@example\/plugin-search" is enabled.*not installed.*pnpm install/s,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a packaged plugin cannot use a path segment as its logical name', async () => {
  const root = await project({
    'package.json': JSON.stringify({
      dependencies: {
        next: '16.4.5',
        '@example/plugin-search': '1.0.0',
      },
    }),
    'nextspark.config.ts': 'export default {}\n',
    'node_modules/@example/plugin-search/package.json': JSON.stringify({
      name: '@example/plugin-search',
      main: './plugin.config.ts',
      nextspark: { type: 'plugin', name: '..' },
    }),
    'node_modules/@example/plugin-search/plugin.config.ts': 'export const searchPlugin = {}\n',
  })

  try {
    assert.throws(
      () => resolveProjectPluginSources(root, ['@example/plugin-search']),
      /directory-safe nextspark\.name/,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a local plugin shadows an installed packaged plugin with the same NextSpark name', async () => {
  const root = await project({
    'package.json': JSON.stringify({
      dependencies: {
        next: '16.4.5',
        '@example/plugin-search': '1.0.0',
      },
    }),
    'nextspark.config.ts': 'export default {}\n',
    'plugins/search/plugin.config.ts': 'export const localSearchPlugin = {}\n',
    'node_modules/@example/plugin-search/package.json': JSON.stringify({
      name: '@example/plugin-search',
      main: './plugin.config.ts',
      nextspark: { type: 'plugin', name: 'search' },
    }),
    'node_modules/@example/plugin-search/plugin.config.ts': 'export const packagedSearchPlugin = {}\n',
  })

  try {
    assert.deepEqual(resolveProjectPluginSources(root, ['@example/plugin-search']), [{
      name: 'search',
      request: '@example/plugin-search',
      packageName: '@example/plugin-search',
      sourceDir: join(root, 'plugins', 'search'),
      importBase: '@/plugins/search',
      kind: 'local',
    }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a local plugin listed in the config without its folder stops with an actionable error', async () => {
  const root = await project({
    'package.json': JSON.stringify({ dependencies: { next: '16.4.5' } }),
    'nextspark.config.ts': 'export default {}\n',
  })
  try {
    assert.throws(
      () => resolveProjectPluginSources(root, ['starter']),
      /Plugin "starter" is enabled.*plugins[/\\]starter does not exist.*add:plugin/s,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

async function packagedWithMigrations(manifestExtra = {}) {
  return project({
    'package.json': JSON.stringify({ dependencies: { next: '16.4.5', '@example/plugin-search': '1.0.0' }, ...manifestExtra }),
    'nextspark.config.ts': 'export default {}\n',
    'node_modules/@example/plugin-search/package.json': JSON.stringify({
      name: '@example/plugin-search',
      main: './plugin.config.ts',
      nextspark: { type: 'plugin', name: 'search' },
    }),
    'node_modules/@example/plugin-search/plugin.config.ts': 'export const searchPlugin = {}\n',
    'node_modules/@example/plugin-search/entities/lookups/migrations/001_lookups.sql': 'select 1;\n',
  })
}

test('a packaged plugin that ships migrations stops with the local install as the fix', async () => {
  const root = await packagedWithMigrations()
  try {
    assert.throws(
      () => resolveProjectPluginSources(root, ['@example/plugin-search']),
      /ships database migrations.*add:plugin @example\/plugin-search.*allowPackagedPluginMigrations/s,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a packaged plugin that ships migrations is accepted when the project opts out for it', async () => {
  const root = await packagedWithMigrations({ nextspark: { allowPackagedPluginMigrations: ['@example/plugin-search'] } })
  try {
    assert.equal(resolveProjectPluginSources(root, ['@example/plugin-search'])[0].kind, 'packaged')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the steps of the error for a packaged plugin with migrations lead to a passing resolve', async () => {
  const root = await packagedWithMigrations()
  try {
    // the old README configuration
    assert.throws(
      () => resolveProjectPluginSources(root, ['@example/plugin-search']),
      /replace '@example\/plugin-search' with 'search' in plugins.*remove '@example\/plugin-search' from transpilePackages/s,
    )
    // the steps: the package leaves package.json, add:plugin copies the folder, the config names the plugin
    await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: { next: '16.4.5' } }))
    await mkdir(join(root, 'plugins', 'search'), { recursive: true })
    await writeFile(join(root, 'plugins', 'search', 'plugin.config.ts'), 'export const searchPlugin = {}\n')
    const sources = resolveProjectPluginSources(root, ['search'])
    assert.deepEqual(sources.map(source => [source.name, source.kind]), [['search', 'local']])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a local copy shadows a packaged plugin that ships migrations, so the package may stay installed', async () => {
  const root = await packagedWithMigrations()
  try {
    await mkdir(join(root, 'plugins', 'search'), { recursive: true })
    await writeFile(join(root, 'plugins', 'search', 'plugin.config.ts'), 'export const searchPlugin = {}\n')
    const sources = resolveProjectPluginSources(root, ['@example/plugin-search'])
    assert.deepEqual(sources.map(source => [source.name, source.kind]), [['search', 'local']])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('allowPackagedPluginMigrations must be an array of package names', async () => {
  for (const value of ['@example/plugin-search-extra', 3, { a: 1 }, [1]]) {
    const root = await packagedWithMigrations({ nextspark: { allowPackagedPluginMigrations: value } })
    try {
      assert.throws(() => resolveProjectPluginSources(root, ['@example/plugin-search']), /allowPackagedPluginMigrations" must be an array of package names/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
})

test('the opt-out prints one warning per package saying its migrations are not run', async () => {
  const root = await packagedWithMigrations({ nextspark: { allowPackagedPluginMigrations: ['@example/plugin-search'] } })
  const warnings = []
  const original = console.warn
  console.warn = message => warnings.push(message)
  try {
    resolveProjectPluginSources(root, ['@example/plugin-search'])
    resolveProjectPluginSources(root, ['@example/plugin-search'])
  } finally {
    console.warn = original
    await rm(root, { recursive: true, force: true })
  }
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /migrations of the packaged plugin "@example\/plugin-search" are not run/)
})

test('the missing-folder error names a package only for a first-party plugin', async () => {
  const root = await project({
    'package.json': JSON.stringify({ dependencies: { next: '16.4.5' } }),
    'nextspark.config.ts': 'export default {}\n',
  })
  try {
    assert.throws(() => resolveProjectPluginSources(root, ['ai']), /add:plugin @nextsparkjs\/plugin-ai"/)
    assert.throws(() => resolveProjectPluginSources(root, ['starter']), error => !/plugin-starter/.test(error.message) && /add:plugin <package>/.test(error.message))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a package name left in the config next to its local copy says to use the plugin name, not to add a dependency', async () => {
  const root = await project({
    'package.json': JSON.stringify({ dependencies: { next: '16.4.5' } }),
    'nextspark.config.ts': 'export default {}\n',
    'plugins/ai/plugin.config.ts': 'export const aiPlugin = {}\n',
  })
  try {
    assert.throws(
      () => resolveProjectPluginSources(root, ['@nextsparkjs/plugin-ai', 'ai']),
      error => /Replace '@nextsparkjs\/plugin-ai' with 'ai'/.test(error.message) && !/Add it to this project's dependencies/.test(error.message),
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
