/**
 * The skills NextSpark ships to AI agents name only what exists: imports and their names, commands, scripts, docs and the files
 * of a new project. And `skills sync` makes the copies of a project match them without touching the project's own skills.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { listSkills, outdatedSkills, skillsProjectRoot, syncSkills, SKILL_TARGETS } from '../src/utils/agent-skills.js'
import { checkAgentSkills } from '../src/doctor/checks/agent-skills.js'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const SOURCE = join(REPO, 'packages/cli/agent-skills')
const read = (path: string) => readFileSync(join(REPO, path), 'utf8')
const skills = readdirSync(SOURCE).sort().map((name) => ({ name, text: readFileSync(join(SOURCE, name, 'SKILL.md'), 'utf8') }))
const AGENTS_GENERATOR = read('packages/cli/src/wizard/generators/ai-onboarding.ts')

/** Every problem of every skill at once, as `skill: problem`. */
function problems(find: (text: string) => string[]): string[] {
  return skills.flatMap(({ name, text }) => [...new Set(find(text))].map((problem) => `${name}: ${problem}`))
}

test('the set is the curated one and AGENTS.md names every skill', () => {
  assert.ok(skills.length >= 10 && skills.length <= 12, `${skills.length} skills`)
  for (const { name } of skills) assert.ok(AGENTS_GENERATOR.includes(name.replace(/^nextspark(?=-)/, '')), `${name} is in the AGENTS.md of a new project`)
})

test('every skill has the standard frontmatter, marked as ours, and stays short', () => {
  for (const { name, text } of skills) {
    const frontmatter = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1]
    assert.ok(frontmatter, `${name} has frontmatter`)
    assert.deepEqual([...frontmatter.matchAll(/^([\w-]+):/gm)].map((match) => match[1]).sort(), ['description', 'license', 'metadata', 'name'], name)
    assert.match(frontmatter, new RegExp(`^name: ${name}$`, 'm'))
    assert.match(frontmatter, /^ {2}source: "@nextsparkjs\/cli"$/m, name)
    assert.ok(text.split('\n').length <= 260, `${name} has ${text.split('\n').length} lines`)
  }
  for (const { name, description } of listSkills()) {
    assert.ok(description.length > 40 && description.length <= 1024, `${name}: ${description.length} characters of description`)
    assert.match(description, /Use (?:it |this |this skill )?when/i, name)
  }
})

/** The source file behind a subpath of a package's `exports`. */
function sourceOf(specifier: string): string | null {
  const [, name, subpath] = specifier.match(/^@nextsparkjs\/([\w-]+)(\/.*)?$/) ?? []
  const folder = join(REPO, 'packages', name)
  const exported = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).exports as Record<string, string | Record<string, string>>
  const key = `.${subpath ?? ''}`
  const pattern = Object.keys(exported)
    .filter((entry) => entry.includes('*') && key.startsWith(entry.split('*')[0]) && key.endsWith(entry.split('*')[1]))
    .sort((a, b) => b.length - a.length)[0]
  const entry = exported[key] ?? (pattern && exported[pattern])
  if (!entry) return null
  const target = typeof entry === 'string' ? entry : entry.import ?? entry.default
  const star = pattern && !exported[key] ? key.slice(pattern.split('*')[0].length, key.length - pattern.split('*')[1].length) : ''
  const file = target.replace('*', star).replace(/^\.\/dist\//, './src/').replace(/\.js$/, '')
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx', '.d.ts'].map((end) => join(folder, file + end)).find((path) => existsSync(path) && ts.sys.fileExists(path)) ?? null
}

test('every import from a NextSpark package resolves, and exports the names the skill uses', () => {
  const imports = skills.flatMap(({ name, text }) =>
    [...text.matchAll(/import\s+(?:type\s+)?(?:[\w$]+\s*,?\s*)?(?:\{([^}]*)\}\s*)?from\s+['"](@nextsparkjs\/[^'"]+)['"]/g)].map((match) => ({
      name, specifier: match[2], names: (match[1] ?? '').split(',').map((part) => part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]).filter(Boolean),
    })))
  const files = new Map(imports.filter(({ specifier }) => !specifier.startsWith('@nextsparkjs/registries')).map(({ specifier }) => [specifier, sourceOf(specifier)]))
  const missing = [...files].filter(([, file]) => !file).map(([specifier]) => specifier)
  assert.deepEqual(missing, [], 'subpaths no package exports')

  const program = ts.createProgram([...files.values()] as string[], {
    allowJs: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { '@nextsparkjs/core/*': [join(REPO, 'packages/core/src/*')] },
  })
  const checker = program.getTypeChecker()
  const wrong = imports.flatMap(({ name, specifier, names }) => {
    const file = files.get(specifier)
    const symbol = file && checker.getSymbolAtLocation(program.getSourceFile(file)!)
    if (!symbol) return []
    const exported = new Set(checker.getExportsOfModule(symbol).map((entry) => entry.name))
    return names.filter((wanted) => !exported.has(wanted)).map((wanted) => `${name}: ${wanted} is not exported by ${specifier}`)
  })
  assert.deepEqual(wrong, [])
})

test('every nextspark command and pnpm script exists', () => {
  const commands = new Set([...read('packages/cli/src/cli.ts').matchAll(/\.command\('([\w:-]+)/g)].map((match) => match[1]))
  const scripts = new Set([...read('packages/cli/src/wizard/generators/index.ts').matchAll(/^\s+(?:'([\w:-]+)'|(\w+)): ['"`]/gm)].map((match) => match[1] ?? match[2]))
  // pnpm's own commands, and the binaries a project has
  const pnpm = new Set(['add', 'remove', 'install', 'exec', 'dlx', 'nextspark', 'tsc', 'jest', 'cypress', 'next', 'why', 'update', 'approve-builds'])
  // only code: a sentence may hold "nextspark" and a word after it
  const code = (text: string) => [...text.matchAll(/```[\s\S]*?```|`[^`\n]+`/g)].map((match) => match[0]).join('\n')
  assert.deepEqual(problems((text) => [
    ...[...code(text).matchAll(/(?:^|[\s`])(?:pnpm (?:exec )?)?nextspark ([a-z][\w:-]*)/g)].map((match) => match[1]).filter((name) => !commands.has(name)).map((name) => `nextspark ${name}`),
    ...[...code(text).matchAll(/(?:^|[\s`])pnpm (?:run )?([a-z][\w:-]*)/g)].map((match) => match[1]).filter((name) => !scripts.has(name) && !pnpm.has(name)).map((name) => `pnpm ${name}`),
  ]), [])
})

test('every link to the docs has its file', () => {
  assert.deepEqual(problems((text) => [...text.matchAll(/github(?:usercontent)?\.com\/NextSpark-js\/nextspark\/(?:blob\/)?main\/([^)\s#`]+)/g)]
    .map((match) => match[1]).filter((path) => !existsSync(join(REPO, path)))), [])
  assert.deepEqual(problems((text) => [...text.matchAll(/https?:\/\/github\.com\/(?!NextSpark-js\/nextspark\/blob\/main\/)\S+/g)].map((match) => match[0])), [])
})

test('every file of a project a skill names is in the starter, unless the skill creates it', () => {
  const roots = ['packages/core/templates/projects/starter', 'packages/core/templates']
  const folders = 'entities|config|messages|blocks|templates|routes|migrations|emails|lib|components|styles|tests|public'
  assert.deepEqual(problems((text) => {
    // a code block names the file it creates in its first line
    const created = new Set([...text.matchAll(/```\w*\n(?:\/\/|--|#|\/\*|\{\/\*)\s*([\w./()[\]-]+)/g)].map((match) => match[1]))
    return text.split('\n').filter((line) => !/\b(?:create|add|new|write|your own|for example|optional)\b/i.test(line)).flatMap((line) =>
      [...line.matchAll(new RegExp(`\`((?:${folders})/[\\w./()-]+\\.\\w+)\``, 'g'))].map((match) => match[1]))
      .filter((path) => !created.has(path) && !roots.some((root) => existsSync(join(REPO, root, path))))
  }), [])
})

function project(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'nextspark-skills-'))
  try { run(root) } finally { rmSync(root, { recursive: true, force: true }) }
}

test('sync writes both copies, equal to the source, and a second run changes nothing', () => project((root) => {
  assert.equal(outdatedSkills(root), null, 'a project without the skills is not outdated')
  assert.equal(checkAgentSkills(root).status, 'pass')
  assert.equal(syncSkills(root).added.length, skills.length * 2)
  for (const target of SKILL_TARGETS) for (const { name, text } of skills) assert.equal(readFileSync(join(root, target, name, 'SKILL.md'), 'utf8'), text)
  assert.deepEqual(syncSkills(root), { added: [], updated: [], removed: [], kept: [] })
  assert.equal(checkAgentSkills(root).status, 'pass')
}))

test('sync updates an edited copy, removes a retired skill of ours, and leaves the skills of the project', () => project((root) => {
  syncSkills(root)
  const claude = join(root, '.claude/skills')
  const own = '---\nname: nextspark-mine\ndescription: Mine\n---\n'
  const retired = '---\nname: nextspark-retired\nmetadata:\n  source: "@nextsparkjs/cli"\n---\n'
  for (const [name, text] of [['nextspark-mine', own], ['house-rules', own], ['nextspark-retired', retired]]) {
    mkdirSync(join(claude, name))
    writeFileSync(join(claude, name, 'SKILL.md'), text)
  }
  writeFileSync(join(claude, 'nextspark-auth/SKILL.md'), `${readFileSync(join(claude, 'nextspark-auth/SKILL.md'), 'utf8')}\nedited\n`)
  rmSync(join(claude, 'nextspark-cli'), { recursive: true })
  writeFileSync(join(root, '.agents/skills/nextspark-api/SKILL.md'), own) // the project's, under a name of ours

  const warning = checkAgentSkills(root)
  assert.equal(warning.status, 'warn')
  assert.equal(warning.code, 'NS_AGENT_SKILLS_OUTDATED')
  assert.deepEqual(syncSkills(root), {
    added: ['.claude/skills/nextspark-cli'], updated: ['.claude/skills/nextspark-auth'], removed: ['.claude/skills/nextspark-retired'], kept: ['.agents/skills/nextspark-api'],
  })
  assert.equal(readFileSync(join(claude, 'nextspark-mine/SKILL.md'), 'utf8'), own)
  assert.equal(readFileSync(join(claude, 'house-rules/SKILL.md'), 'utf8'), own)
  assert.equal(readFileSync(join(root, '.agents/skills/nextspark-api/SKILL.md'), 'utf8'), own)
  assert.equal(checkAgentSkills(root).status, 'pass')
}))

test('sync does not touch a copy of a skill of ours under another name, nor what else is at one of our names', () => project((root) => {
  syncSkills(root)
  const claude = join(root, '.claude/skills')
  const copied = `${readFileSync(join(claude, 'nextspark-api/SKILL.md'), 'utf8')}\nHouse rule\n`
  mkdirSync(join(claude, 'my-api'))
  writeFileSync(join(claude, 'my-api/SKILL.md'), copied)
  rmSync(join(claude, 'nextspark-design/SKILL.md'))
  writeFileSync(join(claude, 'nextspark-design/notes.md'), 'notes')
  rmSync(join(claude, 'nextspark-i18n'), { recursive: true })
  writeFileSync(join(claude, 'nextspark-i18n'), 'a file')
  rmSync(join(claude, 'nextspark-cli/SKILL.md')) // an empty folder is free

  assert.deepEqual(syncSkills(root), { added: ['.claude/skills/nextspark-cli'], updated: [], removed: [], kept: ['.claude/skills/nextspark-design', '.claude/skills/nextspark-i18n'] })
  assert.equal(readFileSync(join(claude, 'my-api/SKILL.md'), 'utf8'), copied)
  assert.equal(readFileSync(join(claude, 'nextspark-design/notes.md'), 'utf8'), 'notes')
  assert.equal(readFileSync(join(claude, 'nextspark-i18n'), 'utf8'), 'a file')
}))

test('a folder that cannot be written keeps the skill it had', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => project((root) => {
  syncSkills(root)
  const base = join(root, '.agents/skills')
  const file = join(base, 'nextspark-api/SKILL.md')
  const edited = `${readFileSync(file, 'utf8')}\nedited\n`
  writeFileSync(file, edited)
  chmodSync(base, 0o555)
  try {
    assert.throws(() => syncSkills(root), /EACCES/)
    assert.equal(readFileSync(file, 'utf8'), edited)
  } finally {
    chmodSync(base, 0o755)
  }
}))

test('copies checked out with CRLF are the same skills', () => project((root) => {
  syncSkills(root)
  const file = join(root, '.claude/skills/nextspark-auth/SKILL.md')
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'))
  assert.deepEqual(outdatedSkills(root), [])
}))

test('sync finds the web project of a web + mobile one, and nothing outside a project', () => project((root) => {
  assert.equal(skillsProjectRoot(root), null)
  mkdirSync(join(root, 'web'))
  writeFileSync(join(root, 'web/nextspark.config.ts'), '')
  assert.equal(skillsProjectRoot(root), join(root, 'web'))
  assert.equal(skillsProjectRoot(join(root, 'web')), join(root, 'web'))
}))
