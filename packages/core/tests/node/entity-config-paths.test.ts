/** The import path the registries write for an entity config is the file on disk, whether or not it has a folder of its own. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { discoverNestedEntities } from '../../scripts/build/registry/discovery/entities.mjs'

const FILES = {
  'entities/orders/orders.config.ts': "export const ordersEntityConfig = { slug: 'orders' }",
  'entities/orders/children/lines/lines.config.ts': "export const linesChildConfig = { table: 'order_lines', fields: [] }",
  'entities/orders/children/notes.config.ts': "export const notesChildConfig = { table: 'order_notes', fields: [] }",
  'entities/tags.config.ts': "export const tagsEntityConfig = { slug: 'tags' }",
}

for (const [owner, context, base] of [
  ['project', null, '@/'],
  ['plugin', { type: 'plugin', name: 'shop', importBase: '@acme/plugin-shop' }, '@acme/plugin-shop/'],
] as const) {
  test(`${owner}: every config path resolves to its file`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'ns-entity-paths-'))
    try {
      for (const [file, content] of Object.entries(FILES)) {
        mkdirSync(dirname(join(root, file)), { recursive: true })
        writeFileSync(join(root, file), content)
      }
      const entities = await discoverNestedEntities({}, join(root, 'entities'), '', 0, null, context)
      assert.deepEqual(entities.map(entity => entity.name).sort(), ['order_lines', 'order_notes', 'orders', 'tags'])
      for (const { configPath } of entities) {
        assert.ok(configPath.startsWith(base), configPath)
        assert.ok(existsSync(join(root, `${configPath.slice(base.length)}.ts`)), configPath)
      }
      assert.equal(entities.find(entity => entity.name === 'order_notes').parent, 'orders')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}
