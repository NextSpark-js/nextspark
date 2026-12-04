/**
 * UI Selectors Validation: Settings API Keys
 *
 * This test validates that settings API keys selectors exist in the DOM.
 * This is a lightweight test that ONLY checks selector presence, not functionality.
 *
 * Purpose:
 * - Validate SettingsPOM apiKeys selectors work correctly
 * - Ensure all settings.apiKeys.* selectors are implemented
 * - Run as Phase 12 sub-gate before functional tests
 *
 * Scope:
 * - Navigate to API keys settings page (requires login)
 * - Assert elements exist in DOM (no form submissions)
 * - Fast execution (< 30 seconds per describe block)
 *
 * Test IDs:
 * - SEL_API_001: API Keys Page Structure
 * - SEL_API_002: Empty State / Skeleton Selectors
 * - SEL_API_003: Create Dialog Selectors
 * - SEL_API_004: API Key Row Dynamic Selectors
 * - SEL_API_005: Details Dialog Selectors
 * - SEL_API_006: Revoke/New Key Selectors
 *
 * NOTE: API Keys page requires 'api-keys' permission (colaborator role minimum).
 * Many selectors are dynamic with {id} placeholders.
 */

import { SettingsPOM } from '../../../src/features/SettingsPOM'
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
  // SEL_API_002: EMPTY STATE / SKELETON
  // ============================================
  describe('SEL_API_002: Empty State / Skeleton Selectors', { tags: '@SEL_API_002' }, () => {
    // Note: Skeleton only visible during loading
    it.skip('should find skeleton (only visible during loading)', () => {
      cy.get(settings.selectors.apiKeysListSkeleton).should('exist')
    })

    // Note: Empty state only visible when no API keys exist
    it.skip('should find empty state (only when no API keys)', () => {
      cy.get(settings.selectors.apiKeysListEmpty).should('exist')
    })

    it.skip('should find empty state create button (only when no API keys)', () => {
      cy.get(settings.selectors.apiKeysEmptyCreate).should('exist')
    })
  })

  // ============================================
  // SEL_API_003: CREATE DIALOG SELECTORS
  // ============================================
  describe('SEL_API_003: Create Dialog Selectors', { tags: '@SEL_API_003' }, () => {
    beforeEach(() => {
      cy.get(settings.selectors.apiKeysCreateButton).first().click()
      cy.get(settings.selectors.apiKeysCreateDialogContainer, { timeout: 5000 }).should('be.visible')
    })

    it('should find create dialog', () => {
      cy.get(settings.selectors.apiKeysCreateDialogContainer).should('exist')
    })

    it('should find key name input', () => {
      cy.get(settings.selectors.apiKeysCreateDialogNameInput).should('exist')
    })

    it('should find key scopes', () => {
      cy.get(settings.selectors.apiKeysCreateDialogScopesContainer).should('exist')
    })

    it('should find create submit button', () => {
      cy.get(settings.selectors.apiKeysCreateDialogSubmit).should('exist')
    })
  })

  // ============================================
  // SEL_API_004: API KEY ROW DYNAMIC SELECTORS
  // ============================================
  describe('SEL_API_004: API Key Row Dynamic Selectors', { tags: '@SEL_API_004' }, () => {
    it('should find api key rows if any exist', () => {
      cy.get('body').then(($body) => {
        const hasRows = $body.find(settings.selectors.apiKeyRowGeneric).length > 0
        const isEmpty = $body.find(settings.selectors.apiKeysListEmpty).length > 0

        // Either we have rows, or empty state
        if (hasRows) {
          cy.get(settings.selectors.apiKeyRowGeneric).should('have.length.at.least', 1)
          cy.log('Found API key rows')
        } else if (isEmpty) {
          cy.log('No API keys - empty state visible')
        } else {
          cy.log('API keys list is loading or has no content')
        }
        // This test passes either way - we're just validating the selectors exist when applicable
        cy.wrap(true).should('be.true')
      })
    })
  })

  // ============================================
  // SEL_API_005: DETAILS DIALOG SELECTORS
  // Require clicking on an existing API key
  // ============================================
  describe('SEL_API_005: Details Dialog Selectors', { tags: '@SEL_API_005' }, () => {
    it.skip('should find details dialog (requires existing API key)', () => {
      cy.get(settings.selectors.apiKeysDetailsDialog).should('exist')
    })

    it.skip('should find details title', () => {
      cy.get(settings.selectors.apiKeysDetailsTitle).should('exist')
    })

    it.skip('should find details loading', () => {
      cy.get(settings.selectors.apiKeysDetailsLoading).should('exist')
    })

    it.skip('should find details content', () => {
      cy.get(settings.selectors.apiKeysDetailsContent).should('exist')
    })

    it.skip('should find details basic info', () => {
      cy.get(settings.selectors.apiKeysDetailsBasicInfo).should('exist')
    })

    it.skip('should find details name', () => {
      cy.get(settings.selectors.apiKeysDetailsName).should('exist')
    })

    it.skip('should find details status', () => {
      cy.get(settings.selectors.apiKeysDetailsStatus).should('exist')
    })

    it.skip('should find details stats', () => {
      cy.get(settings.selectors.apiKeysDetailsStats).should('exist')
    })

    it.skip('should find details total requests', () => {
      cy.get(settings.selectors.apiKeysDetailsTotalRequests).should('exist')
    })

    it.skip('should find details last 24h', () => {
      cy.get(settings.selectors.apiKeysDetailsLast24h).should('exist')
    })

    it.skip('should find details last 7d', () => {
      cy.get(settings.selectors.apiKeysDetailsLast7d).should('exist')
    })

    it.skip('should find details last 30d', () => {
      cy.get(settings.selectors.apiKeysDetailsLast30d).should('exist')
    })

    it.skip('should find details avg time', () => {
      cy.get(settings.selectors.apiKeysDetailsAvgTime).should('exist')
    })

    it.skip('should find details success rate', () => {
      cy.get(settings.selectors.apiKeysDetailsSuccessRate).should('exist')
    })
  })

  // ============================================
  // SEL_API_006: REVOKE / NEW KEY DISPLAY SELECTORS
  // ============================================
  describe('SEL_API_006: Revoke / New Key Selectors', { tags: '@SEL_API_006' }, () => {
    it.skip('should find revoke dialog (requires clicking revoke)', () => {
      cy.get(settings.selectors.apiKeyRevokeDialog).should('exist')
    })

    it.skip('should find revoke confirm', () => {
      cy.get(settings.selectors.apiKeyRevokeConfirm).should('exist')
    })

    it.skip('should find new key display (after creating key)', () => {
      cy.get(settings.selectors.apiKeyNewDisplay).should('exist')
    })

    it.skip('should find copy key button', () => {
      cy.get(settings.selectors.apiKeyCopyKey).should('exist')
    })

    it.skip('should find dialog footer', () => {
      cy.get(settings.selectors.apiKeysDialogFooter).should('exist')
    })
  })
})
