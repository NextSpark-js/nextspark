/**
 * #637: en and es are the required catalogs; fr, de, it and pt may lag behind (a key they lack renders in English) but
 * may not hold a key English lacks or one of another kind. `scripts/i18n/missing.mjs` is what lists the gaps to fill.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-expect-error plain .mjs script, no types
import { findMessageDirs, readCatalog, missingKeys } from '../../../../scripts/i18n/missing.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const SCRIPT = path.join(ROOT, 'scripts/i18n/missing.mjs')

type Gaps = { missing: string[]; extra: string[]; wrongType: string[] }
const gaps = (root: string) => (findMessageDirs(root) as string[]).flatMap(dir =>
  Object.entries(missingKeys(readCatalog(dir)) as Record<string, Gaps>).map(([locale, gap]) => ({ dir: path.relative(root, dir), locale, ...gap })))

test('es holds every key of English in core, the templates, the plugins and the entities', () => {
  const found = gaps(ROOT).filter(g => g.locale === 'es' && g.missing.length)
  assert.deepEqual(found.map(g => `${g.dir}: ${g.missing.join(', ')}`), [])
})

test('no other locale holds a key English lacks or one of another kind', () => {
  const found = gaps(ROOT).filter(g => g.extra.length || g.wrongType.length)
  assert.deepEqual(found.map(g => `${g.locale} ${g.dir}: extra ${g.extra.join(', ')} type ${g.wrongType.join(', ')}`), [])
})

function plant(files: Record<string, unknown>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-missing-'))
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), JSON.stringify(content))
  }
  return root
}

test('the script lists a missing key per locale and exits 0, or 1 behind --strict', () => {
  const root = plant({
    'messages/en.json': { home: { title: 'Home', subtitle: 'Hi' } },
    'messages/es.json': { home: { title: 'Inicio', subtitle: 'Hola' } },
    'messages/fr.json': { home: { title: 'Accueil' } },
    'pack/messages/en/common.json': { save: 'Save' },
    'pack/messages/de/common.json': {},
  })
  try {
    const out = execFileSync('node', [SCRIPT, root], { encoding: 'utf8' })
    assert.match(out, /== fr: 1 missing/)
    assert.match(out, /home\.subtitle/)
    assert.match(out, /== de: 1 missing/)
    assert.match(out, /common\.save/)
    assert.doesNotMatch(out, /== es/)
    assert.equal(spawnSync('node', [SCRIPT, root, '--strict']).status, 1)
    assert.equal(spawnSync('node', [SCRIPT, root]).status, 0)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('es missing a key is reported as required, and extra keys or other kinds are found', () => {
  const root = plant({
    'messages/en.json': { a: 'A', n: 'N' },
    'messages/es.json': { n: 1 },
    'messages/it.json': { a: 'A', n: 'N', stray: 'x' },
  })
  try {
    const found = Object.fromEntries(gaps(root).map(g => [g.locale, g]))
    assert.deepEqual(found.es.missing, ['a'])
    assert.deepEqual(found.es.wrongType, ['n'])
    assert.deepEqual(found.it.extra, ['stray'])
    assert.match(execFileSync('node', [SCRIPT, root], { encoding: 'utf8' }), /== es \(required\): 1 missing/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
