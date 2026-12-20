import { test, before, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildCli } from './built-cli.js'
import { updateTsConfig } from '../src/lib/config-updater.js'

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
let CLI_ENTRY = ''
before(() => { CLI_ENTRY = buildCli() })

function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'nextspark-add-plugin-'))
  for (const [file, content] of Object.entries(files)) writeFileSync(join(root, file), content)
  return root
}

function cli(cwd: string, args: string[]) {
  // Port 9 refuses connections: npm pack fails at once, after add:plugin named what it downloads
  const result = spawnSync(process.execPath, [CLI_ENTRY, ...args], { cwd, encoding: 'utf8', timeout: 60_000, env: { ...process.env, FORCE_COLOR: '0', npm_config_registry: 'http://127.0.0.1:9', npm_config_fetch_retries: '0' } })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

// #474: the root program took --version after the subcommand, printed the CLI version and exited 0 without adding anything
test('add:plugin --version <x> asks for that version of the plugin instead of printing the CLI version and exiting 0 (#474)', (t) => {
  const root = project({ 'nextspark.config.ts': 'export default { plugins: [] }\n', 'package.json': '{}\n' })
  t.after(() => rmSync(root, { recursive: true, force: true }))

  for (const flag of ['--version', '-v']) {
    const result = cli(root, ['add:plugin', '@nextsparkjs/plugin-example', flag, '9.9.9', '--force'])
    assert.notEqual(result.status, 0, result.output)
    assert.match(result.output, /Downloading @nextsparkjs\/plugin-example@9\.9\.9/)
    assert.notEqual(result.output.trim(), VERSION)
  }
})

test('a subcommand without a --version option rejects it, and nextspark --version still prints the CLI version (#474)', (t) => {
  const root = project({})
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const rejected = cli(root, ['doctor', '--version'])
  assert.equal(rejected.status, 1, rejected.output)
  assert.match(rejected.output, /unknown option '--version'/)

  for (const flag of ['--version', '-V']) {
    const printed = cli(root, [flag])
    assert.equal(printed.status, 0, printed.output)
    assert.equal(printed.output.trim(), VERSION)
  }
})

/**
 * A plugin tarball (the `package/` folder npm packs) whose postinstall asks for an environment variable and, with
 * `allSteps`, runs the other four steps too: a template, a migration, a required plugin and a script (that leaves `script-ran.txt`).
 */
function pluginTarball(t: TestContext, allSteps = false, templateTo = 'welcome.txt') {
  const dir = mkdtempSync(join(tmpdir(), 'nextspark-plugin-src-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'package'))
  writeFileSync(join(dir, 'package', 'plugin.config.ts'), 'export default {}\n')
  const envVars = [{ key: 'DEMO_PLUGIN_KEY', description: 'Demo key', required: false }]
  if (allSteps) {
    writeFileSync(join(dir, 'package', 'welcome.txt'), 'hello\n')
    writeFileSync(join(dir, 'package', '001_demo.sql'), 'SELECT 1;\n')
    writeFileSync(join(dir, 'package', 'postinstall.js'), "require('fs').writeFileSync('script-ran.txt', 'ran')\n")
  }
  const postinstall = allSteps
    ? { envVars, templates: [{ from: 'welcome.txt', to: templateTo, condition: 'always' }], migrations: ['001_demo.sql'], requiredPlugins: ['@nextsparkjs/plugin-needed'], script: 'postinstall.js' }
    : { envVars }
  writeFileSync(join(dir, 'package', 'package.json'), JSON.stringify({
    name: '@nextsparkjs/plugin-demo', version: '1.0.0',
    nextspark: { type: 'plugin', displayName: 'Demo', description: 'Demo', postinstall },
  }))
  const tgz = join(dir, 'plugin-demo.tgz')
  const packed = spawnSync('tar', ['-czf', tgz, '-C', dir, 'package'], { encoding: 'utf8' })
  assert.equal(packed.status, 0, packed.stderr)
  return tgz
}

// #629: --dry-run ended with "installed successfully" although it writes nothing, and it still ran the postinstall hooks
test('add:plugin --dry-run says what it would do, writes nothing and does not run the postinstall hooks (#629)', (t) => {
  const root = project({ 'nextspark.config.ts': 'export default { plugins: [] }\n', 'package.json': '{}\n' })
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const result = cli(root, ['add:plugin', pluginTarball(t), '--dry-run'])
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /\[Dry Run\] Would perform:/)
  // #632: it says which postinstall steps a real install would run and that they were skipped
  assert.match(result.output, /A real install would also run these postinstall steps, skipped here: environment variables \(DEMO_PLUGIN_KEY\)\./)
  assert.doesNotMatch(cli(root, ['add:plugin', pluginTarball(t), '--dry-run', '--skip-postinstall']).output, /postinstall steps/)
  assert.match(result.output, /Dry run: nothing was written\. Run without --dry-run to install plugin demo\./)
  assert.doesNotMatch(result.output, /installed successfully/)
  assert.equal(existsSync(join(root, 'plugins')), false)
  assert.equal(existsSync(join(root, '.env.example')), false, 'the postinstall hooks wrote the env example')
  assert.equal(readFileSync(join(root, 'nextspark.config.ts'), 'utf8'), 'export default { plugins: [] }\n')
})

// #651: the message names every step a real install would run, and none of them runs under --dry-run
test('add:plugin --dry-run names the five postinstall steps and runs none of them (#651)', (t) => {
  const root = project({ 'nextspark.config.ts': 'export default { plugins: [] }\n', 'package.json': '{}\n' })
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const result = cli(root, ['add:plugin', pluginTarball(t, true), '--dry-run'])
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /skipped here: environment variables \(DEMO_PLUGIN_KEY\); templates \(1\); migrations \(1\); required plugins \(@nextsparkjs\/plugin-needed\); a custom script\./)
  assert.equal(existsSync(join(root, 'script-ran.txt')), false, 'the plugin script ran')
  assert.equal(existsSync(join(root, 'welcome.txt')), false, 'the template was copied')
  assert.equal(existsSync(join(root, 'plugins')), false)
  assert.equal(existsSync(join(root, '.env.example')), false)
})

// #669: a template that leaves the project was refused after the plugin was copied and registered, so the project was left half installed
test('add:plugin refuses a template that leaves the project before it copies or registers anything (#669)', (t) => {
  const config = 'export default { plugins: [] }\n'
  const root = project({ 'nextspark.config.ts': config, 'package.json': '{}\n' })
  t.after(() => rmSync(root, { recursive: true, force: true }))

  for (const args of [[], ['--force']]) {
    const result = cli(root, ['add:plugin', pluginTarball(t, true, '../outside.txt'), ...args])
    assert.equal(result.status, 1, result.output)
    assert.match(result.output, /Refusing template/)
    assert.equal(existsSync(join(root, 'plugins')), false, 'the plugin was copied')
    assert.equal(readFileSync(join(root, 'nextspark.config.ts'), 'utf8'), config, 'the plugin was registered')
    assert.deepEqual(readdirSync(root).sort(), ['nextspark.config.ts', 'package.json'])
  }
})

/** What updateTsConfig prints and leaves in tsconfig.json for a project whose tsconfig.json is `content`. */
async function tsconfigRun(t: TestContext, content: string) {
  const root = project({ 'tsconfig.json': content })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const printed: string[] = []
  t.mock.method(console, 'log', (...args: unknown[]) => { printed.push(args.join(' ')) })
  const previous = process.cwd()
  process.chdir(root)
  try {
    await updateTsConfig('example', 'plugin')
  } finally {
    process.chdir(previous)
  }
  return { printed: printed.join('\n'), after: readFileSync(join(root, 'tsconfig.json'), 'utf8') }
}

test('a tsconfig.json with comments that already maps @/plugins/* is left as it is, without a warning (#474)', async (t) => {
  const content = '{\n  // core ships comments\n  "compilerOptions": { "paths": { "@/plugins/*": ["./plugins/*"] } }\n}\n'
  const { printed, after } = await tsconfigRun(t, content)
  assert.equal(printed, '')
  assert.equal(after, content)
})

test('a tsconfig.json that cannot be read as JSON gets a warning with the cause and the edit to make (#474)', async (t) => {
  const content = '{\n  // a comment\n  "compilerOptions": {}\n}\n'
  const { printed, after } = await tsconfigRun(t, content)
  assert.match(printed, /Could not update tsconfig\.json \(.*JSON.*\)\. For imports from @\/plugins\/ to resolve, add "@\/plugins\/\*": \["\.\/plugins\/\*"\] to compilerOptions\.paths in tsconfig\.json\./)
  assert.equal(after, content)
})
