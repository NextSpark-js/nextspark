/// <reference types="cypress" />

/**
 * Posts list: navigation, search, status filter and row actions
 */

import * as allure from 'allure-cypress'
import { PostsPOM, loginAsOwner } from '../../../../src'

describe('Posts List - Admin UI', {
  tags: ['@uat', '@feat-posts', '@admin', '@regression']
}, () => {
  const posts = PostsPOM.create()

  beforeEach(() => {
    allure.epic('Posts System')
    allure.feature('Posts List')
    loginAsOwner()
    posts.visitListWithApiWait()
  })

  describe('Navigation', () => {
    it('POST-LIST-001: Should show the sample posts', { tags: '@smoke' }, () => {
      posts.assertTableVisible()
      cy.get(posts.selectors.rowGeneric).should('have.length.at.least', 2)
    })

    it('POST-LIST-002: Should navigate to create post from list', () => {
      posts.clickAdd()
      cy.url().should('include', '/dashboard/posts/create')
    })
  })

  describe('Search', () => {
    it('POST-LIST-004: Should search posts by title and clear the search', () => {
      posts.search('Welcome').assertPostNotInList('TypeScript').assertPostInList('Welcome')
      posts.clearSearch()
      cy.get(posts.selectors.rowGeneric).should('have.length.at.least', 2)
    })
  })

  describe('Filters', () => {
    it('POST-LIST-007: Should filter posts by status', () => {
      posts.filterByStatus('draft').assertPostInList('TypeScript').assertPostNotInList('Welcome')
    })
  })

  describe('Actions', () => {
    it('POST-LIST-009: Should have edit and delete actions available', () => {
      cy.get(posts.selectors.rowGeneric).first().invoke('attr', 'data-cy').then((dataCy) => {
        const id = dataCy!.replace('posts-row-', '')
        posts.openRowMenu(id)
        cy.get(posts.selectors.rowAction('delete', id)).should('be.visible')
        posts.navigateToEdit(id)
        cy.url().should('include', `/dashboard/posts/${id}/edit`)
      })
    })
  })
})
