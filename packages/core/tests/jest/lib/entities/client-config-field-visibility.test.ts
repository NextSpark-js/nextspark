/**
 * #677: the client view of an entity config carries `access.fieldVisibility` (the block editor's create page reads it),
 * and still only `basePath` otherwise.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { toClientEntityConfig } from '@/core/lib/entities/client-config'

const rule = [{ roles: ['member'], hideFields: ['seoDescription'] }]

test('carries the rule next to basePath, and nothing for an entity without access', () => {
  const withRule = toClientEntityConfig({ slug: 'pages', access: { basePath: '/', fieldVisibility: rule } } as never)
  expect(withRule.access).toEqual({ basePath: '/', fieldVisibility: rule })
  expect(toClientEntityConfig({ slug: 'tasks', access: { api: true } } as never).access).toEqual({ basePath: undefined, fieldVisibility: undefined })
  expect(toClientEntityConfig({ slug: 'tasks' } as never).access).toBeUndefined()
})

test('the generated client registry carries it too', () => {
  const generator = readFileSync(path.join(__dirname, '../../../../scripts/build/registry/generators/entity-registry.mjs'), 'utf8')
  expect(generator).toContain('fieldVisibility: ${entity.exportName}.access.fieldVisibility')
})
