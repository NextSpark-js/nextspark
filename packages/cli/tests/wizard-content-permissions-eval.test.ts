/**
 * #610: the pages and posts permissions the wizard adds land inside `entities` whatever the formatting of that line, or
 * the wizard stops with a message and leaves the file as it was. The result is evaluated (parsed and run), not read with a regex.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { updateEntityPermissions } from '../src/wizard/generators/config-generator.js'
import type { WizardConfig } from '../src/wizard/types.js'

const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../core/templates/projects')

type Entry = { action: string; roles: string[]; dangerous?: boolean }

function evaluate(text: string): Record<string, Entry[]> {
  const { outputText, diagnostics } = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  })
  assert.deepEqual(diagnostics?.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [], 'the file must parse')
  const exports: Record<string, { entities: Record<string, Entry[]> }> = {}
  new Function('exports', outputText)(exports)
  return Object.values(exports)[0].entities
}

/** Runs the wizard step on a permissions config with this text; returns the file after it and what it exports once evaluated. */
async function run(source: string, teamRoles = ['owner', 'admin', 'member', 'viewer']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-content-permissions-'))
  const previous = process.cwd()
  try {
    fs.mkdirSync(path.join(dir, 'config'))
    const file = path.join(dir, 'config/permissions.config.ts')
    fs.writeFileSync(file, source)
    process.chdir(dir)
    let error: Error | undefined
    try {
      await updateEntityPermissions({ teamRoles, contentFeatures: { pages: true, blog: true } } as WizardConfig)
    } catch (e) {
      error = e as Error
    }
    const text = fs.readFileSync(file, 'utf8')
    return { text, error, entities: error ? undefined : evaluate(text) }
  } finally {
    process.chdir(previous)
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const configWith = (entities: string) => `export const CONFIG = { teams: [], ${entities}, features: [] }\n`

test('the block lands inside `entities`, whatever the formatting of that line', async () => {
  const shapes: Record<string, string> = {
    'empty on one line': 'entities: {}',
    'content on the same line': "entities: { tasks: [{ action: 'create', roles: ['owner'] }] }",
    'a comment after the brace': "entities: { // the entities\n    tasks: [{ action: 'create', roles: ['owner'] }],\n  }",
    'the brace on the next line': 'entities:\n  {\n    tasks: [],\n  }',
    'no space after the colon': 'entities:{tasks:[]}',
    'after a comment and a string that look like it': "note: 'entities: {', /* entities: { */ entities: { tasks: [] }",
  }
  for (const [name, entities] of Object.entries(shapes)) {
    const { entities: got, error } = await run(configWith(entities))
    assert.equal(error, undefined, name)
    for (const slug of ['pages', 'posts']) assert.equal(got![slug]?.length, 6, `${name}: ${slug} is inside entities`)
    if (entities.includes('tasks: [{')) assert.equal(got!.tasks.length, 1, `${name}: tasks kept`)
  }
})

test('a config with no `entities` object stops the wizard with a message and is left as it was', async () => {
  const source = '// entities: { is only in this comment\nexport const CONFIG = { other: {} }\n'
  const { text, error } = await run(source)
  assert.match(error?.message ?? '', /no `entities: \{` object/)
  assert.equal(text, source)
})

test('a template without the entries gets the starter ones, and running the step twice adds each once', async () => {
  const wanted = evaluate(fs.readFileSync(path.join(TEMPLATES, 'starter/config/permissions.config.ts'), 'utf8'))
  const once = await run(fs.readFileSync(path.join(TEMPLATES, 'productivity/config/permissions.config.ts'), 'utf8'))
  assert.deepEqual(once.entities!.pages, wanted.pages)
  assert.deepEqual(once.entities!.posts, wanted.posts)
  assert.equal((await run(once.text)).text, once.text)
})

test('a project with the owner role only gets owner on every entry', async () => {
  const { entities } = await run(configWith('entities: {}'), ['owner'])
  for (const slug of ['pages', 'posts']) assert.ok(entities![slug].every(entry => entry.roles.join() === 'owner'), slug)
})
