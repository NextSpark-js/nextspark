/**
 * UI Selectors Validation: Public Pages
 *
 * This test validates that public page selectors exist in the DOM.
 * This is a lightweight test that ONLY checks selector presence, not functionality.
 *
 * Purpose:
 * - Validate PublicPagePOM navbar/footer selectors work correctly
 * - Ensure all public.* selectors are implemented
 * - Run as Phase 12 sub-gate before functional tests
 *
 * Scope:
 * - Navigate to public pages (NO login required)
 * - Assert elements exist in DOM (no form submissions)
 * - Fast execution (< 30 seconds per describe block)
 *
 * NOTE: Public pages use PublicNavbar and PublicFooter from core.
 * Blog and page selectors (public.page.*, public.blog.*) are pending
 * as they require specific content to exist.
 */

import { PublicPagePOM } from '../../../src/components/PublicPagePOM'

describe('Public Page Selectors Validation', { tags: ['@ui-selectors'] }, () => {
  // ============================================
  // NAVBAR (4 selectors)
  // ============================================
  describe('Public Navbar', () => {
    beforeEach(() => {
      // Visit home page (public, no login needed)
      cy.visit('/', { timeout: 60000, failOnStatusCode: false })
    })

    it('should find navbar container', () => {
      cy.get(PublicPagePOM.navbarSelectors.container).should('exist')
    })

    it('should find navbar logo', () => {
      cy.get(PublicPagePOM.navbarSelectors.logo).should('exist')
    })

    it('should find login button (when not logged in)', () => {
      cy.get(PublicPagePOM.navbarSelectors.loginButton).should('exist')
    })

    it('should find signup button (when not logged in)', () => {
      cy.get(PublicPagePOM.navbarSelectors.signupButton).should('exist')
    })
  })

  // ============================================
  // FOOTER (2 selectors)
  // ============================================
  describe('Public Footer', () => {
    beforeEach(() => {
      cy.visit('/', { timeout: 60000, failOnStatusCode: false })
    })

    it('should find footer container', () => {
      cy.get(PublicPagePOM.footerSelectors.container).should('exist')
    })

    it('should find footer logo', () => {
      cy.get(PublicPagePOM.footerSelectors.logo).should('exist')
    })
  })
})
