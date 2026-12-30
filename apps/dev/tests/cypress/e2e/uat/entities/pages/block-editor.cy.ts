/// <reference types="cypress" />

/**
 * Block editor: opening it, the block picker, its views, the settings panel, saving and publishing
 */

import * as allure from 'allure-cypress'
import { PageBuilderPOM, loginAsOwner } from '../../../../src'

const headers = { 'x-team-id': 'team-everpoint-001' } // the API needs it with a session too

describe('Block Editor - Admin UI', {
  tags: ['@uat', '@feat-pages', '@block-editor', '@page-builder', '@regression']
}, () => {
  const editor = PageBuilderPOM.create()
  let pageId: string

  const savedPage = () => cy.request({ url: `/api/v1/pages/${pageId}`, headers }).its('body.data')

  beforeEach(() => {
    allure.epic('Page Builder')
    allure.feature('Block Editor')
    loginAsOwner()
    const slug = `editor-test-${Date.now()}`
    cy.request({
      method: 'POST',
      url: '/api/v1/pages',
      headers,
      body: { title: slug, slug, locale: 'en', status: 'draft' }
    }).then(({ body }) => {
      pageId = body.data.id
      editor.setupApiIntercepts().visitEdit(pageId).waitForEditor()
    })
  })

  afterEach(() => {
    cy.request({ method: 'DELETE', url: `/api/v1/pages/${pageId}`, headers, failOnStatusCode: false })
  })

  describe('Editor Loading', () => {
    it('PB-EDITOR-001: Should open editor for existing page', { tags: '@smoke' }, () => {
      editor.assertEditorVisible()
      cy.get(editor.editorSelectors.titleInput).should('contain.value', 'editor-test-')
    })

    it('PB-EDITOR-002: Should open new page form', () => {
      editor.visitCreate().waitForEditor()
      cy.get(editor.editorSelectors.titleInput).should('be.visible').and('have.value', '')
      cy.get(editor.editorSelectors.slugInput).should('be.visible').and('have.value', '')
    })
  })

  describe('Block Picker', () => {
    it('PB-EDITOR-003: Should show block picker with available blocks', { tags: '@smoke' }, () => {
      editor.assertBlockPickerVisible()
        .assertBlockInPicker('hero')
        .assertBlockInPicker('cta-section')
        .assertBlockInPicker('features-grid')
    })

    it('PB-EDITOR-004: Should filter blocks by category', () => {
      editor.selectCategory('cta').assertBlockInPicker('cta-section')
      cy.get(editor.editorSelectors.blockItem('features-grid')).should('not.exist')
    })

    it('PB-EDITOR-005: Should search blocks by name', () => {
      editor.searchBlock('hero').assertBlockInPicker('hero')
      cy.get(editor.editorSelectors.blockItem('features-grid')).should('not.exist')
    })
  })

  describe('Mode Switching', () => {
    it('PB-EDITOR-006: Should switch between Settings and Preview', () => {
      editor.addBlock('hero').switchToSettingsMode()
      cy.get(editor.editorSelectors.configPanel).should('be.visible')
      cy.get(editor.editorSelectors.previewBlockGeneric).should('not.be.visible')

      editor.switchToPreviewMode()
      cy.get(editor.editorSelectors.previewBlockGeneric).should('be.visible')
      cy.get(editor.editorSelectors.configPanel).should('not.be.visible')
    })
  })

  describe('Settings Panel', () => {
    it('PB-EDITOR-007: Should show settings panel when block is selected', () => {
      editor.assertSettingsPanelEmpty().addBlock('hero').assertSettingsPanelVisible()
    })

    it('PB-EDITOR-008: Should switch between settings tabs', () => {
      editor.addBlock('hero')
      cy.get(editor.editorSelectors.dynamicField('title')).should('be.visible')
      editor.openDesignTab()
      cy.get(editor.editorSelectors.dynamicField('title')).should('not.exist')
      cy.get(editor.editorSelectors.dynamicField('textColor')).should('be.visible')
    })
  })

  describe('Save Functionality', () => {
    it('PB-EDITOR-009: Should save page changes', { tags: '@smoke' }, () => {
      editor.addBlock('hero').save().waitForSave()

      savedPage().its('blocks.0.blockSlug').should('eq', 'hero')
    })

    it('PB-EDITOR-010: Should publish page', () => {
      editor.publish().waitForSave()

      savedPage().its('status').should('eq', 'published')
    })
  })
})
