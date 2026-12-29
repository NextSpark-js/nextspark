import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildCli } from './built-cli.js'
import { writeAiOnboarding } from '../src/wizard/generators/ai-onboarding.js'
import { runWizard } from '../src/wizard/index.js'
import type { WizardConfig } from '../src/wizard/types.js'
import { silenceConsoleOutput } from './quiet-console.js'

silenceConsoleOutput()

const cli = buildCli()
const catalog = readdirSync(new URL('../agent-skills', import.meta.url)).sort()
const packageVersion = JSON.parse(readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'package.json'), 'utf8')).version

function run(args: string[], cwd: string) {
  return execFileSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
}

test('built CLI exposes a deterministic, versioned skills catalog away from the repository', () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-skills-project-'))
  try {
    const first = JSON.parse(run(['skills', 'list', '--json'], project))
    const second = JSON.parse(run(['skills', 'list', '--json'], project))
    assert.deepEqual(first, second)
    assert.equal(first.version, packageVersion)
    assert.deepEqual(first.skills.map((skill: { name: string }) => skill.name), catalog)
    for (const skill of first.skills) {
      assert.equal(typeof skill.description, 'string')
      assert.ok(skill.description.length > 0)
    }

    const guide = run(['skills', 'get', 'nextspark-blocks'], project)
    assert.match(guide, /^# /, 'the body, without the frontmatter')
    const guideJson = JSON.parse(run(['skills', 'get', 'nextspark-blocks', '--json'], project))
    assert.equal(guideJson.version, first.version)
    assert.equal(guideJson.name, 'nextspark-blocks')
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('built CLI writes the skills with `skills sync`, which refuses to run outside a project', () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-skills-sync-'))
  try {
    const outside = spawnSync(process.execPath, [cli, 'skills', 'sync'], { cwd: project, encoding: 'utf8' })
    assert.equal(outside.status, 1)
    assert.match(outside.stderr, /nextspark\.config\.ts/)
    assert.equal(existsSync(join(project, '.agents')), false)

    writeFileSync(join(project, 'nextspark.config.ts'), '')
    assert.match(run(['skills', 'sync'], project), /^Added \.agents\/skills\/nextspark-api$/m)
    for (const target of ['.agents', '.claude']) assert.deepEqual(readdirSync(join(project, target, 'skills')).sort(), catalog)
    assert.match(run(['skills', 'sync'], project), /up to date/)
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('setup:ai and sync:ai are retired: they change nothing and say what replaced them', () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-setup-ai-'))
  try {
    for (const args of [['setup:ai', '--editor', 'claude'], ['sync:ai', '--force'], ['setup:ai']]) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: project, encoding: 'utf8' })
      assert.equal(result.status, 1, args.join(' '))
      assert.match(result.stderr, /is retired/)
      assert.match(result.stderr, /pnpm nextspark skills sync/)
    }
    assert.deepEqual(readdirSync(project), [])
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('built CLI rejects unknown and path-like skill names without reading project files', () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-skills-safe-'))
  try {
    writeFileSync(join(project, 'outside.md'), 'not a guide')
    for (const name of ['missing', '../outside.md', 'nextspark-blocks/../outside.md']) {
      const result = spawnSync(process.execPath, [cli, 'skills', 'get', name], { cwd: project, encoding: 'utf8' })
      assert.notEqual(result.status, 0, name)
      assert.match(`${result.stdout}\n${result.stderr}`, /Unknown NextSpark skill/)
    }
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

async function runSyntheticWizard(
  projectRoot: string,
  projectType: WizardConfig['projectType'],
  generationResult?: {
    proxyFile: {
      fileName: 'proxy.ts' | 'middleware.ts'
      path: string
      written: boolean
      preserved: string[]
    } | null
  },
): Promise<void> {
  const originalCwd = process.cwd()
  mkdirSync(join(projectRoot, 'node_modules', '@nextsparkjs', 'core'), { recursive: true })
  if (projectType === 'web-mobile') {
    mkdirSync(join(projectRoot, 'node_modules', '@nextsparkjs', 'mobile'), { recursive: true })
  }

  process.chdir(projectRoot)
  try {
    await runWizard({
      yes: true,
      name: 'Wizard test',
      slug: 'wizard-test',
      description: 'Synthetic wizard integration test',
      type: projectType,
      plugins: [],
    }, {
      async generateProject(config: WizardConfig) {
        assert.equal(config.projectType, projectType)
        if (config.projectType === 'web-mobile') mkdirSync(join(projectRoot, 'web'), { recursive: true })
        return generationResult
      },
      installProjectDependencies() {},
      buildRegistries() {},
    })
  } finally {
    process.chdir(originalCwd)
  }
}

test('runWizard --yes writes onboarding and the skills to web targets, and preserves both files', async () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-wizard-onboarding-'))
  try {
    const web = join(project, 'web-project')
    mkdirSync(web)
    await runSyntheticWizard(web, 'web')
    for (const file of ['AGENTS.md', 'CLAUDE.md']) assert.ok(existsSync(join(web, file)), file)
    for (const target of ['.agents', '.claude']) assert.deepEqual(readdirSync(join(web, target, 'skills')).sort(), catalog)

    const monorepo = join(project, 'web-mobile-project')
    mkdirSync(join(monorepo, 'web'), { recursive: true })
    const preserved = new Map([
      ['AGENTS.md', 'project-owned agent rules'],
      ['CLAUDE.md', 'project-owned Claude rules'],
    ])
    for (const [file, contents] of preserved) writeFileSync(join(monorepo, 'web', file), contents)

    await runSyntheticWizard(monorepo, 'web-mobile')

    for (const [file, contents] of preserved) {
      assert.equal(readFileSync(join(monorepo, 'web', file), 'utf8'), contents, file)
      assert.equal(existsSync(join(monorepo, file)), false, `root ${file}`)
    }
    for (const target of ['.agents', '.claude']) {
      assert.deepEqual(readdirSync(join(monorepo, 'web', target, 'skills')).sort(), catalog)
      assert.equal(existsSync(join(monorepo, target)), false, `root ${target}`)
    }
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('runWizard reports every preserved proxy file accurately', async () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-wizard-proxy-warning-'))
  const originalLog = console.log
  const logged: string[] = []
  console.log = (...args: unknown[]) => logged.push(args.join(' '))

  try {
    await runSyntheticWizard(project, 'web', {
      proxyFile: {
        fileName: 'proxy.ts',
        path: 'src/proxy.ts',
        written: false,
        preserved: ['proxy.ts', 'middleware.ts', 'src/proxy.ts'],
      },
    })

    for (const file of ['proxy.ts', 'middleware.ts']) {
      assert.ok(logged.some(line => line.includes(
        `${file} was kept, but Next loads src/proxy.ts in this project, so this file will not run; move its logic into config/hooks/proxy.ts or src/proxy.ts`
      )), `missing inactive-proxy warning for ${file}`)
    }
    assert.ok(logged.some(line => line.includes(
      "src/proxy.ts was kept and is the file Next loads in this project; core's proxy was not written or replaced."
    )), 'missing active-proxy warning')
  } finally {
    console.log = originalLog
    rmSync(project, { recursive: true, force: true })
  }
})

test('the generated CLAUDE.md imports AGENTS.md with an @-import, not a markdown link', () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-claude-import-'))
  try {
    writeAiOnboarding(project)
    const claude = readFileSync(join(project, 'CLAUDE.md'), 'utf8')
    assert.ok(claude.split('\n').some((line) => line === '@AGENTS.md'), 'a line that is exactly @AGENTS.md')
    assert.doesNotMatch(claude, /\[AGENTS\.md\]\(/)
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('onboarding remains small and does not overwrite user rules', () => {
  const project = mkdtempSync(join(tmpdir(), 'nextspark-onboarding-'))
  try {
    const first = writeAiOnboarding(project)
    assert.deepEqual(first, { agents: 'created', claude: 'created' })
    const agents = join(project, 'AGENTS.md')
    const claude = join(project, 'CLAUDE.md')
    assert.ok(existsSync(agents))
    assert.ok(existsSync(claude))
    assert.ok(Buffer.byteLength(readFileSync(agents)) + Buffer.byteLength(readFileSync(claude)) <= 4096)
    assert.match(readFileSync(agents, 'utf8'), /\.agents\/skills\/<name>\/SKILL\.md/)
    assert.match(readFileSync(agents, 'utf8'), /generated|Generated/i)
    assert.equal(existsSync(join(project, '.claude')), false)

    // what an agent needs to add an entity and check its work, without guessing
    const text = readFileSync(agents, 'utf8')
    const tutorial = text.match(/https:\/\/raw\.githubusercontent\.com\/NextSpark-js\/nextspark\/main\/(\S+\.md)/)
    assert.ok(tutorial, 'the raw URL of the tutorial, not the github.com page')
    assert.ok(existsSync(join(fileURLToPath(new URL('../../..', import.meta.url)), tutorial[1])), 'the tutorial exists at that path')
    for (const folder of ['entities/', 'config/', 'messages/', 'templates/', 'blocks/', 'plugins/', 'src/app/', '.nextspark/']) assert.ok(text.includes(folder), folder)
    for (const command of ['nextspark doctor', 'pnpm build:registries', 'pnpm test', 'pnpm db:migrate', 'pnpm db:seed']) assert.ok(text.includes(command), command)

    writeFileSync(agents, 'user rules')
    const second = writeAiOnboarding(project)
    assert.equal(second.agents, 'preserved')
    assert.equal(readFileSync(agents, 'utf8'), 'user rules')
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})
