import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { updatePermissionsConfig, updateEntityPermissions } from '../src/wizard/generators/config-generator.js'
import type { WizardConfig } from '../src/wizard/types.js'

const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../core/templates/projects')

/** The permissions config the wizard leaves in a project of `template`, for a wizard run with the given roles and features. */
async function generate(template: string, teamRoles: string[], contentFeatures: { pages: boolean; blog: boolean }): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-content-permissions-'))
  const previous = process.cwd()
  try {
    fs.mkdirSync(path.join(dir, 'config'))
    fs.copyFileSync(path.join(TEMPLATES, template, 'config/permissions.config.ts'), path.join(dir, 'config/permissions.config.ts'))
    process.chdir(dir)
    const config = { teamRoles, contentFeatures } as WizardConfig
    await updatePermissionsConfig(config)
    await updateEntityPermissions(config)
    return fs.readFileSync(path.join(dir, 'config/permissions.config.ts'), 'utf8')
  } finally {
    process.chdir(previous)
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const rolesOf = (config: string, entity: string, action: string) => {
  const entry = config.match(new RegExp(`^\\s*${entity}: \\[([\\s\\S]*?)^\\s*\\],`, 'm'))?.[1] ?? ''
  const roles = entry.match(new RegExp(`action: '${action}', roles: \\[([^\\]]*)\\]`))?.[1]
  return roles?.split(',').map(role => role.trim().replace(/'/g, ''))
}

test('a project of a template without the entity gets the permissions of the pages and posts features', async () => {
  for (const template of ['blog', 'productivity', 'crm']) {
    const config = await generate(template, ['owner', 'admin', 'member', 'viewer'], { pages: true, blog: true })
    assert.deepEqual(rolesOf(config, 'pages', 'update'), ['owner', 'admin'], `${template} pages update`)
    assert.deepEqual(rolesOf(config, 'pages', 'list'), ['owner', 'admin', 'member', 'viewer'], `${template} pages list`)
    // the blog template ships its own posts entry (single user: owner only), which is kept
    if (template === 'blog') continue
    assert.deepEqual(rolesOf(config, 'posts', 'create'), ['owner', 'admin', 'member'], `${template} posts create`)
    assert.deepEqual(rolesOf(config, 'posts', 'publish'), ['owner', 'admin'], `${template} posts publish`)
  }
})

test('the added permissions use the roles of the project', async () => {
  const config = await generate('crm', ['owner', 'admin', 'member'], { pages: true, blog: false })
  assert.deepEqual(rolesOf(config, 'pages', 'list'), ['owner', 'admin', 'member'])
  const single = await generate('blog', ['owner'], { pages: true, blog: false })
  assert.deepEqual(rolesOf(single, 'pages', 'update'), ['owner'])
  assert.deepEqual(rolesOf(single, 'pages', 'read'), ['owner'])
})

test('a feature that was not chosen adds nothing, and an entry the template has is kept', async () => {
  const none = await generate('blog', ['owner'], { pages: false, blog: false })
  assert.equal(rolesOf(none, 'pages', 'list'), undefined)
  const crm = await generate('crm', ['owner', 'admin', 'member', 'viewer'], { pages: true, blog: false })
  assert.equal((crm.match(/^\s*pages: \[/gm) ?? []).length, 1, 'the crm template already has pages')
  const starter = await generate('starter', ['owner', 'admin', 'member', 'viewer'], { pages: true, blog: true })
  assert.equal((starter.match(/^\s*pages: \[/gm) ?? []).length, 1)
  assert.equal((starter.match(/^\s*posts: \[/gm) ?? []).length, 1)
})
