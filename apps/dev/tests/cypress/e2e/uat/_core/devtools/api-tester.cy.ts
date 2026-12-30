/// <reference types="cypress" />

/**
 * API explorer (/devtools/api): finding an endpoint, building a request, sending it and reading the answer
 */

import { DevtoolsPOM } from '../../../../src/features/DevtoolsPOM'
import { loginAsDefaultDeveloper } from '../../../../src/session-helpers'

describe('DevTools API Explorer UAT', { tags: ['@uat', '@devtools', '@regression'] }, () => {
  const devtools = DevtoolsPOM.create()
  const s = devtools.selectors

  beforeEach(() => {
    loginAsDefaultDeveloper()
  })

  it('UAT-001: should open an endpoint found with the search', () => {
    devtools.visitApiExplorer()
    cy.get(s.apiSearch).type('v1/customers')
    cy.get(s.apiPrefix('entity', 'customers')).click()
    cy.get(s.apiEndpoint('get', '/api/v1/customers')).click()

    cy.get(s.apiRequestPanel).should('contain', '/api/v1/customers')
    cy.url().should('include', '/devtools/api/GET/api/v1/customers')
  })

  it('UAT-002: should offer the methods of the endpoint, with a body only for those that send one', () => {
    devtools.visitApiExplorer('GET', '/api/v1/customers')
    cy.get(s.apiMethod('get')).should('exist')
    cy.get(s.apiTabBody).should('not.exist')

    cy.get(s.apiMethod('post')).click()
    cy.get(s.apiTabBody).should('exist')
  })

  it('UAT-004: should need the path parameter to send, and show it in the URL', () => {
    devtools.visitApiExplorer('GET', '/api/v1/customers/[id]')
    cy.get(s.apiSendBtn).should('be.disabled')

    cy.get(s.apiPathParam('id')).type('12345')
    cy.get(s.apiRequestPanel).should('contain', '/api/v1/customers/12345')
    cy.get(s.apiSendBtn).should('not.be.disabled')
  })

  it('UAT-006: should add, encode and remove a query parameter', () => {
    devtools.visitApiExplorer('GET', '/api/v1/customers')
    cy.get(s.apiQuery('row-0-key')).type('search')
    cy.get(s.apiQuery('row-0-value')).type('a b')
    cy.get(s.apiRequestPanel).should('contain', 'search=a+b')

    cy.get(s.apiQuery('row-0-delete')).click()
    cy.get(s.apiRequestPanel).should('not.contain', 'search=a+b')
  })

  it('UAT-007: should not send a body that is not valid JSON', () => {
    devtools.visitApiExplorer('POST', '/api/v1/customers')
    cy.get(s.apiTabBody).click()
    cy.get(s.apiBodyEditor).find('.cm-content').click().type('{selectall}{del}').type('invalid')

    cy.get(s.apiBodyError).scrollIntoView().should('be.visible')
    cy.get(s.apiSendBtn).should('be.disabled')
  })

  it('UAT-008: should ask for the key only when authenticating with an API key', () => {
    devtools.visitApiExplorer('GET', '/api/v1/customers')
    cy.get(s.apiToggleSession).then(($toggle) => {
      if ($toggle.attr('aria-expanded') === 'false') cy.wrap($toggle).click()
    })
    cy.get(s.apiAuthSession).should('have.attr', 'data-state', 'checked')
    cy.get(s.apiKeyInput).should('not.exist')

    cy.get(s.apiAuthApiKey).click()
    cy.get(s.apiKeyInput).should('be.visible')
  })

  it('UAT-009: should send the request and show its status, time, body and headers', { tags: '@smoke' }, () => {
    devtools.visitApiExplorer('GET', '/api/v1/customers')
    cy.get(s.apiResponseIdle).should('be.visible')

    cy.get(s.apiSendBtn).click()
    cy.get(s.apiResponseStatus).should('contain', '200')
    cy.get(s.apiResponseTime).invoke('text').should('match', /\d+\s*ms/)
    cy.get(s.apiResponseBody).should('contain', 'success')

    cy.get(s.apiResponseTabHeaders).click()
    cy.get(s.apiResponseHeaders).should('contain', 'application/json')
  })
})
