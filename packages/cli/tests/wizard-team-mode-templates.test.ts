/**
 * #710: the team mode answer reaches config/app.config.ts of every template. The wizard replaced only `multi-tenant`,
 * so the blog (single-user) and crm (single-tenant) templates kept their own mode whatever was answered.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildConfig } from '../src/wizard/defaults.js'
import { updateAppConfig } from '../src/wizard/generators/theme-renamer.js'
import { TEAM_MODES } from '../src/wizard/defaults.js'

const PROJECTS = path.resolve(import.meta.dirname, '../../core/templates/projects')
const info = { projectName: 'a', projectSlug: 'a', projectDescription: 'a' }

for (const template of ['starter', 'blog', 'crm', 'productivity']) {
  for (const teamMode of TEAM_MODES) {
    test(`${template} with ${teamMode}: teams.mode is ${teamMode}`, async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-team-mode-'))
      const previous = process.cwd()
      try {
        fs.mkdirSync(path.join(root, 'config'))
        fs.copyFileSync(path.join(PROJECTS, template, 'config/app.config.ts'), path.join(root, 'config/app.config.ts'))
        process.chdir(root)
        await updateAppConfig(buildConfig(info, { teamMode }))
        const written = fs.readFileSync(path.join(root, 'config/app.config.ts'), 'utf8')
        const modes = [...written.matchAll(/\n\s*mode:\s*'(multi-tenant|single-tenant|single-user)' as const/g)].map(m => m[1])
        assert.deepEqual(modes, [teamMode])
      } finally {
        process.chdir(previous)
        fs.rmSync(root, { recursive: true, force: true })
      }
    })
  }
}
