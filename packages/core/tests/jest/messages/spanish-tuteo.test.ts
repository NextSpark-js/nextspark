/**
 * #649: the Spanish catalogs speak to the reader with "tú" (tienes, revisa, inicia sesión), never with "vos"
 * (tenés, revisá, iniciá sesión), in the core, in the starter, in the plugins and in the dev app.
 */
import { describe, test, expect } from '@jest/globals'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.join(__dirname, '../../../../..')
const PLACES = ['packages/core/src', 'packages/core/templates', 'plugins', 'apps/dev']

function esCatalogs(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name)
    if (['node_modules', 'dist', '.next', '.nextspark'].includes(name)) return []
    if (statSync(full).isDirectory()) return esCatalogs(full)
    const inEs = full.includes(`${path.sep}messages${path.sep}es${path.sep}`) || /[\\/](messages|translations)[\\/]es\.json$/.test(full)
    return inEs && full.endsWith('.json') ? [full] : []
  })
}

function strings(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (node && typeof node === 'object') return Object.values(node).flatMap(strings)
  return []
}

// Words that end in an accented a, e or i and are not a form of "vos": the future (revisará, podrás), the verb
// "estar", and the plain nouns and adverbs
const NOT_VOSEO = new Set([
  'está', 'estás', 'esté', 'estés', 'también', 'además', 'aquí', 'así', 'ahí', 'allí', 'aún', 'quizá', 'sí', 'mí', 'té', 'café',
  'menú', 'menús', 'sofá', 'bebé', 'caché', 'mié', 'después', 'través', 'según', 'inglés', 'francés', 'portugués', 'japonés',
  'país', 'países', 'interés', 'intereses', 'más', 'jamás', 'detrás', 'atrás', 'demás', 'fé', 'canapé', 'sé', 'dé', 'tú', 'él',
])
const FUTURE = /[a-zñ]+rás?$/

const voseo = (text: string): string[] => {
  const plain = text.replace(/\{[^}]*\}/g, ' ')
  const found = plain.match(/[\p{L}]+/gu)?.filter(word => {
    const w = word.toLowerCase()
    if (w === 'vos') return true
    return /[áéí]s?$/.test(w) && w.length > 3 && !NOT_VOSEO.has(w) && !FUTURE.test(w)
  })
  return found ?? []
}

// "usted" imperatives and the pronoun itself, as whole words (verbs that read as a subjunctive too, "que configure", stay out) ("Ingrese nombre..." is "Ingresa nombre...")
const USTED = /(?<![\p{L}])(?:usted|ustedes|ingrese|seleccione|elija|escriba|introduzca|verifique|revise|intente|contacte|vuelva|utilice|espere|pruebe|añada|asegúrese|compruebe|reintente|proporcione|arrastre|oprima)(?![\p{L}])/giu
const usted = (text: string): string[] => text.replace(/\{[^}]*\}/g, ' ').match(USTED) ?? []

describe('the Spanish catalogs use tuteo', () => {
  const files = PLACES.flatMap(place => esCatalogs(path.join(ROOT, place)))

  test('the scan finds the catalogs', () => {
    expect(files.length).toBeGreaterThan(30)
  })

  test('the scanner tells vos forms apart', () => {
    expect(voseo('Revisá tu bandeja y hacé clic')).toEqual(['Revisá', 'hacé'])
    expect(voseo('¿Ya tenés una cuenta? Iniciá sesión')).toEqual(['tenés', 'Iniciá'])
    expect(voseo('Revisa tu bandeja, ya puedes ver lo que está pendiente y cambiará mañana')).toEqual([])
  })

  test('the scanner tells usted forms apart', () => {
    expect(usted('Ingrese nombre... y seleccione una opción')).toEqual(['Ingrese', 'seleccione'])
    expect(usted('Ingresa nombre... Ingreso mensual recurrente, selecciona una opción')).toEqual([])
  })

  test.each(files.map(file => [path.relative(ROOT, file), file]))('%s has no usted forms', (_name, file) => {
    expect(strings(JSON.parse(readFileSync(file, 'utf8'))).flatMap(usted)).toEqual([])
  })

  test.each(files.map(file => [path.relative(ROOT, file), file]))('%s has no vos forms', (_name, file) => {
    const hits = strings(JSON.parse(readFileSync(file, 'utf8'))).flatMap(voseo)
    expect(hits).toEqual([])
  })

  // the security e-mails keep their Spanish copy in code, next to the English one (no English word ends in an accent)
  const SECURITY = path.join(ROOT, 'packages/core/src/lib/auth/security-notifications/templates')
  test.each(readdirSync(SECURITY).filter(name => name.endsWith('.ts')))('the security e-mail %s has no vos forms', name => {
    expect(voseo(readFileSync(path.join(SECURITY, name), 'utf8'))).toEqual([])
  })

  // Spanish outside the catalogs (code comments, docs, templates): the vos forms found there, as whole words
  const VOS_FORMS = /(?<![\p{L}])(?:vos|abrí|abrilo|buscá|conectá|contactá|creá|debés|elegí|empezá|encontrás|esperá|exponés|hacé|ingresá|iniciá|intentá|mejorá|organizate|pedí|podés|preferí|probá|querés|recibís|reconocés|restablecela|revisá|revisalo|solicitá|tenés|usá|verificá|volvé|agregá|necesitás)(?![\p{L}])/giu
  const sources = (dir: string): string[] => {
    if (!existsSync(dir)) return []
    return readdirSync(dir).flatMap(name => {
      const full = path.join(dir, name)
      if (['node_modules', 'dist', '.next', '.nextspark', 'tests', '__tests__'].includes(name)) return []
      if (statSync(full).isDirectory()) return sources(full)
      return /\.(tsx?|mjs|mdx?)$/.test(name) && name !== 'CHANGELOG.md' && !/\.test\./.test(name) ? [full] : []
    })
  }
  const codeFiles = ['packages/core/src', 'packages/core/templates', 'packages/core/docs', 'packages/cli/src', 'plugins'].flatMap(place => sources(path.join(ROOT, place)))

  test('the scan finds the code and docs', () => {
    expect(codeFiles.length).toBeGreaterThan(500)
  })

  test('no code comment, doc or template has a vos form', () => {
    const hits = codeFiles.flatMap(file => (readFileSync(file, 'utf8').match(VOS_FORMS) ?? []).map(word => `${path.relative(ROOT, file)}: ${word}`))
    expect(hits).toEqual([])
  }, 30_000) // reads thousands of files synchronously; the 5 s default is tight on a loaded machine
})
