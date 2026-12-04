import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { updateReadme } from '../src/wizard/generators/config-generator.js'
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

test('a README that is already there only has its title replaced', async () => {
  await inProject(async (root) => {
    await writeFile(join(root, 'README.md'), '# Starter Theme\n\nMy notes\n')
    await updateReadme(config)
    assert.equal(await readFile(join(root, 'README.md'), 'utf8'), '# Mi Tienda\n\nMy notes\n')
  })
})
