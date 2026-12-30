/// <reference types="cypress" />

/**
 * Pages list: navigation, search, status filter, delete and empty state
 */

import * as allure from 'allure-cypress'
import { PagesPOM, loginAsOwner } from '../../../../src'

const headers = { 'x-team-id': 'team-everpoint-001' }

describe('Pages List - Admin UI', {
  tags: ['@uat', '@feat-pages', '@admin', '@page-builder', '@regression']
}, () => {
  const pages = PagesPOM.create()

  beforeEach(() => {
    allure.epic('Page Builder')
    allure.feature('Pages List')
    loginAsOwner()
    pages.visitListWithApiWait()
  })

  describe('Navigation', () => {
    it('PB-LIST-001: Should navigate to pages list', { tags: '@smoke' }, () => {
      pages.assertTableVisible().assertPageInList('About Us')
    })

    it('PB-LIST-002: Should navigate to create page from list', () => {
      pages.clickAdd()
      cy.url().should('include', '/dashboard/pages/create')
    })

    it('PB-LIST-003: Should navigate to edit page from list', () => {
      cy.get(pages.selectors.rowGeneric).first().invoke('attr', 'data-cy').then((dataCy) => {
        const id = dataCy!.replace('pages-row-', '')
        pages.openRowMenu(id).navigateToEdit(id)
        cy.url().should('include', `/dashboard/pages/${id}/edit`)
      })
    })
  })

  describe('Search', () => {
    it('PB-LIST-004: Should search pages by title and clear the search', () => {
      pages.search('About').assertPageNotInList('Pricing').assertPageInList('About Us')
      pages.clearSearch().assertPageInList('Pricing')
    })

    it('PB-LIST-009: Should show empty state when no results match search', () => {
      pages.search('NonExistentPageTitle12345')
      cy.get(pages.selectors.rowGeneric).should('not.exist')
    })
  })

  describe('With a draft page', () => {
    let id: string
    let title: string

    beforeEach(() => {
      title = `List Test ${Date.now()}`
      cy.request({
        method: 'POST',
        url: '/api/v1/pages',
        headers,
        body: { title, slug: title.toLowerCase().replace(/ /g, '-'), locale: 'en', status: 'draft' }
      }).then(({ body }) => { id = body.data.id })
      pages.visitListWithApiWait()
    })

    afterEach(() => {
      cy.request({ method: 'DELETE', url: `/api/v1/pages/${id}`, headers, failOnStatusCode: false })
    })

    it('PB-LIST-006: Should filter pages by published status', () => {
      pages.assertPageInList(title)
      pages.filterByStatus('published').assertPageNotInList(title).assertPageInList('About Us')
    })

    it('PB-LIST-007: Should keep the page when the delete dialog is cancelled', () => {
      pages.openRowMenu(id).clickRowAction('delete', id)
      cy.get(pages.selectors.confirmCancel).click()
      cy.get(pages.selectors.confirmDialog).should('not.exist')
      pages.assertPageInList(title)
    })

    it('PB-LIST-008: Should delete page after confirmation', () => {
      pages.openRowMenu(id).clickRowAction('delete', id)
      cy.get(pages.selectors.confirmAction).click()
      pages.api.waitForDelete()
      pages.assertRowNotExists(id)
    })
  })
})
