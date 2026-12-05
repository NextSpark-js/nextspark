import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { updateDashboardUIConfig } from '../src/wizard/generators/config-generator.js'
import { silenceConsoleOutput } from './quiet-console.js'

silenceConsoleOutput()

const TEMPLATES = path.resolve(import.meta.dirname, '../../core/templates/projects')
const ALL_ON = { search: true, notifications: true, themeToggle: true, support: true, quickCreate: true, superadminAccess: true, devtoolsAccess: true, sidebarCollapsed: false }

/** The wizard writes the answers into the `config/dashboard.config.ts` of each template, and core reads `topbar.superadminAccess` (#676). */
for (const template of ['starter', 'blog', 'crm', 'productivity']) {
  test(`the wizard's "superadmin access" answer lands on the key core reads in the ${template} template (#676)`, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-dashboard-config-'))
    fs.mkdirSync(path.join(root, 'config'))
    const file = path.join(root, 'config', 'dashboard.config.ts')
    fs.copyFileSync(path.join(TEMPLATES, template, 'config', 'dashboard.config.ts'), file)
    const previous = process.cwd()
    process.chdir(root)
    try {
      await updateDashboardUIConfig({ dashboard: { ...ALL_ON, superadminAccess: false } } as never)
      const config = fs.readFileSync(file, 'utf8')
      assert.match(config, /superadminAccess:\s*{\s*enabled:\s*false/)
      assert.doesNotMatch(config, /\badminAccess\b/)
      assert.match(config, /devtoolsAccess:\s*{\s*enabled:\s*true/, 'the other answers are untouched')
    } finally {
      process.chdir(previous)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
}
