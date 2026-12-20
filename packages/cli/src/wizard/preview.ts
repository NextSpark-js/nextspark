/**
 * NextSpark Interactive Theme Preview
 *
 * Provides visual preview of files that will be generated based on wizard configuration.
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import chalk from '../utils/colors.js'
import { AVAILABLE_LOCALES, type WizardConfig } from './types.js'
import { getTemplatesDir } from './generators/templates-dir.js'

/**
 * Box drawing characters for tree visualization
 */
const BOX = {
  vertical: '\u2502',      // |
  horizontal: '\u2500',    // -
  corner: '\u2514',        // L
  tee: '\u251C',           // |-
  topLeft: '\u250C',       // top-left corner
  topRight: '\u2510',      // top-right corner
  bottomLeft: '\u2514',    // bottom-left corner
  bottomRight: '\u2518',   // bottom-right corner
} as const

export interface PreviewEntry {
  category: string
  /** A file, or a folder with the number of files in it */
  path: string
  files: number
  bytes: number
}

export interface Preview {
  entries: PreviewEntry[]
  totalFiles: number
  totalBytes: number
}

const LOCALE_CODES = Object.keys(AVAILABLE_LOCALES)
const KEPT_EMPTY_FILE = '.' + 'gitkeep'

/**
 * Whether the project of `config` has the file at `relative` (a path inside the project template). The wizard copies
 * the whole template and then takes out what the answers leave out: the languages that are not supported, and the
 * pages and posts entities and the blocks when the content answers do not choose them.
 */
function isGenerated(relative: string, config: WizardConfig, template: string): boolean {
  const parts = relative.split('/')
  if (['package.json', '.npmignore', 'README.md'].includes(relative)) return false
  if (template === 'starter') {
    const { pages, blog } = config.contentFeatures
    if (parts[0] === 'entities' && parts[1] === 'pages' && !pages) return false
    if (parts[0] === 'entities' && parts[1] === 'posts' && !blog) return false
    if (parts[0] === 'blocks' && parts[1] !== KEPT_EMPTY_FILE && !pages && !blog) return false
  }
  const locale = (name: string) => name.replace(/\.json$/, '')
  if (parts[0] === 'messages' && parts.length > 1 && LOCALE_CODES.includes(locale(parts[1]))) {
    return config.supportedLocales.includes(locale(parts[1]))
  }
  if (parts[0] === 'entities' && parts[2] === 'messages' && parts[3] && LOCALE_CODES.includes(locale(parts[3]))) {
    return config.supportedLocales.includes(locale(parts[3]))
  }
  return true
}

function walk(root: string, directory = ''): Array<{ relative: string; bytes: number }> {
  const found: Array<{ relative: string; bytes: number }> = []
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const relative = directory ? `${directory}/${entry.name}` : entry.name
    if (entry.isDirectory()) found.push(...walk(root, relative))
    else found.push({ relative, bytes: statSync(join(root, relative)).size })
  }
  return found
}

/** The template's files that the project of `config` has, as paths inside the project; null when the templates are not installed yet. */
export function generatedFiles(config: WizardConfig, template = 'starter', templatesDir?: string): Array<{ relative: string; bytes: number }> | null {
  let root: string
  try {
    root = join(templatesDir ?? getTemplatesDir(), 'projects', template)
  } catch {
    return null
  }
  if (!existsSync(root)) return null
  return walk(root).filter(({ relative }) => isGenerated(relative, config, template))
}

/** What the project will hold, by folder: the files of `generatedFiles`. Null when the templates are not installed yet. */
export function getPreview(config: WizardConfig, template = 'starter', templatesDir?: string): Preview | null {
  const files = generatedFiles(config, template, templatesDir)
  if (!files) return null

  const entries = new Map<string, PreviewEntry>()
  for (const { relative, bytes } of files) {
    const parts = relative.split('/')
    // a folder per entity, block and language; the files of config, styles and migrations one by one; a folder for the rest
    const shown = parts.length === 1 ? parts[0]
      : ['entities', 'blocks', 'messages'].includes(parts[0]) && parts.length > 2 ? `${parts[0]}/${parts[1]}/`
      : ['config', 'styles', 'migrations'].includes(parts[0]) ? relative
      : `${parts[0]}/`
    const category = ['config', 'entities', 'blocks', 'messages', 'styles', 'tests', 'migrations'].includes(parts[0]) ? parts[0] : 'other'
    const entry = entries.get(shown) ?? { category, path: shown, files: 0, bytes: 0 }
    entry.files++
    entry.bytes += bytes
    entries.set(shown, entry)
  }
  const list = [...entries.values()]
  return { entries: list, totalFiles: files.length, totalBytes: files.reduce((n, file) => n + file.bytes, 0) }
}

const CATEGORY_LABELS: Record<string, string> = {
  config: 'Configuration',
  entities: 'Entities',
  blocks: 'Blocks',
  messages: 'Messages (i18n)',
  migrations: 'Migrations',
  styles: 'Styles',
  tests: 'Tests',
  other: 'Other',
}

const CATEGORY_ICONS: Record<string, string> = {
  config: '*',
  entities: '@',
  blocks: '#',
  messages: '%',
  migrations: '~',
  styles: '&',
  tests: '!',
  other: '+',
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * Display what the project will hold: the files of the template that the answers leave in, by folder, with the
 * number of files and their size. Before the templates are installed there is nothing to read, and it says so.
 */
export function showConfigPreview(config: WizardConfig, template = 'starter'): void {
  const preview = getPreview(config, template)

  console.log('')
  console.log(chalk.cyan.bold('  Project Preview'))
  console.log(chalk.gray('  ' + '='.repeat(50)))
  console.log('')

  if (!preview) {
    console.log(chalk.gray('  The files of the project are listed once the templates are installed.'))
    console.log('')
  } else {
    console.log(chalk.white.bold(`  ${BOX.topLeft}${'─'.repeat(48)}${BOX.topRight}`))
    for (const category of Object.keys(CATEGORY_LABELS)) {
      const entries = preview.entries.filter((entry) => entry.category === category)
      if (entries.length === 0) continue
      const files = entries.reduce((n, entry) => n + entry.files, 0)

      console.log(chalk.white.bold(`  ${BOX.vertical}  `) + chalk.yellow(`[${CATEGORY_ICONS[category]}] ${CATEGORY_LABELS[category]}`) + chalk.gray(` (${plural(files, 'file')})`))
      entries.forEach((entry, index) => {
        const prefix = index === entries.length - 1 ? BOX.corner : BOX.tee
        const count = entry.path.endsWith('/') ? chalk.gray(` (${plural(entry.files, 'file')})`) : ''
        console.log(chalk.white.bold(`  ${BOX.vertical}  `) + chalk.gray(`    ${prefix}${BOX.horizontal} `) + chalk.white(entry.path) + count)
      })
      console.log(chalk.white.bold(`  ${BOX.vertical}`))
    }
    console.log(chalk.white.bold(`  ${BOX.bottomLeft}${'─'.repeat(48)}${BOX.bottomRight}`))
    console.log('')

    console.log(chalk.cyan.bold('  Summary'))
    console.log(chalk.gray('  ' + '-'.repeat(30)))
    console.log('')
    console.log(chalk.white(`    Total files:      `) + chalk.green.bold(preview.totalFiles.toString()))
    console.log(chalk.white(`    Size:             `) + chalk.green.bold(`${Math.round(preview.totalBytes / 1024)} KB`))
    console.log('')
  }

  // Locale information
  console.log(chalk.gray('    Locales configured:'))
  for (const locale of config.supportedLocales) {
    const isDefault = locale === config.defaultLocale
    const suffix = isDefault ? chalk.cyan(' (default)') : ''
    console.log(chalk.gray(`      - `) + chalk.white(locale) + suffix)
  }

  console.log('')
}
