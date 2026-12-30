/// <reference types="cypress" />

/**
 * Post editor: its fields, the blocks a post can have, categories, saving
 */

import * as allure from 'allure-cypress'
import { PostEditorPOM, loginAsOwner } from '../../../../src'

const headers = { 'x-team-id': 'team-everpoint-001' }

describe('Post Editor - Admin UI', {
  tags: ['@uat', '@feat-posts', '@admin', '@block-editor', '@regression']
}, () => {
  const editor = PostEditorPOM.create()

  beforeEach(() => {
    allure.epic('Posts System')
    allure.feature('Post Editor')
    loginAsOwner()
    editor.setupApiIntercepts().visitCreate().waitForEditor()
  })

  describe('Form Fields', () => {
    it('POST-EDITOR-004: Should fill title and slug', { tags: '@smoke' }, () => {
      editor.setTitle('Test Post').setSlug('test-post')

      cy.get(editor.editorSelectors.titleInput).should('have.value', 'Test Post')
      cy.get(editor.editorSelectors.slugInput).should('have.value', 'test-post')
    })

    it('POST-EDITOR-005: Should fill excerpt and featured image in Settings', () => {
      cy.get(editor.editorSelectors.titleInput).should('have.focus') // a new post moves the focus to its title
      editor.switchToSettingsMode()

      cy.get(editor.editorSelectors.entityField('excerpt')).type('A test excerpt').should('have.value', 'A test excerpt')
      cy.get(editor.editorSelectors.entityField('featuredImage'))
        .type('https://example.com/image.jpg')
        .should('have.value', 'https://example.com/image.jpg')
    })
  })

  describe('Block Editor', () => {
    it('POST-EDITOR-008: Should only offer the blocks allowed in posts', { tags: '@critical' }, () => {
      editor.assertBlockInPicker('hero').assertBlockInPicker('post-content')
      cy.get(editor.editorSelectors.blockItem('pricing-table')).should('not.exist') // its scope is pages only
    })

    it('POST-EDITOR-009: Should add and remove a hero block', () => {
      editor.addBlock('hero').assertBlockCount(1)
      editor.blockIds().then(([id]) => { editor.removeBlock(id).assertCanvasEmpty() })
    })
  })

  describe('Save', () => {
    it('POST-EDITOR-012: Should save a draft post with its category', () => {
      const slug = `draft-test-post-${Date.now()}`
      editor.setTitle('Draft Test Post').setSlug(slug).switchToSettingsMode()
      cy.get(editor.editorSelectors.configEntityContent).contains('News').click()
      cy.get(editor.editorSelectors.configEntityContent).contains('News ×').should('exist')
      editor.save()

      cy.url().should('match', /\/dashboard\/posts\/[^/]+\/edit$/).then((url) => {
        const id = url.split('/').at(-2)
        editor.waitForEditor().switchToSettingsMode()
        cy.get(editor.editorSelectors.configEntityContent).contains('News ×').should('exist')
        cy.request({ url: `/api/v1/posts/${id}`, headers }).its('body.data').should('include', { slug, status: 'draft' })
        cy.request({ method: 'DELETE', url: `/api/v1/posts/${id}`, headers })
      })
    })
  })
})
