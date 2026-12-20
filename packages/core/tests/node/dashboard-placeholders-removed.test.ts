/**
 * #711: the dashboard no longer ships screens that looked real and were not: the notifications bell (a mock list), the
 * notification preferences page, and the two-factor and login-history blocks of Security settings. This pins that
 * they are gone from core, from every project template and from apps/dev, in the config, the route manifest, the
 * source and the catalogs.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const REPO = path.resolve(CORE, '..', '..')
const read = (file: string) => fs.readFileSync(path.join(CORE, file), 'utf8')
const LOCALES = ['en', 'es', 'fr', 'de', 'it', 'pt']

const CONFIGS = [
  'src/lib/config/dashboard.config.ts',
  'templates/projects/starter/config/dashboard.config.ts',
  'templates/projects/crm/config/dashboard.config.ts',
  'templates/projects/productivity/config/dashboard.config.ts',
  'templates/projects/blog/config/dashboard.config.ts',
  '../../apps/dev/config/dashboard.config.ts',
]

type Config = { topbar?: Record<string, unknown>; settings?: { pages?: Record<string, { features?: Record<string, boolean> }> } }

test('no dashboard config has the notifications bell, the notification preferences page or the fake security features', async () => {
  for (const file of CONFIGS) {
    const mod = await import(pathToFileURL(path.join(CORE, file)).href)
    const config = (mod.DEFAULT_DASHBOARD_CONFIG ?? mod.DASHBOARD_CONFIG) as Config
    assert.ok(config, file)
    assert.equal(config.topbar?.notifications, undefined, `${file}: topbar.notifications`)
    assert.equal(config.settings?.pages?.notifications, undefined, `${file}: settings.pages.notifications`)
    const features = config.settings?.pages?.security?.features ?? {}
    for (const gone of ['twoFactorAuth', 'loginHistory', 'securityQuestions']) assert.equal(gone in features, false, `${file}: security.features.${gone}`)
  }
})

test('the notification preferences page is not a route and the bell, its hook and its skeleton are not in the source', () => {
  const manifest = JSON.parse(read('src/routes/manifest.json')) as Array<{ target: string }>
  assert.deepEqual(manifest.filter(entry => entry.target.includes('settings/notifications')), [])
  for (const file of ['src/routes/dashboard/settings/notifications', 'src/components/dashboard/misc/NotificationsDropdown.tsx', 'src/hooks/useNotifications.ts']) {
    assert.equal(fs.existsSync(path.join(CORE, file)), false, file)
  }
  for (const file of ['src/components/dashboard/layouts/TopNavbar.tsx', 'src/components/dashboard/mobile/MobileTopBar.tsx', 'src/hooks/index.ts', 'src/components/settings/SettingsPageSkeleton.tsx', 'src/hooks/useEntitySearch.ts']) {
    assert.doesNotMatch(read(file), /NotificationsDropdown|useNotifications|NotificationsPageSkeleton|settings\/notifications/, file)
  }
})

test('the security page has no 2FA toggle and no sample login history, and the settings nav lists no notifications page', () => {
  const page = read('src/routes/dashboard/settings/security/page.tsx')
  assert.doesNotMatch(page, /twoFactor|loginHistory|Buenos Aires|192\.168\./)
  assert.doesNotMatch(read('src/routes/dashboard/settings/layout.tsx'), /settings\/notifications/)
  assert.doesNotMatch(read('src/lib/namespace-loader.ts'), /settings\/notifications/)
})

test('the six catalogs hold no text for the removed screens', () => {
  for (const locale of LOCALES) {
    const settings = JSON.parse(read(`src/messages/${locale}/settings.json`))
    assert.equal(settings.notifications, undefined, `${locale}: settings.notifications`)
    assert.equal(settings.navigation.notifications, undefined, `${locale}: settings.navigation.notifications`)
    assert.equal(settings.security.twoFactor, undefined, `${locale}: settings.security.twoFactor`)
    assert.equal(settings.security.loginHistory, undefined, `${locale}: settings.security.loginHistory`)
    const common = JSON.parse(read(`src/messages/${locale}/common.json`))
    assert.deepEqual(Object.keys(common.notifications), ['title'], `${locale}: common.notifications keeps only the label of the toast region`)
  }
})

test('the selectors have no notifications or two-factor entries', () => {
  assert.doesNotMatch(read('src/lib/selectors/domains/settings.selectors.ts'), /notifications|twoFactor|2fa/i)
  assert.doesNotMatch(read('src/lib/selectors/domains/dashboard.selectors.ts'), /notifications:/)
  assert.ok(fs.existsSync(path.join(REPO, 'apps/dev/config/dashboard.config.ts')))
})
