/**
 * The generated entity registries type-check with a child entity declared as a ChildEntityDefinition.
 *
 * Run: node --test packages/core/scripts/build/registry/__tests__/entity-registry-child-types.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { generateEntityRegistry, generateEntityRegistryClient } from '../generators/entity-registry.mjs'
import { loadTypeScriptFor } from '../shared/typescript-compiler.mjs'

const CORE = fileURLToPath(new URL('../../../../src', import.meta.url))
const entity = (name, exportName, parent, children) => ({
  name, exportName, parent, children, configPath: `./${name}.config`, relativePath: name, depth: parent ? 1 : 0,
  hasComponents: false, hasHooks: false, hasMigrations: false, hasMessages: false, hasAssets: false,
  messagesPath: `./${name}/messages`, pluginContext: null, themeContext: null, source: 'project',
})

test('the generated registries type-check with a ChildEntityDefinition', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'entity-registry-child-'))
  try {
    const entities = [entity('notes', 'notesChildConfig', 'tasks', []), entity('tasks', 'taskEntityConfig', null, ['notes'])]
    const config = { outputDir: dir, projectRoot: dir }
    const files = {
      'entity-registry.ts': generateEntityRegistry(entities, config),
      'entity-registry.client.ts': generateEntityRegistryClient(entities, config),
      'tasks.config.ts': "import type { EntityConfig } from '@/core/lib/entities/types'\nexport const taskEntityConfig = {} as EntityConfig\n",
      'notes.config.ts': "import type { ChildEntityDefinition } from '@/core/lib/entities/types'\nexport const notesChildConfig = {} as ChildEntityDefinition\n",
    }
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
    const ts = await loadTypeScriptFor(CORE)
    const roots = Object.keys(files).map(name => join(dir, name))
    const program = ts.createProgram(roots, {
      strict: true, noEmit: true, skipLibCheck: true, types: [], jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      paths: { '@/core/*': [`${CORE}/*`], '@nextsparkjs/core/*': [`${CORE}/*`] },
    })
    const errors = ['entity-registry.ts', 'entity-registry.client.ts'].flatMap(name => program.getSemanticDiagnostics(program.getSourceFile(join(dir, name))))
    assert.deepEqual(errors.map(error => ts.flattenDiagnosticMessageText(error.messageText, '\n')), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
