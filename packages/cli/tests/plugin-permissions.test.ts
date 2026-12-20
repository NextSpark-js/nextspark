import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { addPluginEntityPermissions, pluginEntities } from '../src/utils/plugin-permissions.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const PLUGINS = path.join(ROOT, 'plugins')
const STARTER = path.join(ROOT, 'packages/core/templates/projects/starter/config')

/** A project with the starter's permissions config (and the given roles), returned with the file's text after `run`. */
function inProject(roles: string[], run: (project: string) => void): string {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-plugin-permissions-'))
  try {
    fs.mkdirSync(path.join(project, 'config'))
    fs.copyFileSync(path.join(STARTER, 'permissions.config.ts'), path.join(project, 'config/permissions.config.ts'))
    fs.writeFileSync(path.join(project, 'config/app.config.ts'), `export const X = { teams: { availableTeamRoles: [${roles.map(r => `'${r}'`).join(', ')}] } }\n`)
    run(project)
    return fs.readFileSync(path.join(project, 'config/permissions.config.ts'), 'utf8')
  } finally {
    fs.rmSync(project, { recursive: true, force: true })
  }
}

const rolesOf = (config: string, slug: string, action: string) =>
  config
    .match(new RegExp(`'${slug}': \\[([\\s\\S]*?)^\\s*\\],`, 'm'))?.[1]
    .match(new RegExp(`action: '${action}', roles: \\[([^\\]]*)\\]`))?.[1]
    .split(',')
    .map(role => role.trim().replace(/'/g, ''))

test('the AI plugin entity gets permissions its menu entry can be listed with by every role (#645)', () => {
  const added: string[] = []
  const config = inProject(['owner', 'admin', 'member', 'viewer'], project => {
    added.push(...addPluginEntityPermissions(project, path.join(PLUGINS, 'ai'), 'ai'))
  })
  assert.deepEqual(added, ['ai-history'])
  assert.deepEqual(rolesOf(config, 'ai-history', 'list'), ['owner', 'admin', 'member', 'viewer'])
  assert.deepEqual(rolesOf(config, 'ai-history', 'read'), ['owner', 'admin', 'member', 'viewer'])
  assert.deepEqual(rolesOf(config, 'ai-history', 'delete'), ['owner', 'admin'])
  // the plugin writes the rows: nobody creates or edits a record of the AI history by hand
  assert.equal(rolesOf(config, 'ai-history', 'create'), undefined)
  assert.equal(rolesOf(config, 'ai-history', 'update'), undefined)
})

test('a plugin entity keeps the entry the project has, and installing twice adds it once', () => {
  const config = inProject(['owner', 'admin', 'member', 'viewer'], project => {
    const file = path.join(project, 'config/permissions.config.ts')
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('entities: {', "entities: {\n    'ai-history': [{ action: 'list', roles: ['owner'] }],"))
    assert.deepEqual(addPluginEntityPermissions(project, path.join(PLUGINS, 'ai'), 'ai'), [])
  })
  assert.deepEqual(rolesOf(config, 'ai-history', 'list'), ['owner'])
  const twice = inProject(['owner', 'admin', 'member', 'viewer'], project => {
    addPluginEntityPermissions(project, path.join(PLUGINS, 'ai'), 'ai')
    assert.deepEqual(addPluginEntityPermissions(project, path.join(PLUGINS, 'ai'), 'ai'), [])
  })
  assert.equal((twice.match(/'ai-history': \[/g) ?? []).length, 1)
})

test('the roles of the project limit the roles of the entry', () => {
  const config = inProject(['owner', 'admin'], project => {
    addPluginEntityPermissions(project, path.join(PLUGINS, 'ai'), 'ai')
  })
  assert.deepEqual(rolesOf(config, 'ai-history', 'list'), ['owner', 'admin'])
  assert.deepEqual(rolesOf(config, 'ai-history', 'read'), ['owner', 'admin'])
})

test('a read-only entity that is not in the menu is listed to owner and admin only', () => {
  const entities = pluginEntities(path.join(PLUGINS, 'social-media-publisher'))
  const logs = entities.find(entity => entity.slug === 'audit-logs')
  assert.ok(logs, 'the social media plugin ships the audit-logs entity')
  assert.deepEqual(logs.entries.map(entry => entry.action), ['read', 'list'])
  assert.ok(logs.entries.every(entry => entry.roles.join() === 'owner,admin'))
})

test('a project without a permissions config, or a plugin without entities, is left alone', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-plugin-permissions-'))
  try {
    assert.deepEqual(addPluginEntityPermissions(project, path.join(PLUGINS, 'ai'), 'ai'), [])
    assert.deepEqual(pluginEntities(path.join(PLUGINS, 'langchain')), [])
  } finally {
    fs.rmSync(project, { recursive: true, force: true })
  }
})
