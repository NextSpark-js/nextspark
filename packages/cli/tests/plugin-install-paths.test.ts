import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { extractPluginName, installPlugin, pluginTargetDir } from '../src/lib/installer.js'
import { processTemplates } from '../src/lib/postinstall/templates.js'
import { silenceConsoleOutput } from './quiet-console.js'

silenceConsoleOutput()

/** A project with a plugin already installed, and an extracted package folder to install from. */
function setup(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'nextspark-plugin-paths-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const project = join(root, 'project')
  mkdirSync(join(project, 'plugins', 'existing'), { recursive: true })
  writeFileSync(join(project, 'plugins', 'existing', 'keep.txt'), 'keep')
  writeFileSync(join(project, 'nextspark.config.ts'), 'export default { plugins: [] }\n')
  writeFileSync(join(project, 'package.json'), '{}\n')
  const extracted = join(root, 'package')
  mkdirSync(extracted)
  writeFileSync(join(extracted, 'plugin.config.ts'), 'export default {}\n')
  return { root, project, extracted }
}

test('a package name that is not a valid npm name, or names no folder, is refused before anything is removed', async (t) => {
  const { project, extracted } = setup(t)
  const previous = process.cwd()
  process.chdir(project)
  try {
    for (const name of ['@x/..', '@x/.', '..', '.', '../evil', '@x/a/b', '/abs', 'plugin-', "x'y", '', 'A']) {
      await assert.rejects(() => installPlugin(extracted, { name } as never, { force: true }), /Invalid plugin package name|Refusing/, name)
      await assert.rejects(() => installPlugin(extracted, { name } as never, { dryRun: true }), /Invalid plugin package name|Refusing/, name)
    }
    // nothing was removed: the project and the other plugin are still there
    assert.ok(existsSync(join(project, 'nextspark.config.ts')))
    assert.ok(existsSync(join(project, 'plugins', 'existing', 'keep.txt')))
  } finally {
    process.chdir(previous)
  }
})

test('a valid name installs one level below plugins/', (t) => {
  const { project } = setup(t)
  assert.equal(extractPluginName('@nextsparkjs/plugin-ai'), 'ai')
  assert.equal(extractPluginName('nextspark-plugin-foo'), 'foo')
  assert.equal(pluginTargetDir(project, 'ai'), join(project, 'plugins', 'ai'))
  assert.throws(() => pluginTargetDir(project, '..'), /Refusing/)
  assert.throws(() => pluginTargetDir(project, 'a/b'), /Refusing/)
})

test('a template whose "to" is absolute or leaves the project, or whose "from" leaves the package, is refused and nothing is written', async (t) => {
  const { root, project, extracted } = setup(t)
  writeFileSync(join(extracted, 'file.txt'), 'x')
  const context = { projectRoot: project, pluginName: 'p', coreVersion: '0.0.0', timestamp: 1, installingPlugins: new Set<string>(), pendingDependencies: [] }
  const refused = [
    { from: 'file.txt', to: join(root, 'outside.txt') },
    { from: 'file.txt', to: '/tmp/nextspark-template-escape.txt' },
    { from: 'file.txt', to: '../outside.txt' },
    { from: 'file.txt', to: 'config/../../outside.txt' },
    { from: 'file.txt', to: '${projectRoot}/../outside.txt' },
    { from: '../../etc/hosts', to: 'copied.txt' },
    { from: 'file.txt', to: '.' },
  ]
  for (const template of refused) {
    await assert.rejects(() => processTemplates([{ ...template, condition: 'always' }], extracted, context as never), /Refusing template/, JSON.stringify(template))
  }
  assert.deepEqual(readdirSync(root).sort(), ['package', 'project'])
  assert.equal(existsSync(join(project, 'copied.txt')), false)

  await processTemplates([{ from: 'file.txt', to: 'config/copied.txt' }, { from: 'file.txt', to: '${projectRoot}/other.txt' }], extracted, context as never)
  assert.ok(existsSync(join(project, 'config', 'copied.txt')))
  assert.ok(existsSync(join(project, 'other.txt')))
})
