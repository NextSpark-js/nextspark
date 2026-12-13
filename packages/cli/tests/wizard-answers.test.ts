/**
 * #710: the wizard asks three questions (languages, team mode, billing). These tests map answers and flags to the
 * generated configuration, and check that a question with a flag, or any question with --yes, is never asked: a
 * prompt that opened here would wait for a terminal, so a test that reaches one hangs (the interactive flow itself is run by hand, see the report).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildConfig, defaultTeamModeFor, parseLocales, rolesFor } from '../src/wizard/defaults.js'
import { collectAnswers } from '../src/wizard/prompts/index.js'

const info = { projectName: 'my-app', projectSlug: 'my-app', projectDescription: 'd' }

test('no answers: multi-tenant, free, English, web, and the fixed values of the starter', () => {
  const config = buildConfig(info)
  assert.equal(config.teamMode, 'multi-tenant')
  assert.deepEqual(config.teamRoles, ['owner', 'admin', 'member', 'viewer'])
  assert.equal(config.billingModel, 'free')
  assert.equal(config.features.billing, false)
  assert.equal(config.currency, 'usd')
  assert.deepEqual(config.supportedLocales, ['en'])
  assert.equal(config.defaultLocale, 'en')
  assert.equal(config.projectType, 'web')
  assert.deepEqual(config.contentFeatures, { pages: true, blog: true })
  assert.deepEqual(config.auth, { registrationMode: 'open', emailOtp: true, emailPassword: false, googleOAuth: true, emailVerification: true })
  assert.deepEqual(config.dashboard, { search: true, notifications: true, themeToggle: true, support: true, quickCreate: true, superadminAccess: true, devtoolsAccess: true, sidebarCollapsed: false })
  assert.deepEqual(config.dev, { devKeyring: true })
})

test('the roles follow the team mode; the billing feature follows the billing model', () => {
  assert.deepEqual(rolesFor('single-user'), ['owner'])
  assert.deepEqual(rolesFor('single-tenant'), ['owner', 'admin', 'member', 'viewer'])
  for (const [teamMode, billingModel, billing] of [['single-user', 'free', false], ['single-tenant', 'freemium', true], ['multi-tenant', 'paid', true]] as const) {
    const config = buildConfig(info, { teamMode, billingModel })
    assert.deepEqual(config.teamRoles, rolesFor(teamMode))
    assert.equal(config.features.billing, billing)
  }
})

test('every answer reaches its field', () => {
  const config = buildConfig(info, { teamMode: 'single-tenant', billingModel: 'paid', locales: parseLocales('es,fr', 'fr'), projectType: 'web-mobile' })
  assert.equal(config.teamMode, 'single-tenant')
  assert.equal(config.billingModel, 'paid')
  assert.deepEqual(config.supportedLocales, ['es', 'fr'])
  assert.equal(config.defaultLocale, 'fr')
  assert.equal(config.projectType, 'web-mobile')
})

test('with a flag for each question nothing is asked', async () => {
  const answers = await collectAnswers({ teams: 'single-user', billing: 'free', locales: parseLocales('en,es') })
  assert.deepEqual(answers, { teamMode: 'single-user', billingModel: 'free', locales: { supportedLocales: ['en', 'es'], defaultLocale: 'en' } })
})

test('--yes answers what has no flag with the defaults, and asks nothing', async () => {
  assert.deepEqual(await collectAnswers({ yes: true }), { teamMode: 'multi-tenant', billingModel: 'free', locales: { supportedLocales: ['en'], defaultLocale: 'en' } })
  assert.equal((await collectAnswers({ yes: true, billing: 'paid' })).billingModel, 'paid')
})

test('the default team mode follows the template, and an answer wins', async () => {
  assert.equal(defaultTeamModeFor('blog'), 'single-user')
  assert.equal(defaultTeamModeFor('crm'), 'single-tenant')
  for (const theme of ['starter', 'productivity', null, undefined]) assert.equal(defaultTeamModeFor(theme), 'multi-tenant')
  assert.equal((await collectAnswers({ yes: true, theme: 'blog' })).teamMode, 'single-user')
  assert.equal((await collectAnswers({ yes: true, theme: 'crm', teams: 'single-user' })).teamMode, 'single-user')
})
