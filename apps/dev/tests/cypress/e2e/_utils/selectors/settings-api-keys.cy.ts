/**
 * UI Selectors Validation: Settings API Keys
 *
 * This test validates that settings API keys selectors exist in the DOM.
 *
 * Purpose:
 * - Validate SettingsPOM apiKeys selectors work correctly
 * - Ensure all settings.apiKeys.* selectors are implemented
 * - Run as Phase 12 sub-gate before functional tests
 *
 * Scope:
 * - Navigate to API keys settings page (requires login)
 * - Create a key, open its details and revoke it
 * - Fast execution (< 30 seconds per describe block)
 *
 * Test IDs:
 * - SEL_API_001: API Keys Page Structure
 * - SEL_API_002: Create, details and revoke
 */

import { SettingsPOM } from '../../../src/features/SettingsPOM'
import { cySelector } from '../../../src/selectors'
import { loginAsDefaultDeveloper } from '../../../src/session-helpers'

describe('Settings API Keys Selectors Validation', { tags: ['@ui-selectors', '@settings'] }, () => {
  const settings = SettingsPOM.create()

  beforeEach(() => {
    loginAsDefaultDeveloper()
    settings.visitApiKeys()
    // Wait for API keys page to load
    cy.get(settings.selectors.apiKeysContainer, { timeout: 15000 }).should('exist')
  })

  // ============================================
  // SEL_API_001: API KEYS PAGE STRUCTURE
  // ============================================
  describe('SEL_API_001: API Keys Page Structure', { tags: '@SEL_API_001' }, () => {
    it('should find api keys page container', () => {
      cy.get(settings.selectors.apiKeysContainer).should('exist')
    })

    it('should find api keys title', () => {
      cy.get(settings.selectors.apiKeysHeader).should('exist')
    })

    it('should find create button', () => {
      cy.get(settings.selectors.apiKeysCreateButton).should('exist')
    })

    it('should find api keys list', () => {
      cy.get(settings.selectors.apiKeysListContainer).should('exist')
    })
  })

  // ============================================
  // SEL_API_002: CREATE, DETAILS AND REVOKE
  // ============================================
  describe('SEL_API_002: Create, Details and Revoke', { tags: '@SEL_API_002' }, () => {
    it('creates a key, shows it once, opens its details and revokes it', () => {
      const name = `Selectors ${Date.now()}`
      const at = settings.selectors
      cy.intercept('POST', '/api/v1/api-keys').as('create')

      cy.get(at.apiKeysCreateButton).first().click()
      cy.get(at.apiKeysCreateDialogContainer).should('be.visible')
      cy.get(at.apiKeysCreateDialogNameInput).type(name)
      cy.get(at.apiKeysCreateDialogScopesContainer).find('[data-cy^="api-key-scope-option-"]').first().click()
      cy.get(at.apiKeysCreateDialogFooter).find(at.apiKeysCreateDialogSubmit).click()

      cy.wait('@create').its('response.body.data.id').then((id: string) => {
        cy.get(at.apiKeysNewKeyDisplayContainer).find(at.apiKeysNewKeyDisplayCopyButton).should('exist')
        cy.get('body').type('{esc}')

        cy.get(at.apiKeyRowContainer(id)).should('contain', name)
        cy.get(at.apiKeyRowMenuTrigger(id)).click()
        cy.get(at.apiKeyRowMenuViewDetails(id)).click()
        cy.get(at.apiKeysDetailsDialogTitle).should('be.visible')
        cy.get(at.apiKeysDetailsDialogBasicInfo).should('contain', name)
        cy.get(at.apiKeysDetailsDialogStats).should('exist')
        // Closed before the menu that opened it ends its animation, the dialog leaves the page without clicks: a
        // person is not that fast, Cypress is
        cy.wait(300)
        cy.get('body').type('{esc}')
        cy.get(at.apiKeysDetailsDialogTitle).should('not.exist')
        cy.get('body').should('not.have.css', 'pointer-events', 'none')

        cy.get(at.apiKeyRowMenuTrigger(id)).click()
        cy.get(at.apiKeyRowMenuRevoke(id)).click()
        cy.get(at.apiKeysRevokeDialogContainer).find(at.apiKeysRevokeDialogConfirm).click()
        cy.get(cySelector('settings.apiKeys.row.status', { id })).should('contain', 'Inact') // it stays in the list
      })
    })
  })
})
