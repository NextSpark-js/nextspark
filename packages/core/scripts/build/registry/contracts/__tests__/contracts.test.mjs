import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { Sources, readEntityContract } from '../read-entities.mjs'
import { renderContracts } from '../render.mjs'
import { ContractsPublishError, checkContracts, publishContracts, readContractsRecord } from '../publish.mjs'
import { planContracts, resolveContractsTarget } from '../index.mjs'
import { PrepareError, checkHost, prepareHost, projectHostConfig } from '../../host/prepare.mjs'
import { loadFixtureCoreRoutes } from '../../../../../tests/fixtures/host-conformance/plan.mjs'

const CORE_ROOT = join(import.meta.dirname, '../../../../..')
const require = createRequire(join(CORE_ROOT, 'package.json'))
const ts = require('typescript')
const zodRoot = dirname(require.resolve('zod/package.json'))

const write = (root, path, content) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'nextspark-contracts-')))
const clean = root => rmSync(root, { recursive: true, force: true })

const FIELDS = `import type { EntityField } from '@nextsparkjs/core/lib/entities/types'
const STATUSES = [
  { value: 'todo', label: 'To Do' },
  { value: 'in-progress', label: 'In Progress' },
  { value: 'done', label: 'Done' },
]
export const baseFields: EntityField[] = [
  { name: 'title', type: 'text', required: true, maxLength: 80, display: { label: 'Title' }, api: { readOnly: false } },
]
export const taskFields: EntityField[] = [
  ...baseFields,
  { name: 'status', type: 'select', required: false, defaultValue: 'todo', options: STATUSES, display: { label: 'Status' }, api: {} },
  { name: 'estimate', type: 'number', required: false, min: 0, max: 100, display: { label: 'Estimate' }, api: {} },
  { name: 'done', type: 'boolean', required: false, display: { label: 'Done' }, api: {} },
  { name: 'days', type: 'multiselect', required: false, options: [{ value: 'mon', label: 'Mon' }, { value: 'tue', label: 'Tue' }], display: { label: 'Days' }, api: {} },
  { name: 'meta', type: 'json', required: false, display: { label: 'Meta' }, api: {} },
  { name: 'score', type: 'doublerange', required: false, display: { label: 'Score' }, api: {} },
  { name: 'refs', type: 'relation-multi', required: false, display: { label: 'Refs' }, api: {} },
  { name: 'stamp', type: 'datetime', required: false, display: { label: 'Stamp' }, api: { readOnly: true } },
]
`
const TASKS_CONFIG = `import { CheckSquare } from 'lucide-react'
import type { EntityConfig } from '@nextsparkjs/core/lib/entities/types'
import { taskFields } from './tasks.fields'
export const taskEntityConfig: EntityConfig = {
  slug: 'tasks',
  enabled: true,
  names: { singular: 'task', plural: 'Tasks' },
  icon: CheckSquare,
  access: { public: false, api: true, shared: false },
  fields: taskFields,
}
`
const NOTES_CONFIG = `export const noteEntityConfig = {
  slug: 'notes',
  names: { singular: 'note', plural: 'Notes' },
  access: { shared: true },
  fields: [
    { name: 'body', type: 'textarea', required: true, display: { label: 'Body' }, api: {} },
    { name: 'kind', type: 'select', required: true, options: computedOptions(), display: { label: 'Kind' }, api: {} },
    { name: computedName, type: 'text', required: false, display: { label: 'X' }, api: {} },
  ],
}
`

function project(extra = {}) {
  const root = temp()
  write(root, 'nextspark.config.ts', 'export default { plugins: [] }\n')
  write(root, 'package.json', JSON.stringify({ name: 'contracts-project', dependencies: { next: '16.4.5' } }))
  write(root, 'config/theme.config.ts', "export const contractsThemeConfig = { name: 'contracts' }\n")
  write(root, 'entities/tasks/tasks.config.ts', TASKS_CONFIG)
  write(root, 'entities/tasks/tasks.fields.ts', FIELDS)
  write(root, 'entities/notes/notes.config.ts', NOTES_CONFIG)
  write(root, 'entities/hidden/hidden.config.ts', "export const hiddenEntityConfig = { slug: 'hidden', access: { api: false }, fields: [] }\n")
  write(root, 'entities/off/off.config.ts', "export const offEntityConfig = { slug: 'off', enabled: false, fields: [] }\n")
  for (const [path, content] of Object.entries(extra)) write(root, path, content)
  return root
}

const config = root => ({ ...projectHostConfig({ projectRoot: root, coreRoot: CORE_ROOT }), loadCoreRoutes: loadFixtureCoreRoutes })

/** Compile the rendered files (with the real zod) and hand back the CommonJS modules. */
function compile(files) {
  const root = temp()
  mkdirSync(join(root, 'node_modules'))
  symlinkSync(zodRoot, join(root, 'node_modules/zod'), 'dir')
  for (const file of files) write(root, file.path, file.content)
  const rootNames = files.filter(file => file.path.endsWith('.ts')).map(file => join(root, file.path))
  const options = { strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [] }
  const program = ts.createProgram(rootNames, options)
  const diagnostics = ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
  for (const file of files) {
    const out = ts.transpileModule(file.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
    write(root, file.path.replace(/\.ts$/, '.js'), out.outputText)
  }
  return { root, diagnostics, load: path => require(join(root, path)), cleanup: () => clean(root) }
}

test('the entity configs are read as literals: fields resolved through imports and spreads, enums, constraints, columns the handlers select', async () => {
  const root = project()
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(plan.diagnostics, [])
    assert.deepEqual(plan.files.map(file => file.path), [
      'src/entities/index.ts', 'src/entities/notes.ts', 'src/entities/tasks.ts', 'src/envelope.ts', 'src/fields.ts', 'src/index.ts',
      'src/schema/media-ref.ts', 'src/schema/response-shape.ts', 'src/schema/schema-generator.ts', 'src/schema/system-fields.ts', 'src/schema/types.ts',
    ])
    const tasks = plan.files.find(file => file.path === 'src/entities/tasks.ts').content
    assert.match(tasks, /^\/\/ Source: @\/entities\/tasks\/tasks\.config$/m)
    assert.match(tasks, /export const tasksApiPath = '\/api\/v1\/tasks'/)
    assert.match(tasks, /export const taskStatusSchema = z\.enum\(\['todo', 'in-progress', 'done'\]\)/)
    assert.match(tasks, /export type TaskStatus = z\.infer<typeof taskStatusSchema>/)
    // the entity descriptor the server's generator runs on: fields resolved through the import and the spread, with their constraints
    assert.match(tasks, /\{ name: 'title', type: 'text', required: true, maxLength: 80, display: \{ label: 'Title' \}, api: \{ readOnly: false \} \},/)
    assert.match(tasks, /\{ name: 'status', type: 'select', required: false, defaultValue: 'todo', options: \[\{ value: 'todo', label: 'To Do' \}, \{ value: 'in-progress', label: 'In Progress' \}, \{ value: 'done', label: 'Done' \}\], display: \{ label: 'Status' \}, api: \{ readOnly: false \} \},/)
    assert.match(tasks, /\{ name: 'estimate', type: 'number', required: false, min: 0, max: 100,/)
    assert.match(tasks, /\{ name: 'stamp', type: 'datetime', required: false, display: \{ label: 'Stamp' \}, api: \{ readOnly: true \} \},/)
    assert.match(tasks, /const taskSchemas = generateEntitySchemas\(taskEntity\)/)
    // the response: the columns the handlers select first (userId always), then the fields; a number of unknown column type is a number or a string
    assert.match(tasks, /export const taskSchema = z\.object\(\{\n {2}id: z\.string\(\),\n {2}userId: z\.string\(\),\n {2}teamId: z\.string\(\),\n {2}createdAt: z\.string\(\),\n {2}updatedAt: z\.string\(\),\n {2}title: z\.string\(\),\n {2}status: taskStatusSchema,\n {2}estimate: z\.union\(\[z\.number\(\), z\.string\(\)\]\)\.nullish\(\),\n {2}done: z\.boolean\(\)\.nullish\(\),\n {2}days: z\.array\(taskDaysOptionSchema\)\.nullish\(\),\n {2}meta: z\.unknown\(\)\.nullish\(\),\n {2}score: z\.tuple\(\[z\.number\(\), z\.number\(\)\]\)\.nullish\(\),\n {2}refs: z\.union\(\[z\.array\(z\.string\(\)\), z\.string\(\)\]\)\.nullish\(\),\n {2}stamp: z\.string\(\)\.nullish\(\),\n {2}metas: metasResponseSchema\.optional\(\),\n {2}children: childrenResponseSchema\.optional\(\),\n\}\)/)
    // requests are the server's schemas, typed for clients; read-only fields are not in the types
    assert.match(tasks, /export const createTaskInputSchema = taskSchemas\.create as unknown as z\.ZodType<CreateTaskInput>/)
    assert.match(tasks, /export const updateTaskInputSchema = taskSchemas\.update as unknown as z\.ZodType<UpdateTaskInput>/)
    assert.doesNotMatch(tasks.split('const taskCreateShape')[1], /stamp/)
    assert.doesNotMatch(tasks, /Warning/)

    // a shared entity still has userId (the handlers always select it); what cannot be read literally says so
    const notes = plan.files.find(file => file.path === 'src/entities/notes.ts').content
    assert.match(notes, /userId: z\.string\(\),/)
    assert.match(notes, /^\/\/ Warning: field "kind": `options` could not be read literally, so its values are typed as plain strings$/m)
    assert.match(notes, /^\/\/ Warning: a field has no literal identifier `name` and was left out of the contract$/m)
    assert.match(notes, /kind: z\.string\(\),/)
    assert.deepEqual(plan.warnings.length, 2)
    // disabled entities and entities without an external API are not part of the contract
    assert.ok(!plan.files.some(file => /hidden|off/.test(file.path)))
  } finally {
    clean(root)
  }
})

async function entitiesOf(root) {
  const { getConfig } = await import('../../config.mjs')
  const { discoverAllEntities } = await import('../../discovery/all-entities.mjs')
  return discoverAllEntities(getConfig(root), { includeCore: false })
}

test('the rendered module type-checks under strict with zod alone, and its schemas behave like the server contract', async () => {
  const root = project({ 'entities/notes/notes.config.ts': "export const noteEntityConfig = { slug: 'notes', names: { singular: 'note' }, access: { shared: true }, fields: [{ name: 'body', type: 'textarea', required: true, display: {}, api: {} }] }\n" })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    const compiled = compile([
      ...plan.files,
      {
        path: 'probe.ts',
        content: [
          "import { createTaskInputSchema, taskSchema, apiListResponseSchema, type Task, type CreateTaskInput, type UpdateTaskInput, type ApiListResponse, type TaskStatus } from './src'",
          "const status: TaskStatus = 'in-progress'",
          "// @ts-expect-error not a status of the entity",
          "const bad: TaskStatus = 'archived'",
          "const create: CreateTaskInput = { title: 'x' }",
          "// @ts-expect-error a required field is required",
          "const missing: CreateTaskInput = {}",
          "const update: UpdateTaskInput = { estimate: null }",
          "declare const task: Task",
          "const teamId: string = task.teamId",
          "const days: ('mon' | 'tue')[] | null | undefined = task.days",
          "declare const list: ApiListResponse<Task>",
          "const total: number = list.info.total",
          "export const listSchema = apiListResponseSchema(taskSchema)",
          "export const used = [status, bad, create, missing, update, teamId, days, total, createTaskInputSchema]",
        ].join('\n'),
      },
    ])
    try {
      assert.deepEqual(compiled.diagnostics, [])
      const contracts = compiled.load('src/index.js')
      // strict like the server: an unknown key is rejected, a bad option is rejected, defaults are optional
      assert.equal(contracts.createTaskInputSchema.safeParse({ title: 'x' }).success, true)
      assert.equal(contracts.createTaskInputSchema.safeParse({ title: 'x', nope: 1 }).success, false)
      assert.equal(contracts.createTaskInputSchema.safeParse({ title: 'x', status: 'archived' }).success, false)
      assert.equal(contracts.createTaskInputSchema.safeParse({ title: 'x'.repeat(81) }).success, false)
      assert.equal(contracts.createTaskInputSchema.safeParse({ title: 'x', estimate: 101 }).success, false)
      assert.equal(contracts.updateTaskInputSchema.safeParse({ estimate: null, status: null }).success, true)
      assert.equal(contracts.createTaskInputSchema.safeParse({ title: 'x', stamp: '2026-01-01T00:00:00Z' }).success, false, 'read-only fields are not writable')
      const row = { id: '1', title: 'T', status: 'done', teamId: 't', userId: 'u', createdAt: 'a', updatedAt: 'b' }
      assert.equal(contracts.taskSchema.safeParse(row).success, true)
      assert.equal(contracts.taskSchema.safeParse({ ...row, status: 'archived' }).success, false)
      // the envelope is what createApiResponse / createApiError send
      const info = { timestamp: '2026-01-01T00:00:00.000Z', page: 1, limit: 10, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false }
      assert.equal(contracts.apiListResponseSchema(contracts.taskSchema).safeParse({ success: true, data: [row], info }).success, true)
      assert.equal(contracts.apiSuccessResponseSchema(contracts.taskSchema).safeParse({ success: true, data: row, info: { timestamp: 'x', created: true } }).success, true)
      assert.equal(contracts.apiErrorResponseSchema.safeParse({ success: false, error: 'Nope', code: 'HTTP_400', details: [], info: { timestamp: 'x' } }).success, true)
      assert.equal(contracts.apiListResponseSchema(contracts.taskSchema).safeParse({ success: true, data: [row], meta: { total: 1 } }).success, false, 'the wire has info, not meta')
    } finally {
      compiled.cleanup()
    }
  } finally {
    clean(root)
  }
})

test('field types whose wire shape is not a plain scalar follow what the server accepts: files, images, media, addresses, id lists, rating', async () => {
  const fields = [
    ['gallery', 'image'], ['docs', 'file'], ['cover', 'media-library'], ['home', 'address'], ['owners', 'relation-multi'], ['stars', 'rating'], ['cur', 'currency'], ['land', 'country'], ['mystery', 'made-up-type'],
  ].map(([name, type]) => `{ name: '${name}', type: '${type}', required: false, display: {}, api: {} }`).join(', ')
  const root = project({ 'entities/gallery/gallery.config.ts': `export const galleryEntityConfig = { slug: 'galleries', names: { singular: 'gallery' }, fields: [${fields}] }\n` })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    const gallery = plan.files.find(file => file.path === 'src/entities/galleries.ts').content
    assert.match(gallery, /import \{ addressSchema, fileObjectSchema, mediaRefSchema \} from '\.\.\/fields'/)
    assert.match(gallery, /gallery: z\.union\(\[z\.string\(\), z\.array\(fileObjectSchema\)\]\)\.nullish\(\),/)
    assert.match(gallery, /docs: z\.array\(fileObjectSchema\)\.nullish\(\),/)
    assert.match(gallery, /cover: mediaRefSchema\.nullish\(\),/)
    assert.match(gallery, /home: addressSchema\.nullish\(\),/)
    assert.match(gallery, /owners: z\.union\(\[z\.array\(z\.string\(\)\), z\.string\(\)\]\)\.nullish\(\),/, 'a response may carry the JSON string the server stores')
    assert.match(gallery, /owners: z\.array\(z\.string\(\)\)\.nullish\(\),/, 'a write sends the array')
    assert.match(gallery, /stars: z\.union\(\[z\.number\(\), z\.string\(\)\]\)\.nullish\(\),/, 'the server accepts a number or a numeric string')
    assert.match(gallery, /type: 'currency'/, 'the server enforces the 3-letter length: the descriptor carries the type, the generator does the rest')
    assert.match(gallery, /land: z\.string\(\)\.nullish\(\),/)
    assert.match(gallery, /mystery: z\.unknown\(\)\.nullish\(\),/)
    const compiled = compile(plan.files)
    try {
      assert.deepEqual(compiled.diagnostics, [])
    } finally {
      compiled.cleanup()
    }
  } finally {
    clean(root)
  }
})

/** Evaluate core's portable sources with a tiny CommonJS loader (zod from core), returning `schema-generator`'s exports. */
function loadServerGenerator() {
  const portable = join(CORE_ROOT, 'src/lib/entities/portable')
  const cache = new Map()
  const load = name => {
    if (cache.has(name)) return cache.get(name).exports
    const module = { exports: {} }
    cache.set(name, module)
    const { outputText } = ts.transpileModule(readFileSync(join(portable, `${name}.ts`), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
    new Function('require', 'module', 'exports', outputText)(id => (id === 'zod' ? require('zod') : load(id.replace(/^\.\//, ''))), module, module.exports)
    return module.exports
  }
  return load('schema-generator')
}

test('childEntities: the contract accepts `children` exactly when the server does (an order with lines)', async () => {
  const config = `export const orderEntityConfig = {
  slug: 'orders',
  names: { singular: 'order', plural: 'Orders' },
  fields: [{ name: 'name', type: 'text', required: true, display: { label: 'Name' }, api: {} }],
  childEntities: {
    lines: {
      table: 'order_lines',
      showInParentView: true,
      hasOwnRoutes: false,
      display: { title: 'Lines' },
      fields: [
        { name: 'sku', type: 'text', required: true },
        { name: 'qty', type: 'number', required: false, defaultValue: 1 },
        { name: 'kind', type: 'select', required: false, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], display: { label: 'Kind' } },
      ],
    },
  },
}\n`
  const root = project({ 'entities/orders/orders.config.ts': config })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(plan.diagnostics, [])
    // The child row types reject what the schema rejects: an invalid row is a type error, a valid one is not
    const probe = [
      "import type { CreateOrderInput, UpdateOrderInput } from './src'",
      "export const valid: CreateOrderInput = { name: 'A', children: { lines: [{ sku: 'x', qty: 2, kind: 'a' }, { id: 'l1', sku: 'y', qty: '3' }] } }",
      "export const validUpdate: UpdateOrderInput = { children: { lines: [{ sku: 'x' }] } }",
      "// @ts-expect-error a line without its required sku, and a key no line has",
      "export const bogus: CreateOrderInput = { name: 'A', children: { lines: [{ bogus: 123 }] } }",
      "// @ts-expect-error a line without its required sku",
      "export const noSku: CreateOrderInput = { name: 'A', children: { lines: [{ qty: 1 }] } }",
      "// @ts-expect-error an option the child does not have",
      "export const badKind: CreateOrderInput = { name: 'A', children: { lines: [{ sku: 'x', kind: 'z' }] } }",
      "// @ts-expect-error a child kind the entity does not have",
      "export const other: CreateOrderInput = { name: 'A', children: { other: [] } }",
      "// @ts-expect-error the same holds on update",
      "export const bogusUpdate: UpdateOrderInput = { children: { lines: [{ bogus: 1 }] } }",
    ].join('\n')
    const compiled = compile([...plan.files, { path: 'probe.ts', content: probe }])
    try {
      assert.deepEqual(compiled.diagnostics, [])
      const contract = compiled.load('src/index.js')
      const { outputText } = ts.transpileModule(config, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
      const exported = { exports: {} }
      new Function('module', 'exports', outputText)(exported, exported.exports)
      const server = loadServerGenerator().generateEntitySchemas(exported.exports.orderEntityConfig)
      const cases = [
        ['a parent with lines', { name: 'A', children: { lines: [{ sku: 'x', qty: 2 }] } }],
        ['a line with an id (an update of a line)', { name: 'A', children: { lines: [{ id: 'l1', sku: 'x' }] } }],
        ['a line without its required sku', { name: 'A', children: { lines: [{ qty: 1 }] } }],
        ['a line with an unknown key', { name: 'A', children: { lines: [{ sku: 'x', nope: 1 }] } }],
        ['a bad option in a line', { name: 'A', children: { lines: [{ sku: 'x', kind: 'z' }] } }],
        ['a good option in a line', { name: 'A', children: { lines: [{ sku: 'x', kind: 'b' }] } }],
        ['an unknown child kind', { name: 'A', children: { other: [] } }],
        ['no children', { name: 'A' }],
        ['a numeric string qty', { name: 'A', children: { lines: [{ sku: 'x', qty: '3' }] } }],
      ]
      for (const [name, payload] of cases) {
        const expected = server.create.safeParse(payload)
        const actual = contract.createOrderInputSchema.safeParse(payload)
        assert.equal(actual.success, expected.success, name)
        if (expected.success) assert.deepEqual(actual.data, expected.data, name)
        const expectedUpdate = server.update.safeParse(payload)
        assert.equal(contract.updateOrderInputSchema.safeParse(payload).success, expectedUpdate.success, `update: ${name}`)
      }
      assert.equal(contract.createOrderInputSchema.safeParse({ name: 'A', children: { lines: [{ sku: 'x' }] } }).success, true)
    } finally {
      compiled.cleanup()
    }
  } finally {
    clean(root)
  }
})

test('every shared field schema a child row needs is imported: address, image, file and media-library in child fields compile', async () => {
  const field = (name, type) => `{ name: '${name}', type: '${type}', required: false }`
  const root = project({
    'entities/orders/orders.config.ts': `export const orderEntityConfig = {
  slug: 'orders',
  names: { singular: 'order' },
  fields: [{ name: 'name', type: 'text', required: true, display: { label: 'Name' }, api: {} }],
  childEntities: {
    lines: { table: 'order_lines', fields: [${field('home', 'address')}, ${field('photo', 'image')}, ${field('docs', 'file')}, ${field('cover', 'media-library')}, ${field('kind', 'select').replace('}', ", options: [{ value: 'a', label: 'A' }] }")}] },
  },
}\n`,
  })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(plan.diagnostics, [])
    const orders = plan.files.find(file => file.path === 'src/entities/orders.ts').content
    assert.match(orders, /import \{ addressSchema, fileObjectSchema, mediaRefSchema \} from '\.\.\/fields'/, 'imported although only child fields use them')
    const probe = [
      "import type { CreateOrderInput } from './src'",
      "export const valid: CreateOrderInput = { name: 'A', children: { lines: [{ home: { city: 'X' }, photo: 'https://e.com/a.png', docs: [{ id: '1', name: 'n', size: 1, url: 'https://e.com/a' }], cover: { mediaId: 'm', url: 'u' }, kind: 'a' }] } }",
      "// @ts-expect-error a child address is an address, not a number",
      "export const bad: CreateOrderInput = { name: 'A', children: { lines: [{ home: 5 }] } }",
    ].join('\n')
    const compiled = compile([...plan.files, { path: 'probe.ts', content: probe }])
    try {
      assert.deepEqual(compiled.diagnostics, [])
    } finally {
      compiled.cleanup()
    }
  } finally {
    clean(root)
  }
})

test('a childEntities that cannot be described fails generation instead of publishing a contradictory schema', async () => {
  const root = project({
    'entities/orders/orders.config.ts': "export const orderEntityConfig = { slug: 'orders', names: { singular: 'order' }, fields: [], childEntities: { ...sharedChildren, lines: { table: 't', fields: buildFields() } } }\n",
  })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(plan.files, [])
    assert.ok(plan.diagnostics.some(d => d.code === 'NS_CONTRACTS_ENTITY_UNREADABLE' && /childEntities/.test(d.message)), JSON.stringify(plan.diagnostics))
  } finally {
    clean(root)
  }
})

test('the module imports zod and nothing else: no Node built-ins, no server code, no registries', async () => {
  const root = project()
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    for (const file of plan.files) {
      const imports = ts.preProcessFile(file.content, true, true).importedFiles.map(entry => entry.fileName)
      for (const specifier of imports) assert.ok(specifier === 'zod' || specifier.startsWith('./') || specifier.startsWith('../'), `${file.path} imports ${specifier}`)
    }
  } finally {
    clean(root)
  }
})

test('rendering is deterministic: the same entities give the same bytes, in any discovery order', async () => {
  const root = project()
  try {
    const entities = await entitiesOf(root)
    const first = await planContracts({ entities, projectRoot: root, coreRoot: CORE_ROOT })
    const second = await planContracts({ entities: [...entities].reverse(), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(first.files, second.files)
    assert.deepEqual(renderContracts([]).map(file => file.path), ['src/entities/index.ts', 'src/envelope.ts', 'src/fields.ts', 'src/index.ts'])
    assert.ok(first.files.every(file => !/\d{4}-\d{2}-\d{2}T/.test(file.content)), 'no timestamps')
  } finally {
    clean(root)
  }
})

test('two entities that would export the same name, and an entity that cannot be read, are diagnosed before anything is written', async () => {
  const root = project({
    'entities/task2/task2.config.ts': "export const otherEntityConfig = { slug: 'to-dos', names: { singular: 'task' }, fields: [] }\n",
    'entities/broken/broken.config.ts': 'export const brokenEntityConfig = makeConfig()\n',
  })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(plan.files, [])
    assert.ok(plan.diagnostics.some(d => d.code === 'NS_CONTRACTS_NAME_CLASH' && /"tasks" and "to-dos" would both export Task/.test(d.message)), JSON.stringify(plan.diagnostics))
    assert.ok(plan.diagnostics.some(d => d.code === 'NS_CONTRACTS_ENTITY_UNREADABLE' && /broken/.test(d.message)))
  } finally {
    clean(root)
  }
})

// #227: a slug may have an underscore again (a 0.x `campaign_members` entity keeps its name, its table and its URLs)
const MEMBERS_CONFIG = `export const campaignMemberEntityConfig = {
  slug: 'campaign_members',
  tableName: 'members_table',
  enabled: true,
  names: { singular: 'campaign member', plural: 'Campaign members' },
  access: { api: true },
  fields: [{ name: 'budget', type: 'number', required: false, display: { label: 'Budget' }, api: {} }],
}
`

test('an entity slug may have an underscore: the contract, its api path and the columns of its (explicit) table', async () => {
  const root = project({
    'entities/campaign_members/campaign_members.config.ts': MEMBERS_CONFIG,
    'entities/campaign_members/migrations/001_members.sql': 'CREATE TABLE "members_table" (id TEXT PRIMARY KEY, budget NUMERIC(10, 2));\n',
  })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(plan.diagnostics, [])
    assert.ok(plan.files.some(file => file.path === 'src/entities/campaign_members.ts'))
    const members = plan.files.find(file => file.path === 'src/entities/campaign_members.ts').content
    assert.match(members, /export const campaignMembersApiPath = '\/api\/v1\/campaign_members'/)
    assert.match(members, /slug: 'campaign_members'/)
    // the column type comes from the entity's tableName, not from the slug: NUMERIC arrives as a string
    assert.match(members, /budget: z\.string\(\)\.nullish\(\)/)
    assert.match(plan.files.find(file => file.path === 'src/entities/index.ts').content, /export \* from '\.\/campaign_members'/)
  } finally {
    clean(root)
  }
})

test('a slug still has to start with a letter and use only a-z, 0-9, - and _; "a_b" and "a-b" would clash', async () => {
  const bad = project({ 'entities/Bad/bad.config.ts': "export const badEntityConfig = { slug: 'Bad_Slug', fields: [] }\n" })
  try {
    const plan = await planContracts({ entities: await entitiesOf(bad), projectRoot: bad, coreRoot: CORE_ROOT })
    assert.ok(plan.diagnostics.some(d => d.code === 'NS_CONTRACTS_BAD_SLUG'), JSON.stringify(plan.diagnostics))
  } finally {
    clean(bad)
  }
  const clash = project({
    'entities/a_b/a_b.config.ts': "export const aUnderscoreEntityConfig = { slug: 'a_b', names: { singular: 'ab' }, fields: [] }\n",
    'entities/a-b/a-b.config.ts': "export const aHyphenEntityConfig = { slug: 'a-b', names: { singular: 'ab' }, fields: [] }\n",
  })
  try {
    const plan = await planContracts({ entities: await entitiesOf(clash), projectRoot: clash, coreRoot: CORE_ROOT })
    assert.ok(plan.diagnostics.some(d => d.code === 'NS_CONTRACTS_NAME_CLASH'), JSON.stringify(plan.diagnostics))
  } finally {
    clean(clash)
  }
})

test('nextspark prepare serves an entity whose slug has an underscore: routes, registries, api path, table name', { timeout: 180_000 }, async () => {
  const root = project({
    'entities/campaign_members/campaign_members.config.ts': MEMBERS_CONFIG,
    'entities/campaign_members/messages/en.json': '{"title":"Members"}\n',
    'config/permissions.config.ts': [
      'export const PERMISSIONS_CONFIG_OVERRIDES = {',
      '  entities: {',
      '    campaign_members: [',
      "      { action: 'create', label: 'Create', description: 'Create', roles: ['owner', 'admin'] },",
      "      { action: 'list', label: 'List', description: 'List', roles: ['owner', 'admin', 'member'] },",
      '    ],',
      '  },',
      '}',
      '',
    ].join('\n'),
  })
  try {
    const result = await prepareHost(config(root), { mode: 'production' })
    assert.equal(result.contracts.files > 0, true)
    for (const route of ['page.tsx', 'create/page.tsx', '[id]/page.tsx', '[id]/edit/page.tsx', 'layout.tsx']) {
      assert.ok(existsSync(join(root, 'src/app/dashboard/(main)/campaign_members', route)), `the dashboard route ${route}`)
    }
    const registries = join(root, '.nextspark/registries')
    const entityRegistry = readFileSync(join(registries, 'entity-registry.ts'), 'utf8')
    assert.match(entityRegistry, /'campaign_members': \{/)
    assert.match(entityRegistry, /tableName: campaignMemberEntityConfig\.tableName \|\| campaignMemberEntityConfig\.slug/)
    assert.match(readFileSync(join(registries, 'route-handlers.ts'), 'utf8'), /path: '\/api\/v1\/campaign_members'/)
    assert.match(readFileSync(join(registries, 'entity-types.ts'), 'utf8'), /export type EntityName = 'campaign_members'/)
    assert.match(readFileSync(join(registries, 'translation-registry.ts'), 'utf8'), /campaign_members/)
    const permissions = readFileSync(join(registries, 'permissions-registry.ts'), 'utf8')
    // the actions are derived at runtime from the config the module imports: the slug is registered, the config has the actions
    assert.match(permissions, /ENTITY_DISPLAY_NAMES: Record<string, string> = \{[^}]*"campaign_members":/)
    assert.match(permissions, /PERMISSIONS_CONFIG_OVERRIDES/)
    const permissionsConfig = readFileSync(join(root, 'config/permissions.config.ts'), 'utf8')
    assert.match(permissionsConfig, /campaign_members: \[[\s\S]*action: 'create'[\s\S]*action: 'list'/)
    assert.deepEqual((await checkHost(config(root))).problems, [])
  } finally {
    clean(root)
  }
})

test('publishing: only files the record owns are replaced or deleted, a foreign file stops the run, an unchanged file is not touched', () => {
  const root = temp()
  try {
    const files = [{ path: 'src/index.ts', content: 'export {}\n' }, { path: 'src/entities/a.ts', content: 'export const a = 1\n' }]
    const first = publishContracts({ root, files })
    assert.deepEqual(first.written.sort(), ['src/entities/a.ts', 'src/index.ts'])
    assert.deepEqual(readContractsRecord(root).files, { 'src/entities/a.ts': sha(files[1].content), 'src/index.ts': sha(files[0].content) })
    assert.deepEqual(checkContracts({ root, files }), { ok: true, problems: [] })

    // A recorded hash that no longer matches the file is reported, and a CRLF record is still read
    const recordPath = join(root, 'contracts.generation.json')
    const goodRecord = readFileSync(recordPath, 'utf8')
    writeFileSync(recordPath, goodRecord.replace(sha(files[0].content), 'f'.repeat(64)))
    const staleHash = checkContracts({ root, files })
    assert.deepEqual(staleHash.problems.map(p => `${p.state} ${p.path}`), ['stale contracts.generation.json'])
    assert.match(staleHash.problems[0].detail, /records an outdated hash for src\/index\.ts; run nextspark prepare to refresh the record/)
    // An entry of a file that is gone, another generator and another order of the keys are out of date too
    const record = JSON.parse(goodRecord)
    const variants = {
      'an entry of a file that is gone': { ...record, files: { ...record.files, 'src/gone.ts': sha(files[0].content) } },
      'another generator': { ...record, generator: 'something else' },
      'another order of the keys': { ...record, files: Object.fromEntries(Object.entries(record.files).reverse()) },
    }
    for (const [name, variant] of Object.entries(variants)) {
      writeFileSync(recordPath, `${JSON.stringify(variant, null, 2)}\n`)
      const outdated = checkContracts({ root, files })
      assert.deepEqual(outdated.problems.map(p => `${p.state} ${p.path}`), ['stale contracts.generation.json'], name)
      assert.match(outdated.problems[0].detail, /out of date; run nextspark prepare/, name)
    }
    writeFileSync(recordPath, goodRecord.replace(/\n/g, '\r\n'))
    assert.deepEqual(checkContracts({ root, files }), { ok: true, problems: [] })
    writeFileSync(recordPath, goodRecord)

    // Nothing changed: nothing is touched
    // Whole seconds: a fractional millisecond does not survive utimes/stat on every filesystem
    const past = new Date(Math.floor((Date.now() - 60_000) / 1000) * 1000)
    for (const path of ['src/index.ts', 'src/entities/a.ts', 'contracts.generation.json']) utimesSync(join(root, path), past, past)
    const second = publishContracts({ root, files })
    assert.deepEqual([second.written, second.deleted, second.unchanged], [[], [], 2])
    for (const path of ['src/index.ts', 'src/entities/a.ts', 'contracts.generation.json']) assert.equal(lstatSync(join(root, path)).mtimeMs, past.getTime(), path)

    // An entity goes away: its generated file is deleted; a file of the user's in src/ stays
    write(root, 'src/mine.ts', 'export const mine = 1\n')
    const third = publishContracts({ root, files: [files[0]] })
    assert.deepEqual(third.deleted, ['src/entities/a.ts'])
    assert.equal(existsSync(join(root, 'src/entities/a.ts')), false)
    assert.equal(readFileSync(join(root, 'src/mine.ts'), 'utf8'), 'export const mine = 1\n')

    // A generated file edited by hand is not overwritten
    write(root, 'src/index.ts', 'export const edited = true\n')
    assert.throws(() => publishContracts({ root, files: [{ path: 'src/index.ts', content: 'export {}\n' }] }), error => error instanceof ContractsPublishError && /src\/index\.ts was edited by hand/.test(error.message))
    assert.equal(readFileSync(join(root, 'src/index.ts'), 'utf8'), 'export const edited = true\n')
    const staleCheck = checkContracts({ root, files: [{ path: 'src/index.ts', content: 'export {}\n' }] })
    assert.deepEqual(staleCheck.problems.map(p => `${p.state} ${p.path}`), ['stale src/index.ts'])

    // A file of the user's at a target path is foreign, and a hand-edited stale file is kept, not deleted
    assert.throws(() => publishContracts({ root, files: [{ path: 'src/index.ts', content: 'export {}\n' }, { path: 'src/mine.ts', content: 'export {}\n' }] }), error => /src\/mine\.ts exists and nextspark prepare did not write it/.test(error.message))
    write(root, 'src/entities/b.ts', 'export const b = 1\n')
    publishContracts({ root, files: [{ path: 'src/index.ts', content: 'export const edited = true\n' }, { path: 'src/entities/b.ts', content: 'export const b = 1\n' }] })
    write(root, 'src/entities/b.ts', 'export const b = "edited"\n')
    const kept = publishContracts({ root, files: [{ path: 'src/index.ts', content: 'export const edited = true\n' }] })
    assert.deepEqual([kept.deleted, kept.kept], [[], ['src/entities/b.ts']])
    assert.ok(existsSync(join(root, 'src/entities/b.ts')))
  } finally {
    clean(root)
  }
})

const sha = content => require('node:crypto').createHash('sha256').update(content).digest('hex')

test('publishing refuses a symlink in the way and a record it cannot trust', () => {
  const root = temp()
  const outside = temp()
  try {
    mkdirSync(join(root, 'src'))
    symlinkSync(outside, join(root, 'src/entities'), 'dir')
    assert.throws(() => publishContracts({ root, files: [{ path: 'src/entities/a.ts', content: 'export {}\n' }] }), /symlink/)
    assert.deepEqual(readdirSync(outside), [])
    write(root, 'contracts.generation.json', '{ nope')
    assert.throws(() => publishContracts({ root, files: [] }), error => error instanceof ContractsPublishError && /not valid JSON/.test(error.message))
    write(root, 'contracts.generation.json', JSON.stringify({ schemaVersion: 1, files: { '../escape.ts': 'x' } }))
    assert.throws(() => readContractsRecord(root), /outside src\//)
  } finally {
    clean(root)
    clean(outside)
  }
})

test('the target: .nextspark/contracts by default, a linked contracts package when it points back at the project', () => {
  const base = temp()
  try {
    const web = join(base, 'web')
    mkdirSync(web)
    assert.deepEqual(resolveContractsTarget(web), { root: join(web, '.nextspark/contracts'), kind: 'default', label: '.nextspark/contracts' })

    // A package that does not name this project is not written
    write(base, 'packages/contracts/package.json', JSON.stringify({ name: '@project/contracts' }))
    assert.equal(resolveContractsTarget(web).kind, 'default')
    write(base, 'packages/contracts/package.json', JSON.stringify({ name: '@project/contracts', nextspark: { contractsProject: '../../other' } }))
    assert.equal(resolveContractsTarget(web).kind, 'default')

    // web+mobile monorepo: packages/contracts beside web/ and mobile/
    write(base, 'packages/contracts/package.json', JSON.stringify({ name: '@project/contracts', nextspark: { contractsProject: '../../web' } }))
    assert.deepEqual(resolveContractsTarget(web), { root: join(base, 'packages/contracts'), kind: 'package', label: '../packages/contracts' })

    // this repository: apps/dev feeds packages/contracts two levels up
    const dev = join(base, 'apps/dev')
    mkdirSync(dev, { recursive: true })
    write(base, 'packages/contracts/package.json', JSON.stringify({ name: '@project/contracts', nextspark: { contractsProject: '../../apps/dev' } }))
    assert.equal(resolveContractsTarget(dev).label, '../../packages/contracts')
    assert.equal(resolveContractsTarget(web).kind, 'default', 'a package fed by another project is not written by this one')

    // a project that carries its own packages/contracts (nextspark add mobile on a flat project)
    write(web, 'packages/contracts/package.json', JSON.stringify({ name: '@project/contracts', nextspark: { contractsProject: '../..' } }))
    assert.equal(resolveContractsTarget(web).label, 'packages/contracts')
  } finally {
    clean(base)
  }
})

test('nextspark prepare: the contracts are published with the host, checked by --check, and a stale or edited module is reported', { timeout: 180_000 }, async () => {
  const root = project()
  try {
    const host = config(root)
    const first = await prepareHost(host, { mode: 'production' })
    assert.equal(first.contracts.label, '.nextspark/contracts')
    assert.equal(first.contracts.written.length, first.contracts.files)
    assert.ok(existsSync(join(root, '.nextspark/contracts/src/entities/tasks.ts')))
    assert.equal(first.contracts.warnings.length, 2, 'unreadable fields are reported, not hidden')
    assert.deepEqual(await checkHost(host), { ok: true, problems: [] })

    // The same sources give the same bytes: a second run writes nothing
    const second = await prepareHost(host, { mode: 'production' })
    assert.deepEqual([second.contracts.written, second.contracts.deleted], [[], []])

    // An entity edit makes the contracts stale for --check, and prepare brings them back
    write(root, 'entities/tasks/tasks.fields.ts', FIELDS.replace("'todo', label: 'To Do' }", "'todo', label: 'To Do' },\n  { value: 'blocked', label: 'Blocked' }"))
    const stale = await checkHost(host)
    assert.ok(stale.problems.some(p => p.state === 'stale' && p.path === '.nextspark/contracts/src/entities/tasks.ts'), JSON.stringify(stale.problems))
    await prepareHost(host, { mode: 'production' })
    assert.match(readFileSync(join(root, '.nextspark/contracts/src/entities/tasks.ts'), 'utf8'), /'todo', 'blocked', 'in-progress', 'done'/)
    assert.deepEqual((await checkHost(host)).problems, [])

    // A hand edit is reported by --check and stops prepare, before anything else is written
    write(root, '.nextspark/contracts/src/index.ts', 'export const edited = true\n')
    assert.ok((await checkHost(host)).problems.some(p => p.path === '.nextspark/contracts/src/index.ts'))
    write(root, 'templates/late/page.tsx', 'export default function Late() { return null }\n')
    await assert.rejects(prepareHost(host, { mode: 'production' }), error => error instanceof PrepareError && /src\/index\.ts was edited by hand/.test(error.message))
    assert.equal(existsSync(join(root, 'src/app/late/page.tsx')), false, 'the host was not published either')
  } finally {
    clean(root)
  }
})

test('a linked packages/contracts receives the module instead of .nextspark/contracts (web + mobile monorepo)', { timeout: 180_000 }, async () => {
  const base = temp()
  try {
    const web = join(base, 'web')
    const project_ = project()
    // Move the project source under web/
    const { cpSync } = await import('node:fs')
    cpSync(project_, web, { recursive: true })
    clean(project_)
    write(base, 'packages/contracts/package.json', JSON.stringify({ name: '@project/contracts', private: true, nextspark: { contractsProject: '../../web' } }))
    const host = config(web)
    const result = await prepareHost(host, { mode: 'production' })
    assert.equal(result.contracts.kind, 'package')
    assert.ok(existsSync(join(base, 'packages/contracts/src/index.ts')))
    assert.ok(existsSync(join(base, 'packages/contracts/contracts.generation.json')))
    assert.equal(existsSync(join(web, '.nextspark/contracts')), false)
    assert.deepEqual((await checkHost(host)).problems, [])
    // The package.json the scaffold owns is never touched
    assert.equal(JSON.parse(readFileSync(join(base, 'packages/contracts/package.json'), 'utf8')).name, '@project/contracts')
  } finally {
    clean(base)
  }
})

test('the CLI script prints the contracts line and warnings, and --check reports the module', { timeout: 180_000 }, () => {
  const root = project()
  try {
    const cli = join(CORE_ROOT, 'scripts/build/registry/host/prepare-cli.mjs')
    const ran = spawnSync(process.execPath, [cli, '--production'], { cwd: root, encoding: 'utf8' })
    assert.equal(ran.status, 0, ran.stdout + ran.stderr)
    assert.match(ran.stdout, /Generated the portable contracts \(\d+ files\) in \.nextspark\/contracts: \d+ written, 0 deleted, 0 unchanged\./)
    assert.match(ran.stdout, /Warning: contracts: notes: field "kind"/)
    const checked = spawnSync(process.execPath, [cli, '--check'], { cwd: root, encoding: 'utf8' })
    assert.equal(checked.status, 0, checked.stdout + checked.stderr)
    assert.match(checked.stdout, /and the portable contracts match/)
    write(root, '.nextspark/contracts/src/envelope.ts', 'export {}\n')
    const stale = spawnSync(process.execPath, [cli, '--check'], { cwd: root, encoding: 'utf8' })
    assert.equal(stale.status, 1)
    assert.match(stale.stderr, /src\/envelope\.ts/)
  } finally {
    clean(root)
  }
})

test('access.api as an object: the four operations are read, any other key stops the contract with a message (#376)', async () => {
  const root = project({
    'entities/ok/ok.config.ts': "export const okEntityConfig = { slug: 'ok', access: { api: { read: true, create: false } }, fields: [] }\n",
    'entities/typo/typo.config.ts': "export const typoEntityConfig = { slug: 'typo', access: { api: { reed: true } }, fields: [] }\n",
  })
  try {
    const read = (file, exportName) => readEntityContract({ file: join(root, file), exportName, projectRoot: root })
    assert.equal((await read('entities/ok/ok.config.ts', 'okEntityConfig')).error, undefined)
    assert.match((await read('entities/typo/typo.config.ts', 'typoEntityConfig')).error, /unknown operation "reed" in access\.api/)
  } finally {
    clean(root)
  }
})

test('defaultValue: null, [], {} and nested arrays and objects of literals reach the contract as values (#399)', async () => {
  const config = `const NONE = []
export const gadgetEntityConfig = {
  slug: 'gadgets',
  names: { singular: 'gadget', plural: 'Gadgets' },
  fields: [
    { name: 'title', type: 'text', required: true, display: { label: 'Title' }, api: {} },
    { name: 'a', type: 'tags', required: false, defaultValue: [], display: { label: 'A' }, api: {} },
    { name: 'b', type: 'json', required: false, defaultValue: {}, display: { label: 'B' }, api: {} },
    { name: 'c', type: 'text', required: false, defaultValue: null, display: { label: 'C' }, api: {} },
    { name: 'd', type: 'json', required: false, defaultValue: [1, 'a', true], display: { label: 'D' }, api: {} },
    { name: 'e', type: 'json', required: false, defaultValue: { a: 1, 'b-c': ['x', { k: null }], f: {} }, display: { label: 'E' }, api: {} },
    { name: 'f', type: 'tags', required: false, defaultValue: NONE, display: { label: 'F' }, api: {} },
    { name: 'g', type: 'json', required: false, defaultValue: { "a'b": 'x\\\\y\\rz', 'c\\u2028d': ['\\u2029', 'q\\nr'] }, display: { label: 'G' }, api: {} },
    { name: 'h', type: 'number', required: false, defaultValue: -0, display: { label: 'H' }, api: {} },
  ],
}\n`
  const root = project({ 'entities/gadgets/gadgets.config.ts': config })
  try {
    const plan = await planContracts({ entities: await entitiesOf(root), projectRoot: root, coreRoot: CORE_ROOT })
    assert.deepEqual(plan.diagnostics, [])
    const gadgets = plan.files.find(file => file.path === 'src/entities/gadgets.ts').content
    assert.match(gadgets, /name: 'a', type: 'tags', required: false, defaultValue: \[\],/)
    assert.match(gadgets, /name: 'b', type: 'json', required: false, defaultValue: \{\},/)
    assert.match(gadgets, /name: 'c', type: 'text', required: false, defaultValue: null,/)
    assert.match(gadgets, /defaultValue: \[1, 'a', true\],/)
    assert.match(gadgets, /defaultValue: \{ a: 1, 'b-c': \['x', \{ k: null \}\], f: \{\} \},/)
    assert.match(gadgets, /name: 'f', type: 'tags', required: false, defaultValue: \[\],/)
    // line and paragraph separators are written as escapes, not as raw characters
    assert.ok(gadgets.includes("'c\\u2028d'") && gadgets.includes("'\\u2029'") && !/[\u2028\u2029]/.test(gadgets))
    // the generated module compiles, and the descriptor holds each default in place (no shared reference between fields)
    const compiled = compile(plan.files)
    try {
      assert.deepEqual(compiled.diagnostics, [])
      const entity = compiled.load('src/entities/gadgets.js').gadgetEntity
      const byName = Object.fromEntries(entity.fields.map(field => [field.name, field.defaultValue]))
      assert.deepEqual(byName.a, [])
      assert.deepEqual(byName.b, {})
      assert.equal(byName.c, null)
      assert.deepEqual(byName.d, [1, 'a', true])
      assert.deepEqual(byName.e, { a: 1, 'b-c': ['x', { k: null }], f: {} })
      assert.notEqual(byName.a, byName.f)
      // quotes, backslashes, carriage returns, line and paragraph separators survive the round trip, in keys and in values
      assert.deepEqual(byName.g, { "a'b": 'x\\y\rz', 'c\u2028d': ['\u2029', 'q\nr'] })
      assert.ok(Object.is(byName.h, -0))
    } finally {
      compiled.cleanup()
    }
  } finally {
    clean(root)
  }
})

test('defaultValue: a spread, a call, a computed key and an unresolved identifier stay unknown and warn (#399)', async () => {
  const config = `export const widgetEntityConfig = {
  slug: 'widgets',
  fields: [
    { name: 'a', type: 'json', required: false, defaultValue: [...other], display: {}, api: {} },
    { name: 'b', type: 'json', required: false, defaultValue: make(), display: {}, api: {} },
    { name: 'c', type: 'json', required: false, defaultValue: { [key]: 1 }, display: {}, api: {} },
    { name: 'd', type: 'json', required: false, defaultValue: [unknownName], display: {}, api: {} },
    { name: 'e', type: 'json', required: false, defaultValue: { ...rest }, display: {}, api: {} },
    { name: 'f', type: 'json', required: false, defaultValue: { __proto__: {} }, display: {}, api: {} },
  ],
}\n`
  const root = project({ 'entities/widgets/widgets.config.ts': config })
  try {
    const result = await readEntityContract({ file: join(root, 'entities/widgets/widgets.config.ts'), exportName: 'widgetEntityConfig', projectRoot: root })
    assert.equal(result.error, undefined)
    const warnings = result.contract.warnings.filter(warning => /defaultValue/.test(warning))
    assert.equal(warnings.length, 6, JSON.stringify(result.contract.warnings))
    assert.ok(result.contract.fields.every(field => field.hasDefault && field.defaultValue === undefined))
  } finally {
    clean(root)
  }
})

test('defaultValue: keys of Object.prototype, a value nested past 8 levels and a flag of the wrong type warn instead of being taken (#399)', async () => {
  const deep = '['.repeat(10) + ']'.repeat(10)
  const config = `export const gizmoEntityConfig = {
  slug: 'gizmos',
  access: { shared: [] },
  taxonomies: { enabled: true, types: [{ type: 'tag', field: ['tags'] }] },
  fields: [
    { name: 'a', type: 'json', required: false, defaultValue: { constructor: 1 }, display: {}, api: {} },
    { name: 'b', type: 'json', required: false, defaultValue: { toString: 1 }, display: {}, api: {} },
    { name: 'c', type: 'json', required: false, defaultValue: ${deep}, display: {}, api: {} },
    { name: 'd', type: 'text', required: null, defaultValue: 'x', display: {}, api: { readOnly: [] } },
  ],
}\n`
  const root = project({ 'entities/gizmos/gizmos.config.ts': config })
  try {
    const { contract } = await readEntityContract({ file: join(root, 'entities/gizmos/gizmos.config.ts'), exportName: 'gizmoEntityConfig', projectRoot: root })
    const warnings = contract.warnings
    assert.equal(warnings.filter(warning => /"[ab]": `defaultValue` is not a literal/.test(warning)).length, 2, JSON.stringify(warnings))
    assert.ok(warnings.some(warning => /"c": `defaultValue` is nested deeper than 8 levels/.test(warning)), JSON.stringify(warnings))
    assert.ok(warnings.some(warning => /"d": `required` is not a literal/.test(warning)), JSON.stringify(warnings))
    assert.ok(warnings.some(warning => /"d": `api\.readOnly` is not a literal/.test(warning)), JSON.stringify(warnings))
    assert.ok(warnings.some(warning => /taxonomy type/.test(warning)), JSON.stringify(warnings))
    assert.equal(contract.shared, false)
    assert.deepEqual(contract.taxonomies, [])
  } finally {
    clean(root)
  }
})

test('every entity config of the plugins in plugins/ is readable by the contracts generation, and a missing slug says so (#454)', async () => {
  const repo = join(CORE_ROOT, '../..')
  const plugins = join(repo, 'plugins')
  const sources = new Sources(ts, repo)
  const configs = readdirSync(plugins).flatMap(plugin => {
    const dir = join(plugins, plugin, 'entities')
    return existsSync(dir) ? readdirSync(dir).flatMap(entity => readdirSync(join(dir, entity)).filter(name => name.endsWith('.config.ts')).map(name => join(dir, entity, name))) : []
  })
  assert.ok(configs.length >= 2, 'the plugins of the repo have entity configs')
  for (const file of configs) {
    const exportName = /export const (\w+EntityConfig)\b/.exec(readFileSync(file, 'utf8'))?.[1]
    assert.ok(exportName, `${file} exports its config`)
    const read = await readEntityContract({ file, exportName, projectRoot: repo, sources })
    assert.equal(read.error, undefined, `${file}: ${read.error}`)
  }
  // The same config without its slug (the mutation): the message names what is missing
  const root = temp()
  try {
    const audit = configs.find(file => file.endsWith('audit-logs.config.ts'))
    write(root, 'a.config.ts', readFileSync(audit, 'utf8').replace(/^\s*slug:.*\n/m, ''))
    const read = await readEntityContract({ file: join(root, 'a.config.ts'), exportName: 'auditLogsEntityConfig', projectRoot: root })
    assert.match(read.error, /has no `slug`: add `slug:/)
  } finally {
    clean(root)
  }
})
