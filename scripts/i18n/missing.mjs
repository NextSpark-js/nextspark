#!/usr/bin/env node
/**
 * Lists, per locale, the message keys English has and the locale lacks (#637).
 *
 *   pnpm i18n:missing [dir] [--strict]
 *
 * en and es are required, fr/de/it/pt may lag behind and read English for what they lack, so the list is the
 * work to fill in batches. It scans every `messages` folder under `dir` (default: the current folder): core,
 * templates, plugins and entities, in both layouts (`messages/<locale>.json` and `messages/<locale>/*.json`).
 * The exit code is 0 unless `--strict` is given and any locale lacks a key; the tests, not this script, fail on a key es lacks.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export const REQUIRED = ['en', 'es']
const SKIP = new Set(['node_modules', '.next', '.git', 'dist', '.packages', '.claude', '.turbo'])

/** Leaf path -> kind of value (string, number, array...), so a locale can be checked for wrong types too. */
const flat = (node, prefix = '') =>
  Object.entries(node).flatMap(([key, value]) =>
    value && typeof value === 'object' && !Array.isArray(value) ? flat(value, `${prefix}${key}.`) : [[`${prefix}${key}`, Array.isArray(value) ? 'array' : typeof value]])

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return {} }
}

/** locale -> Map(key -> kind), for a `messages` folder in either layout. */
export function readCatalog(dir) {
  const catalog = {}
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.json')) {
      catalog[entry.name.slice(0, -5)] = new Map(flat(readJson(path.join(dir, entry.name))))
    } else if (entry.isDirectory()) {
      const files = readdirSync(path.join(dir, entry.name)).filter(f => f.endsWith('.json'))
      if (files.length) catalog[entry.name] = new Map(files.flatMap(f => flat(readJson(path.join(dir, entry.name, f)), `${f.slice(0, -5)}.`)))
    }
  }
  return catalog
}

export function findMessageDirs(root) {
  const found = []
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIP.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.name === 'messages') found.push(full)
      else walk(full)
    }
  }
  walk(root)
  return found
}

/** { locale: { missing: [keys of English it lacks], extra: [keys English lacks], wrongType: [keys of another kind] } } for the locales of the catalog that has English. */
export function missingKeys(catalog) {
  const english = catalog.en
  if (!english) return {}
  return Object.fromEntries(Object.entries(catalog).filter(([locale]) => locale !== 'en')
    .map(([locale, keys]) => [locale, {
      missing: [...english.keys()].filter(key => !keys.has(key)).sort(),
      extra: [...keys.keys()].filter(key => !english.has(key)).sort(),
      wrongType: [...keys].filter(([key, kind]) => english.has(key) && english.get(key) !== kind).map(([key]) => key).sort(),
    }]))
}

export function report(root) {
  const lines = []
  const totals = {}
  for (const dir of findMessageDirs(root).sort()) {
    const missing = missingKeys(readCatalog(dir))
    const rel = path.relative(root, dir) || '.'
    for (const [locale, { missing: keys }] of Object.entries(missing)) {
      if (!keys.length) continue
      totals[locale] = (totals[locale] ?? 0) + keys.length
      lines.push({ locale, text: `${locale}  ${rel}  (${keys.length})\n${keys.map(k => `    ${k}`).join('\n')}` })
    }
  }
  return { lines, totals }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const root = path.resolve(args.find(a => !a.startsWith('--')) ?? '.')
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) { console.error(`not a folder: ${root}`); process.exit(2) }
  const { lines, totals } = report(root)
  for (const locale of Object.keys(totals).sort()) {
    console.log(`\n== ${locale}${REQUIRED.includes(locale) ? ' (required)' : ''}: ${totals[locale]} missing`)
    for (const line of lines.filter(l => l.locale === locale)) console.log(line.text)
  }
  if (!lines.length) console.log('No locale lacks a key English has.')
  if (args.includes('--strict') && lines.length) process.exit(1)
}
