/**
 * UI Selectors Validation: Global Search (Cmd+K / Ctrl+K)
 */

import { cySelector } from '../../../src/selectors'
import { loginAsDefaultDeveloper } from '../../../src/session-helpers'

describe('Global Search Selectors Validation', { tags: ['@ui-selectors', '@search'] }, () => {
  // Define selectors locally since globalSearch might not be in selectors.ts
  const selectors = {
    input: cySelector('globalSearch.input'),
    results: cySelector('globalSearch.results'),
    result: cySelector('globalSearch.result'),
  }

  beforeEach(() => {
    loginAsDefaultDeveloper()
    cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
    cy.url().should('include', '/dashboard')
  })

  it('SEL_GSRCH_002: should open with the keyboard and list results', { tags: '@SEL_GSRCH_002' }, () => {
    cy.get('body').type('{meta}k')
    cy.get(selectors.input).should('be.visible').type('settings')
    cy.get(selectors.results).should('exist')
    cy.get(selectors.result).should('have.length.at.least', 1)
  })
})
