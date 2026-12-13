/**
 * Every literal translation key a template's own files and the core routes use must exist in the
 * messages the build merges (core, then the template), for every locale. A missing key prints
 * `MISSING_MESSAGE` for each prerendered page that renders it, so a new key without its text
 * shows up in the build log of a fresh project (#203).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TEMPLATES = path.join(CORE, 'templates/projects')
const LOCALES = ['en', 'es', 'fr', 'de', 'it', 'pt']
type Json = Record<string, unknown>

function merge(a: Json, b: Json): Json {
  const out: Json = { ...a }
  for (const [k, v] of Object.entries(b)) {
    const prev = out[k]
    out[k] = v && typeof v === 'object' && prev && typeof prev === 'object' ? merge(prev as Json, v as Json) : v
  }
  return out
}

const readJson = (file: string): Json => JSON.parse(fs.readFileSync(file, 'utf8'))

/** Core's catalog as the runtime merges it: the locale over English (loadMergedTranslations' fallback chain). */
function coreMessages(locale: string): Json {
  return locale === 'en' ? coreLocale('en') : merge(coreLocale('en'), coreLocale(locale))
}

function coreLocale(locale: string): Json {
  const dir = path.join(CORE, 'src/messages', locale)
  return Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), readJson(path.join(dir, f))]))
}

/** The template's messages by locale: one `<locale>/<namespace>.json` per namespace, or a single `<locale>.json`. */
function templateMessages(template: string): Record<string, Json> {
  const dir = path.join(TEMPLATES, template, 'messages')
  const out: Record<string, Json> = {}
  for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (entry.isFile() && entry.name.endsWith('.json')) out[entry.name.slice(0, -5)] = readJson(path.join(dir, entry.name))
    else if (entry.isDirectory()) {
      const sub = path.join(dir, entry.name)
      out[entry.name] = Object.fromEntries(fs.readdirSync(sub).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), readJson(path.join(sub, f))]))
    }
  }
  return out
}

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const f = path.join(dir, e.name)
    return e.isDirectory() ? (e.name === 'node_modules' || e.name === 'tests' ? [] : walk(f)) : /\.tsx?$/.test(e.name) ? [f] : []
  })
}

const KEY_METHODS = new Set(['rich', 'markup', 'raw', 'has'])

/**
 * `const t = useTranslations('ns')` / `await getTranslations('ns')`, then `t('a.b')` (also `t.rich/markup/raw/has`):
 * the full literal keys. A call with a non-literal argument clears the name, so a later `t` in the same file is not
 * read with a stale namespace.
 */
function literalKeys(file: string): string[] {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const namespaces = new Map<string, string>()
  const keys: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const call = ts.isAwaitExpression(node.initializer) ? node.initializer.expression : node.initializer
      if (ts.isCallExpression(call) && /^(useTranslations|getTranslations|getPublicTranslations)$/.test(call.expression.getText(source))) {
        const [arg] = call.arguments
        if (arg && ts.isStringLiteralLike(arg)) namespaces.set(node.name.text, arg.text)
        else namespaces.delete(node.name.text)
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const name = ts.isIdentifier(callee) ? callee
        : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && KEY_METHODS.has(callee.name.text) ? callee.expression
        : undefined
      if (name && namespaces.has(name.text)) {
        const [arg] = node.arguments
        if (arg && ts.isStringLiteralLike(arg)) keys.push(`${namespaces.get(name.text)}.${arg.text}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return keys
}

const has = (messages: Json, key: string): boolean =>
  typeof key.split('.').reduce<unknown>((m, part) => (m && typeof m === 'object' ? (m as Json)[part] : undefined), messages) === 'string'

function missing(files: string[], messagesByLocale: Record<string, Json>): string[] {
  const keys = files.flatMap(f => literalKeys(f).map(k => [path.relative(CORE, f), k] as const))
  return Object.entries(messagesByLocale).flatMap(([locale, messages]) =>
    keys.filter(([, k]) => !has(messages, k)).map(([f, k]) => `${locale}: ${k} (${f})`))
}

test('core routes only use keys that core ships, in every locale', () => {
  const byLocale = Object.fromEntries(LOCALES.map(l => [l, coreMessages(l)]))
  assert.deepEqual(missing(walk(path.join(CORE, 'src/routes')), byLocale), [])
})

test('core components only use keys that core ships, in every locale', () => {
  const byLocale = Object.fromEntries(LOCALES.map(l => [l, coreMessages(l)]))
  assert.deepEqual(missing(walk(path.join(CORE, 'src/components')), byLocale), [])
})

// Each locale is read over English, as the runtime does, so a key that only `en` has passes: the fr/de/it/pt block-editor
// (`admin.builder.*`) and a few more keys are still English-only today, a separate translation cleanup.

/** JSON.parse keeps the last of two equal keys, so a duplicated block silently drops the first one's text. */
function duplicateKeys(file: string): string[] {
  const source = ts.parseJsonText(file, fs.readFileSync(file, 'utf8'))
  const dups: string[] = []
  const visit = (node: ts.Node, trail: string): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const seen = new Set<string>()
      for (const p of node.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isStringLiteral(p.name)) continue
        const here = trail ? `${trail}.${p.name.text}` : p.name.text
        if (seen.has(p.name.text)) dups.push(`${path.relative(CORE, file)}: ${here}`)
        seen.add(p.name.text)
        visit(p.initializer, here)
      }
    } else ts.forEachChild(node, n => visit(n, trail))
  }
  visit(source, '')
  return dups
}

test('no message file repeats a key in the same object', () => {
  const files = [path.join(CORE, 'src/messages'), TEMPLATES].flatMap(d => walkJson(d))
  assert.deepEqual(files.flatMap(duplicateKeys), [])
})

function walkJson(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const f = path.join(dir, e.name)
    return e.isDirectory() ? (e.name === 'node_modules' ? [] : walkJson(f)) : e.name.endsWith('.json') && f.includes(`${path.sep}messages${path.sep}`) ? [f] : []
  })
}

for (const template of fs.readdirSync(TEMPLATES)) {
  test(`template ${template} only uses keys that core or the template ships`, () => {
    const own = templateMessages(template)
    const locales = Object.keys(own)
    assert.ok(locales.length > 0, `${template} ships no messages`)
    // The template's locale over its own English, as the runtime reads it (fallback chain locale -> en): a key only
    // en and es hold renders in English in fr, de, it and pt (#694).
    // An entity's messages (`entities/<name>/messages/<locale>.json`) are the namespace `<name>`, over its own English too.
    const entityMessages = (l: string): Json => {
      const dir = path.join(TEMPLATES, template, 'entities')
      const read = (name: string, loc: string): Json => {
        const f = path.join(dir, name, 'messages', `${loc}.json`)
        return fs.existsSync(f) ? readJson(f) : {}
      }
      return Object.fromEntries((fs.existsSync(dir) ? fs.readdirSync(dir) : []).map(name => [name, merge(read(name, 'en'), read(name, l))]))
    }
    const byLocale = Object.fromEntries(locales.map(l => [l, merge(merge(merge(coreMessages(LOCALES.includes(l) ? l : 'en'), l === 'en' ? {} : own.en ?? {}), own[l]), entityMessages(l))]))
    const files = ['components', 'templates', 'blocks', 'lib'].flatMap(d => walk(path.join(TEMPLATES, template, d)))
    assert.deepEqual(missing(files, byLocale), [])
  })
}
