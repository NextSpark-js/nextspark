/**
 * Tests for the block-registry generators.
 *
 * What matters is which module carries which binding. block-registry.ts holds a
 * static import of every block component, for server rendering, so whatever
 * imports it bundles every block. Client components render blocks through
 * block-registry.lazy.ts, which must not import a component statically, and read
 * configs through block-registry.client.ts, which must not import one at all.
 *
 * Run: node --test packages/core/scripts/build/registry/__tests__/block-registry.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  generateBlockRegistry,
  generateBlockRegistryClient,
  generateBlockRegistryLazy,
  generateBlockSchemas,
  generateBlockTexts
} from '../generators/block-registry.mjs'
import { generateFeatureRegistryFull } from '../generators/feature-registry.mjs'
import { readBlockText, readSchemaExport, thumbnailImport } from '../discovery/blocks.mjs'
import { validateGeneratedModule } from '../host/static-imports.mjs'
import { loadTypeScriptFor } from '../shared/typescript-compiler.mjs'
import { silenceConsoleOutput } from './quiet-console.mjs'

silenceConsoleOutput()

function block(slug, category) {
  const base = `@/blocks/${slug}`
  return {
    slug,
    name: slug,
    description: `${slug} block`,
    category,
    icon: 'Box',
    scope: ['pages'],
    hasExamples: false,
    themeName: 'default',
    paths: {
      component: `${base}/component`,
      schema: `${base}/schema`,
      fields: `${base}/fields`,
      thumbnail: `@/blocks/${slug}/thumbnail.png`,
    },
  }
}

const blocks = [block('hero', 'hero'), block('cta-section', 'cta')]
const config = { outputDir: '/tmp/registries', projectRoot: '/tmp/project' }
const staticComponentImport = /^import .* from '[^']*\/component'/m

test('the lazy registry loads each component on demand and imports none statically', () => {
  const out = generateBlockRegistryLazy(blocks)
  assert.doesNotMatch(out, staticComponentImport)
  assert.match(out, /'hero': React\.lazy\(\(\) => import\('@\/blocks\/hero\/component'\)/)
  assert.match(out, /'cta-section': React\.lazy\(\(\) => import\('@\/blocks\/cta-section\/component'\)/)
})

test('the client registry imports no component', () => {
  const out = generateBlockRegistryClient(blocks, config)
  assert.doesNotMatch(out, staticComponentImport)
  assert.doesNotMatch(out, /import\('[^']*\/component'\)/)
})

test('a block with a thumbnail file gets it through a static image import; one without keeps `undefined`', () => {
  const out = generateBlockRegistryClient([block('hero', 'hero'), { ...block('benefits', 'content'), paths: { ...block('benefits', 'content').paths, thumbnail: null } }], config)
  assert.match(out, /^import hero_thumbnail from '@\/blocks\/hero\/thumbnail\.png'$/m)
  assert.match(out, /thumbnail: hero_thumbnail,/)
  assert.doesNotMatch(out, /benefits_thumbnail/)
  assert.match(out, /thumbnail: undefined,/)
  assert.doesNotMatch(out, /\/theme\/blocks/)
})

test('the server registry imports components statically and re-exports the other halves', () => {
  const out = generateBlockRegistry(blocks, config)
  assert.match(out, staticComponentImport)
  assert.match(out, /export \* from '\.\/block-registry\.client'/)
  assert.match(out, /export \{ BLOCK_COMPONENTS \} from '\.\/block-registry\.lazy'/)
  assert.doesNotMatch(out, /React\.lazy/)
})

test('with no blocks, each half still exports what its importers expect', () => {
  assert.match(generateBlockRegistryLazy([]), /export const BLOCK_COMPONENTS\b/)
  assert.match(generateBlockRegistryClient([], config), /export const BLOCK_REGISTRY\b/)
  const server = generateBlockRegistry([], config)
  assert.match(server, /export \{ BLOCK_COMPONENTS \} from '\.\/block-registry\.lazy'/)
  assert.match(server, /export const BLOCK_COMPONENTS_SSR\b/)
})

test('the schema map imports each block schema statically, keyed by slug, in the registry grammar', async () => {
  const withSchema = [{ ...block('hero', 'hero'), exportsSchema: true }, { ...block('cta-section', 'cta'), exportsSchema: true }]
  const content = generateBlockSchemas([...withSchema, { ...block('benefits', 'content'), exportsSchema: false }])
  assert.match(content, /^import \{ schema as hero_schema \} from '@\/blocks\/hero\/schema'$/m)
  assert.match(content, /^import \{ schema as cta_section_schema \} from '@\/blocks\/cta-section\/schema'$/m)
  assert.match(content, /'hero': hero_schema/)
  assert.match(content, /'cta-section': cta_section_schema/)
  assert.doesNotMatch(content, /benefits/, 'a block without a `schema` export gets no entry')
  assert.doesNotMatch(content, /import\(|require\(/, 'nothing is loaded by a runtime path')
  const ts = await loadTypeScriptFor(process.cwd())
  assert.deepEqual(validateGeneratedModule({ ts, source: content, file: 'block-schemas.ts', grammar: 'registry' }), [])
  assert.deepEqual(validateGeneratedModule({ ts, source: generateBlockSchemas([]), file: 'block-schemas.ts', grammar: 'registry' }), [])
})

test('discovery reads the `schema` export from the syntax tree: a const zod schema only', async () => {
  const ts = await loadTypeScriptFor(process.cwd())
  const read = source => readSchemaExport(source, 'schema.ts', ts)
  const accepted = {
    'export const': "import { z } from 'zod'\nexport const schema = z.object({})",
    'export { schema } of a const': "import { z } from 'zod'\nconst schema = z.object({})\nexport { schema }",
    'export { alias as schema } of a const': "import { z } from 'zod'\nconst heroSchema = z.object({})\nexport { heroSchema as schema }",
    'exported const beside a type of the same name': "import { z } from 'zod'\nexport const schema = z.object({})\nexport type Schema = z.infer<typeof schema>",
  }
  for (const [label, source] of Object.entries(accepted)) assert.deepEqual(read(source), { exportsSchema: true }, label)

  const rejected = {
    'line comment': "// The old convention was: export const schema = z.object({})\nexport const legacySchema = 1",
    'block comment': "/* export const schema = z.object({}) */\nexport const legacySchema = 1",
    'string literal': "export const docs = 'export const schema = z.object({})'",
    'template literal': 'export const docs = `export { schema }`',
    'type-only specifier': "type schema = string\nexport { type schema }",
    'type-only export clause': "type schema = string\nexport type { schema }",
    'interface named schema': 'export interface schema { a: string }',
    'type alias named schema': 'export type schema = { a: string }',
    'function': 'export function schema() { return null }',
    'class': 'export class schema {}',
    'let': "import { z } from 'zod'\nexport let schema = z.object({})",
    'var': "import { z } from 'zod'\nexport var schema = z.object({})",
    'declare const': 'export declare const schema: unknown',
    'destructuring': "export const { schema } = { schema: 1 }",
    'export { local } of a let': "import { z } from 'zod'\nlet s = z.object({})\nexport { s as schema }",
    'export { imported as schema }': "import { heroSchema } from './base'\nexport { heroSchema as schema }",
    're-export from another module': "export { schema } from './base'",
    'renamed away': "import { z } from 'zod'\nconst schema = z.object({})\nexport { schema as heroSchema }",
    'no export at all': 'export const heroSchema = 1',
  }
  for (const [label, source] of Object.entries(rejected)) {
    const result = read(source)
    assert.equal(result.exportsSchema, false, label)
    assert.ok(result.reason.length > 0, `${label} carries a reason`)
  }
})

test('a block schema.ts discovery rejects gets no map entry, so the app still builds', async () => {
  const ts = await loadTypeScriptFor(process.cwd())
  const commented = readSchemaExport("// export const schema = z.object({})\nexport const legacySchema = 1", 'schema.ts', ts)
  const content = generateBlockSchemas([{ ...block('legacy', 'content'), exportsSchema: commented.exportsSchema }])
  assert.doesNotMatch(content, /legacy/)
  assert.match(content, /^export const BLOCK_SCHEMAS = \{\}$/m)
})

test('a thumbnail is imported only when the file is a PNG; a placeholder is ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'block-thumb-'))
  assert.equal(thumbnailImport(dir, 'hero'), null, 'no file, no import')
  writeFileSync(join(dir, 'thumbnail.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))
  assert.equal(thumbnailImport(dir, 'hero'), '@/blocks/hero/thumbnail.png')
  writeFileSync(join(dir, 'thumbnail.png'), 'Placeholder thumbnail')
  assert.equal(thumbnailImport(dir, 'hero'), null, 'text placeholder is not imported')
})

test('the blank PNG older scaffolds shipped is ignored, a PNG that differs by one byte is not (#500)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'block-thumb-blank-'))
  const blank = readFileSync(join(import.meta.dirname, 'fixtures', 'blank-thumbnail.png'))
  assert.equal(blank.length, 460)
  writeFileSync(join(dir, 'thumbnail.png'), blank)
  assert.equal(thumbnailImport(dir, 'hero'), null, 'the blank placeholder shows nothing')
  const other = Buffer.from(blank)
  other[other.length - 1] ^= 1
  writeFileSync(join(dir, 'thumbnail.png'), other)
  assert.equal(thumbnailImport(dir, 'hero'), '@/blocks/hero/thumbnail.png')
})

test('no block ships the blank thumbnail placeholder (#500)', () => {
  const blank = readFileSync(join(import.meta.dirname, 'fixtures', 'blank-thumbnail.png'))
  const root = join(import.meta.dirname, '..', '..', '..', '..', '..', '..')
  const found = []
  for (const base of ['apps/dev/blocks', 'packages/core/templates/blocks', 'packages/core/templates/projects/starter/blocks']) {
    const dir = join(root, base)
    if (!existsSync(dir)) continue
    for (const slug of readdirSync(dir)) {
      const file = join(dir, slug, 'thumbnail.png')
      if (existsSync(file) && readFileSync(file).equals(blank)) found.push(`${base}/${slug}/thumbnail.png`)
    }
  }
  assert.deepEqual(found, [])
})

test('an unreadable thumbnail.png (a directory, no permission) gives no thumbnail instead of dropping the block', () => {
  const dir = mkdtempSync(join(tmpdir(), 'block-thumb-'))
  mkdirSync(join(dir, 'thumbnail.png'))
  assert.equal(thumbnailImport(dir, 'hero'), null, 'EISDIR')
  const locked = mkdtempSync(join(tmpdir(), 'block-thumb-'))
  writeFileSync(join(locked, 'thumbnail.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  chmodSync(join(locked, 'thumbnail.png'), 0)
  if (process.getuid?.() !== 0) assert.equal(thumbnailImport(locked, 'hero'), null, 'EACCES')
})

test('discovery reads a block name and description as a string or as a text per locale (#338)', () => {
  const plain = "export const config = { slug: 'hero', name: 'Hero Section', description: 'Full width', category: 'hero' }"
  assert.equal(readBlockText(plain, 'name'), 'Hero Section')
  assert.equal(readBlockText(plain, 'description'), 'Full width')

  const perLocale = `export const config = {
    slug: 'hero',
    name: { en: 'Hero Section', es: "Sección de portada", 'pt-BR': 'Seção' },
    description: {
      en: 'Full width',
      es: 'A todo el ancho',
    },
    category: 'hero',
  }`
  assert.deepEqual(readBlockText(perLocale, 'name'), { en: 'Hero Section', es: 'Sección de portada', 'pt-BR': 'Seção' })
  assert.deepEqual(readBlockText(perLocale, 'description'), { en: 'Full width', es: 'A todo el ancho' })

  assert.equal(readBlockText("export const config = { slug: 'hero' }", 'name'), undefined)
  assert.equal(readBlockText('export const config = { name: t("hero") }', 'name'), undefined, 'a computed value is not read')
})

test('discovery reads a text with an escaped quote whole, in single, double and template literals (#696)', () => {
  assert.equal(readBlockText("export const config = { name: 'Bloque d\\'l due\u00f1o', description: 'x' }", 'name'), "Bloque d'l due\u00f1o")
  assert.equal(readBlockText('export const config = { name: "Say \\"hi\\" it\'s", description: "x" }', 'name'), 'Say "hi" it\'s')
  assert.equal(readBlockText("export const config = { name: `Plain \\`tick\\` $5`, description: 'x' }", 'name'), 'Plain `tick` $5')
  assert.equal(readBlockText('export const config = { name: `Sum ${a}`, description: \'x\' }', 'name'), undefined, 'a template with ${} is computed')
  assert.equal(readBlockText("export const config = { name: 'Line\\none', description: 'x' }", 'name'), 'Line\none')
  assert.deepEqual(
    readBlockText("export const config = { name: { en: 'Owner\\'s block', es: \"Bloque d'l due\u00f1o\", fr: 'Bloc d\\'accueil' }, description: 'x' }", 'name'),
    { en: "Owner's block", es: "Bloque d'l due\u00f1o", fr: "Bloc d'accueil" }
  )
  assert.equal(readBlockText("export const config = { name: \"it's\", description: 'x' }", 'name'), "it's", 'an apostrophe inside double quotes')
})

test('the client registry keeps one text per name and description, and block-texts.ts the text of every language (#338, #696)', () => {
  const localized = {
    ...block('hero', 'hero'),
    name: { en: 'Hero Section', es: 'Sección de portada' },
    description: { es: 'A todo el ancho', fr: 'Pleine largeur' },
  }
  const plain = block('cta-section', 'cta')
  const client = generateBlockRegistryClient([localized, plain], config)
  assert.match(client, /name: "Hero Section",/, 'the English text')
  assert.match(client, /description: "A todo el ancho",/, 'no English text: the first one')
  assert.match(client, /name: "cta-section",/)
  assert.match(client, /description: "cta-section block",/)
  assert.doesNotMatch(client, /Sección de portada|Pleine largeur/, 'the other languages stay out of the client registry')

  const texts = generateBlockTexts([localized, plain])
  assert.match(texts, /'hero': \{ name: \{"en":"Hero Section","es":"Sección de portada"\}, description: \{"es":"A todo el ancho","fr":"Pleine largeur"\} \}/)
  assert.doesNotMatch(texts, /cta-section/, 'a block with plain texts has no entry')
  assert.match(generateBlockTexts([plain]), /BLOCK_TEXTS: .* = \{\}\n/)

  const server = generateBlockRegistry([localized, plain], config)
  assert.match(server, /from '\.\/block-texts'/)
  assert.match(server, /export const BLOCK_REGISTRY/)
})

test('a per-language text with an apostrophe or a quote stays valid TypeScript in the client registry (#696)', async () => {
  const tricky = { ...block('note', 'content'), name: { en: "Founder's note", es: 'Nota' }, description: { fr: 'Section d\'accueil "bis"' } }
  const out = generateBlockRegistryClient([tricky], config)
  assert.match(out, /name: "Founder's note",/)
  assert.match(out, /description: "Section d'accueil \\"bis\\"",/)
  const ts = await loadTypeScriptFor(process.cwd())
  const diagnostics = ts.transpileModule(out, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext } }).diagnostics
  assert.deepEqual(diagnostics, [])
})

test('a plain-string name with an apostrophe, a quote or a line break stays valid TypeScript in the client registry (#696)', async () => {
  const tricky = { ...block('owner', 'content'), name: "Owner's block", description: 'Line\nnext "bis"' }
  const ts = await loadTypeScriptFor(process.cwd())
  for (const out of [generateBlockRegistryClient([tricky], config), generateBlockTexts([{ ...tricky, name: { en: "Owner's block" } }])]) {
    assert.match(out, /"Owner's block"/)
    if (out.includes('Auto-generated Block Registry')) assert.match(out, /description: "Line\\nnext \\"bis\\""/)
    const diagnostics = ts.transpileModule(out, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext } }).diagnostics
    assert.deepEqual(diagnostics, [])
  }
})

test('a block tag in a test is found in the client registry when the name holds a quote or a brace (#696)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tags-'))
  mkdirSync(join(dir, 'tests/cypress/e2e'), { recursive: true })
  writeFileSync(join(dir, 'tests/cypress/e2e/owner.cy.ts'), "describe('x', { tags: ['@b-owner'] }, () => {})\n")
  writeFileSync(join(dir, 'block-registry.client.ts'), generateBlockRegistryClient([{ ...block('owner', 'content'), name: "Owner's {block}" }], config))
  const result = await generateFeatureRegistryFull('t', dir, dir)
  assert.deepEqual(result.validation.errors, [])
})

test('the block names and descriptions of the starter and shared templates carry en and es (#683, #696)', () => {
  const templates = join(import.meta.dirname, '../../../../templates')
  const dirs = [join(templates, 'blocks'), join(templates, 'projects/starter/blocks'), join(templates, 'features/pages/blocks')]
  let checked = 0
  for (const dir of dirs) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name, 'config.ts')
      if (!entry.isDirectory() || !existsSync(file)) continue
      for (const field of ['name', 'description']) {
        const text = readBlockText(readFileSync(file, 'utf8'), field)
        assert.equal(typeof text, 'object', `${file}: ${field} per locale`)
        assert.ok(text.en && text.es && text.es !== text.en, `${file}: ${field} en and es differ`)
      }
      checked++
    }
  }
  assert.equal(checked, 11)
})
