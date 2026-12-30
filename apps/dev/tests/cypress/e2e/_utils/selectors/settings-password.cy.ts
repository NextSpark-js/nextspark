/**
 * UI Selectors Validation: Settings Password
 *
 * This test validates that settings password selectors exist in the DOM.
 * This is a lightweight test that ONLY checks selector presence, not functionality.
 *
 * Purpose:
 * - Validate SettingsPOM password selectors work correctly
 * - Ensure all settings.password.* selectors are implemented
 * - Run as Phase 12 sub-gate before functional tests
 *
 * Scope:
 * - Navigate to password settings page (requires login)
 * - Assert elements exist in DOM (no form submissions)
 * - Fast execution (< 30 seconds per describe block)
 *
 * Test IDs:
 * - SEL_PASS_001: Password Page Selectors
 *
 * NOTE: Password page only visible for users with password auth (not Google OAuth).
 * Some selectors from CORE_SELECTORS have naming mismatches with implementation.
 */

import { SettingsPOM } from '../../../src/features/SettingsPOM'
import { loginAsDefaultDeveloper } from '../../../src/session-helpers'

describe('Settings Password Selectors Validation', { tags: ['@ui-selectors', '@settings'] }, () => {
  const settings = SettingsPOM.create()

  beforeEach(() => {
    loginAsDefaultDeveloper()
    settings.visitPassword()
    // Wait for password page to load
    cy.get(settings.selectors.passwordForm, { timeout: 15000 }).should('be.visible')
  })

  // ============================================
  // SEL_PASS_001: PASSWORD PAGE SELECTORS
  // ============================================
  describe('SEL_PASS_001: Password Page Selectors', { tags: '@SEL_PASS_001' }, () => {

    it('should find password form', () => {
      cy.get(settings.selectors.passwordForm).should('exist')
    })

    it('should find submit button', () => {
      cy.get(settings.selectors.passwordSubmit).should('exist')
    })
  })
})
