import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { projectReadme, updateReadme } from '../src/wizard/generators/config-generator.js'
import type { WizardConfig } from '../src/wizard/types.js'
import { silenceConsoleOutput } from './quiet-console.js'

silenceConsoleOutput()

const config = { projectName: 'Mi Tienda', projectSlug: 'mi-tienda', projectDescription: 'An online shop' } as WizardConfig

async function inProject(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'nextspark-wizard-readme-'))
  const previousCwd = process.cwd()
  try {
    process.chdir(root)
    await run(root)
  } finally {
    process.chdir(previousCwd)
    await rm(root, { recursive: true, force: true })
  }
}

// #649: the template's README is not copied, so a new project had none
test('a new project gets a README with its name, how to run it, its environment and where to start', async () => {
  await inProject(async (root) => {
    await updateReadme(config)
    const readme = await readFile(join(root, 'README.md'), 'utf8')
    assert.match(readme, /^# Mi Tienda\n\nAn online shop\n/)
    for (const command of ['pnpm db:migrate', 'pnpm db:seed', 'pnpm dev', 'pnpm build']) assert.ok(readme.includes(command), command)
    assert.match(readme, /## Environment/)
    assert.match(readme, /DATABASE_URL/)
    assert.match(readme, /## Where to start/)
    assert.doesNotMatch(readme, /\bnpm (install|run)/)
  })
})

test('the README says the port pnpm dev uses and what to set together to change it', () => {
  const readme = projectReadme(config, tmpdir())
  assert.match(readme, /pnpm dev .*http:\/\/localhost:3000/)
  for (const name of ['`PORT`', '`NEXT_PUBLIC_APP_URL`', '`BETTER_AUTH_URL`']) assert.ok(readme.includes(name), name)
})

test('a README that is already there only has its title replaced', async () => {
  await inProject(async (root) => {
    await writeFile(join(root, 'README.md'), '# Starter Theme\n\nMy notes\n')
    await updateReadme(config)
    assert.equal(await readFile(join(root, 'README.md'), 'utf8'), '# Mi Tienda\n\nMy notes\n')
  })
})

// #658: the README only names the folders the project has
const TEMPLATES = join(fileURLToPath(import.meta.url), '../../../core/templates/projects')
const whereToStart = (readme: string) => readme.split('## Where to start')[1] ?? ''

test('every folder the README names exists in the project of each template', () => {
  for (const template of ['starter', 'blog', 'crm', 'productivity']) {
    const root = join(TEMPLATES, template)
    const folders = [...whereToStart(projectReadme(config, root)).matchAll(/`([\w.-]+\/)`/g)].map(match => match[1])
    assert.ok(folders.includes('entities/') && folders.includes('messages/'), template)
    for (const folder of folders) assert.ok(existsSync(join(root, folder)), `${template} has no ${folder}`)
  }
})

test('blocks/ and docs/ are named only when the project has them', async () => {
  await inProject(async (root) => {
    const without = whereToStart(projectReadme(config, root))
    assert.doesNotMatch(without, /blocks\/|docs\//)
    await mkdir(join(root, 'blocks'))
    await mkdir(join(root, 'docs'))
    const withBoth = whereToStart(projectReadme(config, root))
    assert.match(withBoth, /`blocks\/`/)
    assert.match(withBoth, /`docs\/`/)
  })
})
