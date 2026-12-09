/**
 * #695: the top bar's superadmin link (`common.a11y.superAdminArea*`) is named as the DevTools drawer, the "More"
 * sheet and the `/superadmin` heading name it, in en and es.
 */
import en from '../../../src/messages/en/index'
import es from '../../../src/messages/es/index'

describe.each([['en', en], ['es', es]] as const)('superadmin link label (%s)', (_locale, m) => {
  const panel = m.superadmin.dashboard.panelTitle
  test('the top bar reads the heading of the superadmin page', () => {
    expect(m.common.a11y.superAdminArea).toBe(panel)
    expect(m.common.a11y.superAdminAreaTitle).toBe(panel)
    // The link's accessible name (aria-label) contains its tooltip (WCAG 2.5.3, label in name)
    expect(m.common.a11y.accessSuperAdminArea).toBe(panel)
  })
  test('the other surfaces read it too', () => {
    expect(m.dashboard.mobileNav.superAdminPanel).toBe(panel)
    expect(m.devtools.goToSuperadmin).toBe(panel)
  })
})
