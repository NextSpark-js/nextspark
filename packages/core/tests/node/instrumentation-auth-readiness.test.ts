/**
 * The startup auth readiness check in core's register() (src/instrumentation/index.ts),
 * which apps/dev/src/instrumentation.ts and the generated project's
 * packages/core/templates/instrumentation.ts re-export, and in the host upgrade
 * snippet in the passwordless docs: when loading core's runtime-readiness
 * fails, register() still resolves, logs only fixed text, never what the
 * failure carried, and still starts scheduled actions. Each is run with Node's
 * type stripping against a stand-in core whose runtime-readiness module throws
 * a sentinel; the stand-in's instrumentation entry is core's src/instrumentation.ts
 * compiled the way the build ships it (relative imports with their file names).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const SENTINEL = 're_SENTINELdoNotLeak0123456789'

/** The `ts` fence under "Startup re-validation", wrapped in a register() like a host's. */
function documentedSnippet(): string {
  const doc = fs.readFileSync(path.join(REPO_ROOT, 'packages/core/docs/06-authentication/12-passwordless-preset.md'), 'utf8')
  const section = doc.slice(doc.indexOf('### Startup re-validation'))
  const snippet = /```ts\n([\s\S]*?)```/.exec(section)?.[1]
  assert.ok(snippet, 'the startup section has a ts snippet')
  return `export async function register() {\n  if (process.env.NEXT_RUNTIME === 'nodejs') {\n${snippet}  }\n}\n`
}

const SOURCES: [string, () => string][] = [
  ['apps/dev/src/instrumentation.ts', () => fs.readFileSync(path.join(REPO_ROOT, 'apps/dev/src/instrumentation.ts'), 'utf8')],
  ['packages/core/templates/instrumentation.ts', () => fs.readFileSync(path.join(REPO_ROOT, 'packages/core/templates/instrumentation.ts'), 'utf8')],
  ['docs startup snippet', documentedSnippet],
]

function standInProject(source: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-instrumentation-'))
  const core = path.join(root, 'node_modules/@nextsparkjs/core')
  fs.mkdirSync(core, { recursive: true })
  fs.writeFileSync(path.join(core, 'package.json'), JSON.stringify({
    name: '@nextsparkjs/core',
    type: 'module',
    exports: {
      './instrumentation': './instrumentation/index.js',
      './lib/auth/runtime-readiness': './lib/auth/runtime-readiness.js',
      './lib/scheduled-actions': './lib/scheduled-actions/index.js',
    },
  }))
  fs.mkdirSync(path.join(core, 'lib/auth'), { recursive: true })
  fs.mkdirSync(path.join(core, 'lib/scheduled-actions'), { recursive: true })
  fs.writeFileSync(path.join(core, 'lib/auth/runtime-readiness.js'), `const error = new Error('${SENTINEL}')
Object.assign(error, { code: '${SENTINEL}' })
throw error
`)
  fs.writeFileSync(path.join(core, 'lib/auth/readiness.js'), 'export function sessionSecretProblem() { return null }\n')
  // The fixed E2E code check (#448), core's real module: pure, nothing to stand in for
  fs.writeFileSync(path.join(core, 'lib/auth/e2e-fixed-otp.js'), ts.transpileModule(fs.readFileSync(path.join(REPO_ROOT, 'packages/core/src/lib/auth/e2e-fixed-otp.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText)
  fs.writeFileSync(path.join(core, 'lib/scheduled-actions/index.js'), "export function initializeScheduledActions() { console.log('SCHEDULED_ACTIONS_INITIALIZED') }\nexport async function initializeRecurringActions() {}\n")
  // register() awaits PluginService.initializeAll() (#743), and a structural failure of it rejects register() on
  // purpose; the stand-in core has no plugin registry, so the service is stubbed: this test is about the readiness import
  fs.mkdirSync(path.join(core, 'lib/services'), { recursive: true })
  fs.writeFileSync(path.join(core, 'lib/services/plugin.service.js'), 'export const PluginService = { async initializeAll() {} }\n')
  // register() reads scheduledActions.requireRecurringSeed from the merged config (#435)
  fs.mkdirSync(path.join(core, 'lib/config'), { recursive: true })
  fs.writeFileSync(path.join(core, 'lib/config/config-sync.js'), 'export const APP_CONFIG_MERGED = { scheduledActions: {} }\n')
  const coreInstrumentation = ts.transpileModule(fs.readFileSync(path.join(REPO_ROOT, 'packages/core/src/instrumentation/index.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
    .replace("'../lib/auth/runtime-readiness'", "'../lib/auth/runtime-readiness.js'")
    .replace("'../lib/auth/readiness'", "'../lib/auth/readiness.js'")
    .replace("'../lib/auth/e2e-fixed-otp'", "'../lib/auth/e2e-fixed-otp.js'")
    .replace("'../lib/scheduled-actions'", "'../lib/scheduled-actions/index.js'")
    .replaceAll("'../lib/config/config-sync'", "'../lib/config/config-sync.js'")
    .replace("'../lib/services/plugin.service'", "'../lib/services/plugin.service.js'")
  fs.mkdirSync(path.join(core, 'instrumentation'), { recursive: true })
  fs.writeFileSync(path.join(core, 'instrumentation/index.js'), coreInstrumentation)
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }))
  fs.writeFileSync(path.join(root, 'instrumentation.ts'), source)
  fs.writeFileSync(path.join(root, 'run.mjs'), `const { register } = await import('./instrumentation.ts')
try {
  await register()
  console.log('REGISTER_RESOLVED')
} catch {
  console.log('REGISTER_REJECTED')
}
`)
  return root
}

for (const [label, read] of SOURCES) {
  test(`${label}: a failing runtime-readiness import neither rejects register() nor logs what it carried`, () => {
    const root = standInProject(read())
    try {
      const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'run.mjs'], {
        cwd: root,
        env: { PATH: process.env.PATH, NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' },
        encoding: 'utf8',
        timeout: 30_000,
      })
      const output = `${result.stdout}\n${result.stderr}`
      assert.match(output, /REGISTER_RESOLVED/, output)
      assert.match(output, /\[auth-readiness\] startup readiness check could not run/, output)
      assert.ok(!output.includes('SENTINEL'), `the sentinel leaked:\n${output}`)
      if (label !== 'docs startup snippet') assert.match(output, /SCHEDULED_ACTIONS_INITIALIZED/, output)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
}

/**
 * "Startup re-validation" carries a second `ts` fence: the full file a host
 * with no instrumentation.ts at all is told to create. It must be the
 * current template verbatim -- core's register(), scheduled-actions initialization included --
 * not a reduced, auth-readiness-only file that would silently drop that
 * initialization for a host that copies it. Checked by equality, not by
 * running it, so the two can never drift apart unnoticed.
 */
test('the doc\'s from-scratch instrumentation.ts content is the current template verbatim, scheduled actions included', () => {
  const doc = fs.readFileSync(path.join(REPO_ROOT, 'packages/core/docs/06-authentication/12-passwordless-preset.md'), 'utf8')
  const section = doc.slice(doc.indexOf('### Startup re-validation'))
  const blocks = [...section.matchAll(/```ts\n([\s\S]*?)```/g)].map(match => match[1])
  assert.equal(
    blocks.length, 2,
    `expected the existing-host snippet and the from-scratch file as two separate ts fences in "Startup re-validation", found ${blocks.length}`
  )

  const template = fs.readFileSync(path.join(REPO_ROOT, 'packages/core/templates/instrumentation.ts'), 'utf8')
  assert.equal(blocks[1], template, "the doc's from-scratch instrumentation.ts must match packages/core/templates/instrumentation.ts exactly")
  assert.match(blocks[1], /export \{ register \} from '@nextsparkjs\/core\/instrumentation'/, "the doc's from-scratch file must be core's register(), which initializes scheduled actions too, not just auth readiness")
})
