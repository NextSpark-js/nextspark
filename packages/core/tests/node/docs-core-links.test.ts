/**
 * Core's own docs (packages/core/docs) are kept as internal monorepo
 * reference and never published, and a plugin's own docs/ is never scanned
 * into the docs registry either - so any claim elsewhere in the docs that
 * /docs/core/, /docs/theme/ or /docs/plugins/ is a real route (as a link, in
 * prose, or in a URL-structure code block) points nowhere real. Likewise,
 * there is a single `pnpm build:registries` command that rebuilds every
 * registry together - a namespaced `registry:build:<type>` script does not
 * exist.
 *
 * The additional tests keep registry-source, import-path, generator, and
 * command references accurate throughout the core documentation.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHeadingSlugger, slugifyHeading } from '../../src/lib/docs/heading-ids'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const ROOT_PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
const ROOT_SCRIPTS: Record<string, string> = ROOT_PACKAGE_JSON.scripts

const CORE_DOCS_DIR = 'packages/core/docs'
// Override this for a historical docs tree without changing the checkout. The
// override points directly at packages/core/docs; production tests use this
// repository's docs directory.
const CORE_DOCS_ROOT = process.env.CORE_DOCS_ROOT
  ? path.resolve(process.env.CORE_DOCS_ROOT)
  : path.join(REPO_ROOT, CORE_DOCS_DIR)
const DOCUMENTATION_SYSTEM_DIR = '15-documentation-system'
const AI_PLUGIN_INSTALL_DOC = 'plugins/ai/docs/01-getting-started/02-installation.md'

function docFiles(relDir: string): string[] {
  return fs.readdirSync(path.join(CORE_DOCS_ROOT, relDir))
    .filter(name => name.endsWith('.md'))
    .map(name => path.join(relDir, name))
}

function coreDocFiles(relDir = ''): string[] {
  return fs.readdirSync(path.join(CORE_DOCS_ROOT, relDir), { withFileTypes: true })
    .flatMap(entry => {
      const entryPath = path.join(relDir, entry.name)
      if (entry.isDirectory()) return coreDocFiles(entryPath)
      return entry.isFile() && entry.name.endsWith('.md') ? [entryPath] : []
    })
}

test('the documentation-system docs do not claim /docs/core/, /docs/theme/ or /docs/plugins/ is a real route', () => {
  for (const file of docFiles(DOCUMENTATION_SYSTEM_DIR)) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    for (const unpublishedPath of ['/docs/core/', '/docs/theme/', '/docs/plugins/']) {
      assert.doesNotMatch(content, new RegExp(unpublishedPath.replace(/\//g, '\\/')), `${file} still claims ${unpublishedPath} is a route`)
    }
  }
})

test('core docs do not use the removed core docs registry import path', () => {
  for (const file of coreDocFiles()) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    assert.doesNotMatch(
      content,
      /(?:@\/)?core\/lib\/registries\/docs-registry/,
      `${file} still names the removed core docs registry path`
    )
  }
})

test('core docs do not describe core or plugin documentation as registry sources', () => {
  for (const file of coreDocFiles()) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    assert.doesNotMatch(
      content,
      /(?:scans?|scanning|indexes?)\s+(?:all\s+)?(?:markdown\s+files\s+in\s+)?`?(?:packages\/)?core\/docs(?:\/\*\*\/\*\.md)?/i,
      `${file} still describes core documentation as a docs registry source`
    )
    assert.doesNotMatch(
      content,
      /(?:scans?|scanning|indexes?)\s+(?:all\s+)?(?:`?(?:contents\/)?plugins\/[^\s`]+\/docs|plugin\s+docs)/i,
      `${file} still describes plugin documentation as a docs registry source`
    )
  }
})

test('core documentation does not recommend removed registry build commands', () => {
  for (const file of coreDocFiles()) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    assert.doesNotMatch(
      content,
      /pnpm\s+registry:build(?:-watch)?\b/,
      `${file} recommends a nonexistent pnpm registry command`
    )
    assert.doesNotMatch(
      content,
      /node\s+packages\/core\/scripts\/build\/registry\.mjs\b/,
      `${file} invokes the monorepo registry script without cd apps/dev and ../../`
    )
  }
})

test('core docs do not recommend the uninvoked standalone docs generator', () => {
  for (const file of coreDocFiles()) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    assert.doesNotMatch(
      content,
      /(?:core\/)?scripts\/build\/docs-registry\.mjs/,
      `${file} still presents the standalone docs registry script as a generator`
    )
  }
})

test('the AI plugin install doc does not recommend a registry:build:<type> script', () => {
  const content = fs.readFileSync(path.join(REPO_ROOT, AI_PLUGIN_INSTALL_DOC), 'utf8')
  assert.doesNotMatch(content, /registry:build:\w/, `${AI_PLUGIN_INSTALL_DOC} still recommends a namespaced registry:build script`)
})

test('registry build and watch commands name a runnable context', () => {
  const monorepoCommand = 'cd apps/dev && node ../../packages/cli/dist/cli.js prepare'
  const generatedBuild = 'pnpm build:registries'
  const generatedWatch = 'pnpm exec nextspark prepare --watch'
  const monorepoContext = '> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.'
  const generatedProjectContext = '> **Registry commands in this guide** run in a generated project, from its root. In the NextSpark monorepo, run `cd apps/dev && node ../../packages/cli/dist/cli.js prepare` (add `--watch` to watch).'

  for (const file of coreDocFiles()) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    const lines = content.split(/\r?\n/)
    // Context is visible to readers and appears near the title, not later
    // where it cannot establish the execution context of a command.
    const hasMonorepoDeclaration = lines.slice(0, 20).includes(monorepoContext)
    const hasGeneratedProjectDeclaration = lines.slice(0, 20).includes(generatedProjectContext)

    assert.doesNotMatch(content, /(?<!pnpm exec )(?<!npx )nextspark\s+registry[:\s](?:build|watch)\b/, `${file} invokes nextspark without pnpm exec or npx`)
    assert.doesNotMatch(content, /node\s+(?:core|packages\/core|scripts|node_modules)\/scripts\/build\/registry\.mjs\b/, `${file} invokes the registry script from a nonexistent path`)
    assert.doesNotMatch(content, /build-registry\.mjs\b/, `${file} names the removed build-registry script`)
    assert.doesNotMatch(content, /pnpm\s+registry:watch\b/, `${file} invokes a nonexistent pnpm registry watcher`)
    assert.doesNotMatch(content, /(?:npm run|pnpm)\s+build:registry\b/, `${file} invokes a nonexistent registry build script`)

    for (const [lineIndex, line] of lines.entries()) {
      const nearbyContext = lines.slice(Math.max(0, lineIndex - 12), lineIndex + 1).join('\n')
      if (line.includes(monorepoCommand)) {
        assert.ok(
          hasMonorepoDeclaration || /monorepo/i.test(nearbyContext),
          `${file}:${lineIndex + 1} documents a monorepo command without monorepo context`
        )
      }
      if (line.includes(generatedBuild) || line.includes(generatedWatch)) {
        assert.ok(
          hasGeneratedProjectDeclaration || /generated project/i.test(nearbyContext),
          `${file}:${lineIndex + 1} documents a generated-project command without generated-project context`
        )
      }
    }
  }
})

test('every #anchor of a link in the core docs names a heading of the page it points to', () => {
  const stripFences = (text: string) => text.replace(/```[\s\S]*?```/g, match => match.replace(/[^\n]/g, ''))
  // The slug the docs pages give their headings (one algorithm); the heading text is first reduced to what it renders as
  const slug = (heading: string) => slugifyHeading(heading.trim()
    .replace(/`[^`]*`|<[^>]+>/g, match => (match[0] === '`' ? match : ''))
    .replace(/[`*~]/g, ''))
  const cache = new Map<string, Set<string>>()
  const anchorsOf = (file: string) => {
    if (!cache.has(file)) {
      const next = createHeadingSlugger()
      const set = new Set<string>()
      const text = fs.readFileSync(file, 'utf8')
      // a frontmatter title is the page's own <h1>, which takes its slug before any heading of the body (a page without one takes its first `#` heading, counted below)
      const title = text.match(/^---\r?\n[\s\S]*?^title:\s*(.+?)\s*$[\s\S]*?^---/m)?.[1]
      if (title) next(slug(title.replace(/^["']|["']$/g, '')))
      for (const match of stripFences(text).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) set.add(next(slug(match[1])))
      cache.set(file, set)
    }
    return cache.get(file)!
  }
  const broken: string[] = []
  for (const rel of coreDocFiles()) {
    const file = path.join(CORE_DOCS_ROOT, rel)
    for (const match of stripFences(fs.readFileSync(file, 'utf8')).matchAll(/\]\(([^)\s]*?)#([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(match[1])) continue
      const target = match[1] ? path.resolve(path.dirname(file), match[1]) : file
      if (!target.endsWith('.md') || !fs.existsSync(target)) continue
      if (!anchorsOf(target).has(decodeURIComponent(match[2]).toLowerCase())) broken.push(`${rel} -> ${match[1]}#${match[2]}`)
    }
  }
  assert.deepEqual(broken, [], `links whose #anchor is not a heading:\n${broken.join('\n')}`)
})

test('no link in the core docs is an absolute path of the site, which these files are not served from', () => {
  const stripFences = (text: string) => text.replace(/```[\s\S]*?```/g, match => match.replace(/[^\n]/g, ''))
  const absolute: string[] = []
  for (const rel of coreDocFiles()) {
    const text = stripFences(fs.readFileSync(path.join(CORE_DOCS_ROOT, rel), 'utf8'))
    for (const match of text.matchAll(/(?<!!)\[[^\]]*\]\((\/[^)\s]*)\)/g)) absolute.push(`${rel} -> ${match[1]}`)
  }
  assert.deepEqual(absolute, [], `links to an absolute path:\n${absolute.join('\n')}`)
})

test('the documentation-system docs do not teach removed selector fallbacks or inert settings', () => {
  for (const file of docFiles(DOCUMENTATION_SYSTEM_DIR)) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    assert.doesNotMatch(
      content,
      /ACTIVE_(?:THEME|PROJECT)\s*\|\|\s*['"]default['"]/,
      `${file} shows a default theme the registry build does not fall back to`
    )
  }

  const extending = fs.readFileSync(path.join(CORE_DOCS_ROOT, DOCUMENTATION_SYSTEM_DIR, '07-extending-overriding.md'), 'utf8')
  assert.doesNotMatch(extending, /expanded by default/i, '07-extending-overriding.md says `open` expands a category, and nothing reads it')
  assert.doesNotMatch(extending, /\|\s*`enabled`\s*\|\s*boolean\s*\|\s*Show\/hide this category/i, '07-extending-overriding.md says `enabled` hides any category, and only the public sidebar reads it')
})

test('installation.md builds Core and the CLI before invoking prepare', () => {
  const file = '02-getting-started/01-installation.md'
  const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
  const stepFive = content.slice(content.indexOf('### Step 5: Build Registries'))
  const prerequisiteIndex = stepFive.indexOf('pnpm build:core && pnpm build:cli')
  const registryCallIndex = stepFive.indexOf('node ../../packages/cli/dist/cli.js prepare')
  assert.ok(prerequisiteIndex >= 0, `${file} Step 5 does not mention building Core and the CLI first`)
  assert.ok(
    prerequisiteIndex < registryCallIndex,
    `${file} Step 5 invokes prepare before telling the reader to build Core and the CLI, which prepare runs from packages/*/dist`
  )
})

test("quick-start.md names only scripts a generated project has", () => {
  const file = '02-getting-started/00-quick-start.md'
  const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
  // the scripts create-nextspark-app writes into a project's package.json
  const generator = fs.readFileSync(path.join(REPO_ROOT, 'packages/cli/src/wizard/generators/index.ts'), 'utf8')
  const block = generator.match(/const scriptsToAdd[^{]*\{([\s\S]*?)\n  \}/)
  assert.ok(block, 'the generator no longer has a scriptsToAdd block: update this test')
  const projectScripts = new Set([...block![1].matchAll(/^\s*'([\w:-]+)':/gm)].map(match => match[1]))
  assert.ok(projectScripts.has('db:migrate') && projectScripts.has('dev'), 'the scripts of a generated project were not read')
  const pnpmCommands = new Set(['-v', 'view', 'exec', 'dlx', 'install', 'add', 'create'])

  const commands = [...content.matchAll(/`?pnpm\s+(?:dlx\s+)?([\w:-]+)/g)].map(match => match[1])
  assert.ok(commands.includes('db:migrate') && commands.includes('dev'), `${file} no longer names the commands this test reads`)
  for (const script of commands.filter(word => !/^\d/.test(word))) {
    assert.ok(projectScripts.has(script) || pnpmCommands.has(script) || script.startsWith('create-nextspark-app'), `${file} names \`pnpm ${script}\`, which a generated project does not have`)
  }
  assert.doesNotMatch(content, /apps\/dev|packages\/cli\/dist|3010|\.env\.local/, `${file} is for a generated project, not the monorepo`)
})

test("troubleshooting-and-debugging.md's --trace-warnings command runs from apps/dev", () => {
  const file = '03-registry-system/13-troubleshooting-and-debugging.md'
  const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
  assert.match(
    content,
    /cd apps\/dev && node --trace-warnings \.\.\/\.\.\/packages\/core\/scripts\/build\/registry\.mjs/,
    `${file} runs --trace-warnings without cd apps/dev, so it cannot discover the project root`
  )
})

test('every core docs section directory has a unique numeric prefix', () => {
  const sections = fs.readdirSync(CORE_DOCS_ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^\d+-/.test(entry.name))
    .map(entry => entry.name)
  const byNumber = new Map<string, string[]>()
  for (const name of sections) {
    const prefix = name.match(/^(\d+)-/)![1]
    byNumber.set(prefix, [...(byNumber.get(prefix) ?? []), name])
  }
  const duplicated = [...byNumber.values()].filter(names => names.length > 1)
  assert.deepEqual(duplicated, [], `section numbers used by more than one directory: ${JSON.stringify(duplicated)}`)
})

test('core docs do not describe a 0.2.0 release or keep internal validation logs', () => {
  const files = coreDocFiles()
  assert.ok(!files.some(f => f.endsWith('12-validation-results.md')), 'the internal validation log is still shipped')
  assert.ok(!files.some(f => f.endsWith('08-migration-guide.md') && f.includes('20-npm-distribution')), 'the 0.2.0 migration guide is still shipped')
  for (const file of files) {
    const content = fs.readFileSync(path.join(CORE_DOCS_ROOT, file), 'utf8')
    assert.doesNotMatch(content, /(?:version|release|v)\s*0\.2\.0|\|\s*0\.2\.0\s*\|/i, `${file} describes a 0.2.0 release`)
  }
})
