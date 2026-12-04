/**
 * Tests for the declarative team-role model at the build layer.
 *
 * Model: `teams.roles` (app.config) is the AUTHORITATIVE, declarative set of NON-OWNER
 * roles. When present it REPLACES the defaults; when absent the set is base roles +
 * theme custom roles (permissions.config). 'owner' is ALWAYS force-included.
 *
 * Covers the real production code paths:
 *  - computeTeamRoleConfig() : the pure build-time role-set computation
 *  - parseTeamRolesFromAppConfig() : the app.config.ts teams.roles parser
 *  - generatePermissionsRegistry() : asserts the EMITTED literals
 *
 * Run: node --test packages/core/scripts/build/registry/__tests__/team-roles.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { computeTeamRoleConfig, generatePermissionsRegistry } from '../generators/permissions-registry.mjs'
import { parseTeamRolesFromAppConfig } from '../discovery/permissions.mjs'
import { silenceConsoleOutput } from './quiet-console.mjs'

silenceConsoleOutput()

// ---------------------------------------------------------------------------
// computeTeamRoleConfig — the pure build-time computation
// ---------------------------------------------------------------------------

test('no config → default = base non-owner roles + owner (no regression)', () => {
  const r = computeTeamRoleConfig({})
  assert.deepEqual(r.availableRoles, ['owner', 'admin', 'member', 'viewer'])
  assert.equal(r.defaultTeamRole, 'member')
  assert.equal(r.customRolesCount, 0)
  assert.deepEqual(r.coreTeamRoles, ['owner'])
  assert.equal(r.hierarchy.owner, 100)
})

test('no teamRoles override → base + permissions.config custom roles (default theme shape)', () => {
  const r = computeTeamRoleConfig({
    rolesConfig: { additionalRoles: ['editor'], hierarchy: { editor: 40 } },
  })
  assert.deepEqual(r.availableRoles, ['owner', 'admin', 'member', 'viewer', 'editor'])
  assert.equal(r.hierarchy.editor, 40)
  assert.equal(r.customRolesCount, 1)
  assert.equal(r.defaultTeamRole, 'member')
})

test('teamRoles REPLACES the whole set (owner forced, everything else dropped)', () => {
  const r = computeTeamRoleConfig({
    rolesConfig: { additionalRoles: ['editor'] }, // defined but NOT selected → excluded
    teamRolesConfig: { teamRoles: ['test1', 'test2'] },
  })
  assert.deepEqual(r.availableRoles, ['owner', 'test1', 'test2'])
  assert.equal(r.availableRoles.includes('admin'), false)
  assert.equal(r.availableRoles.includes('member'), false)
  assert.equal(r.availableRoles.includes('viewer'), false)
  assert.equal(r.availableRoles.includes('editor'), false)
  // default falls back to first non-owner since 'member' is not in the set
  assert.equal(r.defaultTeamRole, 'test1')
})

test("'owner' is ALWAYS present and force-deduped", () => {
  assert.deepEqual(computeTeamRoleConfig({ teamRolesConfig: { teamRoles: ['admin'] } }).availableRoles, ['owner', 'admin'])
  assert.deepEqual(computeTeamRoleConfig({ teamRolesConfig: { teamRoles: ['owner', 'admin'] } }).availableRoles, ['owner', 'admin'])
})

test('empty teamRoles → owner-only team', () => {
  const r = computeTeamRoleConfig({ teamRolesConfig: { teamRoles: [] } })
  assert.deepEqual(r.availableRoles, ['owner'])
  assert.equal(r.defaultTeamRole, 'owner')
})

test('selected custom role keeps its permissions.config metadata', () => {
  const r = computeTeamRoleConfig({
    rolesConfig: { additionalRoles: ['editor'], hierarchy: { editor: 40 }, displayNames: { editor: 'common.teamRoles.editor' } },
    teamRolesConfig: { teamRoles: ['admin', 'editor'] },
  })
  assert.deepEqual(r.availableRoles, ['owner', 'admin', 'editor'])
  assert.equal(r.hierarchy.editor, 40)
  assert.equal(r.displayNames.editor, 'common.teamRoles.editor')
})

test('Campus-style: select admin + teacher + coach (drop member/viewer)', () => {
  const r = computeTeamRoleConfig({
    rolesConfig: { additionalRoles: ['teacher', 'coach'], hierarchy: { teacher: 30, coach: 20 } },
    teamRolesConfig: { teamRoles: ['admin', 'teacher', 'coach'], defaultTeamRole: 'coach' },
  })
  assert.deepEqual(r.availableRoles, ['owner', 'admin', 'teacher', 'coach'])
  assert.equal(r.defaultTeamRole, 'coach')
  assert.equal(r.hierarchy.teacher, 30)
})

test('explicit defaultTeamRole outside the set falls back to a valid role', () => {
  const r = computeTeamRoleConfig({ teamRolesConfig: { teamRoles: ['admin', 'lead'], defaultTeamRole: 'ghost' } })
  assert.equal(r.availableRoles.includes('ghost'), false)
  assert.ok(r.availableRoles.includes(r.defaultTeamRole))
})

test('non-owner hierarchy is capped below 100; owner pinned at 100', () => {
  const r = computeTeamRoleConfig({
    rolesConfig: { additionalRoles: ['big'], hierarchy: { big: 250 } },
    teamRolesConfig: { teamRoles: ['big'] },
  })
  assert.equal(r.hierarchy.big, 99)
  assert.equal(r.hierarchy.owner, 100)
})

// ---------------------------------------------------------------------------
// parseTeamRolesFromAppConfig — the app.config.ts parser
// ---------------------------------------------------------------------------

test('teams.roles array form → authoritative teamRoles set', () => {
  const parsed = parseTeamRolesFromAppConfig(`teams: { mode: 'multi-tenant', roles: ['admin', 'editor'] }`)
  assert.deepEqual(parsed, { teamRoles: ['admin', 'editor'] })
})

test('teams.roles array form strips owner (always forced by the generator)', () => {
  const parsed = parseTeamRolesFromAppConfig(`teams: { roles: ['owner', 'admin'] }`)
  assert.deepEqual(parsed, { teamRoles: ['admin'] })
})

test('teams.roles array form + sibling defaultTeamRole (Campus shape, options nested)', () => {
  const content = `
  teams: {
    mode: 'multi-tenant' as const,
    options: {
      maxMembersPerTeam: 100000,
      allowLeaveTeam: false,
      allowCreateTeams: false,
    },
    roles: ['admin', 'teacher', 'coach', 'student'],
    defaultTeamRole: 'student',
  },`
  const parsed = parseTeamRolesFromAppConfig(content)
  assert.deepEqual(parsed.teamRoles, ['admin', 'teacher', 'coach', 'student'])
  assert.equal(parsed.defaultTeamRole, 'student')
})

test('teams without a roles key → null (generator uses the default set)', () => {
  const content = `
  teams: {
    mode: 'multi-tenant' as const,
    options: { maxMembersPerTeam: 50 },
  },`
  assert.equal(parseTeamRolesFromAppConfig(content), null)
})

test('a teams.availableTeamRoles sibling (not teams.roles) does NOT match (case-sensitive)', () => {
  const content = `
  teams: {
    mode: 'multi-tenant',
    availableTeamRoles: ['owner', 'admin', 'teacher'],
  },`
  assert.equal(parseTeamRolesFromAppConfig(content), null)
})

test('teams.roles object form parses the set + defaultTeamRole', () => {
  const content = `
  teams: {
    mode: 'multi-tenant',
    roles: {
      availableTeamRoles: ['admin', 'editor'],
      defaultTeamRole: 'editor',
    },
  },`
  const parsed = parseTeamRolesFromAppConfig(content)
  assert.deepEqual(parsed.teamRoles, ['admin', 'editor'])
  assert.equal(parsed.defaultTeamRole, 'editor')
})

// ---------------------------------------------------------------------------
// generatePermissionsRegistry — assert the EMITTED literals (the real output)
// ---------------------------------------------------------------------------

const readRoles = (out) => JSON.parse(out.match(/export const AVAILABLE_ROLES: readonly string\[\] = (\[[^\]]*\])/)[1])

test('generated registry: teamRoles REPLACES the set', async () => {
  const out = await generatePermissionsRegistry(
    { themeName: 'test', importPath: 'x', entities: {}, teams: [], features: [],
      roles: { additionalRoles: ['editor'] }, teamRoles: { teamRoles: ['test1', 'test2'] } },
    [], { outputDir: '/tmp/nextspark-test', isNpmMode: false },
  )
  assert.deepEqual(readRoles(out), ['owner', 'test1', 'test2'])
  assert.match(out, /export const DEFAULT_TEAM_ROLE: string = "test1"/)
})

test('generated registry: no teamRoles → base + custom (no regression)', async () => {
  const out = await generatePermissionsRegistry(
    { themeName: 'test', importPath: 'x', entities: {}, teams: [], features: [],
      roles: { additionalRoles: ['editor'] }, teamRoles: null },
    [], { outputDir: '/tmp/nextspark-test', isNpmMode: false },
  )
  assert.deepEqual(readRoles(out), ['owner', 'admin', 'member', 'viewer', 'editor'])
  assert.match(out, /export const DEFAULT_TEAM_ROLE: string = "member"/)
})

// owner receives every declared permission, including one declared with roles: [] (#380)
test('generated registry: a permission declared with roles: [] is in no role set but owner has it', async () => {
  const ts = (await import('typescript')).default
  const actions = [{ action: 'seal', label: 'Seal posts', roles: [] }, { action: 'edit', label: 'Edit posts', roles: ['admin'] }]
  const out = await generatePermissionsRegistry(
    { themeName: 'test', importPath: 'overrides-config', teams: [], features: [], roles: null, teamRoles: null, entities: { posts: actions } },
    [{ name: 'posts', displayName: 'Posts' }], { outputDir: '/tmp/nextspark-test', isNpmMode: false },
  )
  // Run the emitted module itself, with its two imports stubbed
  const js = ts.transpileModule(out, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const fakeRequire = (id) => (id.includes('overrides-config')
    ? { PERMISSIONS_CONFIG_OVERRIDES: { entities: { posts: actions } } }
    : { CORE_PERMISSIONS_CONFIG: { systemPermissions: [], roleDefaults: {}, uiSections: [] } })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', js)(fakeRequire, mod, mod.exports)
  const reg = mod.exports
  assert.ok(reg.ALL_PERMISSIONS_SET.has('posts.seal'))
  assert.equal(reg.PERMISSIONS_BY_ROLE.owner.has('posts.seal'), true)
  for (const role of ['admin', 'member', 'viewer']) assert.equal(reg.PERMISSIONS_BY_ROLE[role].has('posts.seal'), false)
  assert.equal(reg.PERMISSIONS_BY_ROLE.admin.has('posts.edit'), true)
})

// The entity permissions are derived from the config object the module already imports, not written out a second time
test('generated registry: entity permissions come from the imported config, with the default texts, and are not inlined', async () => {
  const ts = (await import('typescript')).default
  const entities = {
    tasks: [{ action: 'create', roles: ['owner', 'admin', 'member'] }, { action: 'delete', roles: ['owner'], dangerous: true }],
    'ai-history': [{ action: 'list', label: 'See the AI log', description: 'Own text', roles: ['owner', 'admin', 'member', 'viewer'] }, { action: 'seal' }],
    campaign_members: [{ action: 'create', roles: ['owner', 'member'] }, { action: 'list', roles: ['owner', 'member'] }],
  }
  const out = await generatePermissionsRegistry(
    { themeName: 'test', importPath: 'overrides-config', teams: [], features: [], roles: null, teamRoles: null, entities },
    [{ name: 'tasks', displayName: 'Tasks' }, { name: 'ai-history' }, { name: 'campaign_members', displayName: 'Campaign Members' }], { outputDir: '/tmp/nextspark-test', isNpmMode: false },
  )
  assert.doesNotMatch(out, /Can create tasks|See the AI log/, 'no entity text is written into the module')
  const js = ts.transpileModule(out, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const fakeRequire = (id) => (id.includes('overrides-config')
    ? { PERMISSIONS_CONFIG_OVERRIDES: { entities } }
    : { CORE_PERMISSIONS_CONFIG: { systemPermissions: [], roleDefaults: {}, uiSections: [] } })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', js)(fakeRequire, mod, mod.exports)
  const byId = Object.fromEntries(mod.exports.ALL_RESOLVED_PERMISSIONS.map((p) => [p.id, p]))
  assert.deepEqual(byId['tasks.create'], { id: 'tasks.create', label: 'Create Tasks', description: 'Can create tasks', category: 'Tasks', roles: ['owner', 'admin', 'member'], dangerous: false, source: 'theme', disabled: false })
  assert.equal(byId['tasks.delete'].dangerous, true)
  assert.deepEqual([byId['ai-history.list'].label, byId['ai-history.list'].description, byId['ai-history.list'].category], ['See the AI log', 'Own text', 'Ai-history'])
  assert.deepEqual(byId['ai-history.seal'].roles, ['owner', 'admin'])
  assert.equal(mod.exports.PERMISSIONS_BY_ROLE.member.has('tasks.create'), true)
  assert.equal(mod.exports.PERMISSIONS_BY_ROLE.member.has('tasks.delete'), false)
  // an underscore slug resolves like any other (the prepare test of contracts.test.mjs only sees the generated source)
  for (const id of ['campaign_members.create', 'campaign_members.list']) assert.equal(mod.exports.PERMISSIONS_BY_ROLE.member.has(id), true, id)
})
