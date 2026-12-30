/// <reference types="cypress" />

/**
 * Block CRUD: adding, editing, duplicating, removing and reordering the blocks of a page
 */

import * as allure from 'allure-cypress'
import { PageBuilderPOM, loginAsOwner } from '../../../../src'

const headers = { 'x-team-id': 'team-everpoint-001' } // the API needs it with a session too

describe('Block CRUD - Admin UI', {
  tags: ['@uat', '@feat-pages', '@block-crud', '@page-builder', '@regression']
}, () => {
  const editor = PageBuilderPOM.create()
  let pageId: string

  const savedPage = () => cy.request({ url: `/api/v1/pages/${pageId}`, headers }).its('body.data')

  beforeEach(() => {
    allure.epic('Page Builder')
    allure.feature('Block CRUD')
    loginAsOwner()
    const slug = `block-crud-test-${Date.now()}`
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

  describe('Add Block', () => {
    const blocks = { '001': 'hero', '002': 'features-grid', '003': 'cta-section', '004': 'testimonials', '005': 'text-content' }

    Object.entries(blocks).forEach(([n, slug]) => {
      it(`PB-BLOCK-${n}: Should add ${slug} block`, () => {
        editor.assertCanvasEmpty().addBlock(slug).assertBlockCount(1)
      })
    })

    it('PB-BLOCK-006: Should add multiple blocks', { tags: '@smoke' }, () => {
      editor.addBlock('hero').addBlock('features-grid').addBlock('cta-section').assertBlockCount(3)
    })
  })

  describe('Edit Block Props', () => {
    it('PB-BLOCK-007: Should edit block title prop', { tags: '@smoke' }, () => {
      editor.addBlock('hero').fillDynamicField('title', 'Custom Hero Title').save().waitForSave()

      savedPage().its('blocks.0.props.title').should('eq', 'Custom Hero Title')
    })
  })

  describe('Duplicate Block', () => {
    it('PB-BLOCK-008: Should duplicate existing block', () => {
      editor.addBlock('hero')
      editor.blockIds().then(([id]) => { editor.duplicateBlock(id).assertBlockCount(2) })
    })
  })

  describe('Remove Block', () => {
    it('PB-BLOCK-009: Should remove block from canvas', { tags: '@smoke' }, () => {
      editor.addBlock('hero')
      editor.blockIds().then(([id]) => { editor.removeBlock(id).assertCanvasEmpty() })
    })
  })

  describe('Reorder Blocks', () => {
    it('PB-BLOCK-010: Should reorder blocks with the move buttons', () => {
      editor.addBlock('hero').addBlock('cta-section')
      editor.blockIds().then(([first, second]) => {
        editor.selectBlock(first).moveBlockDown(first)
        editor.blockIds().should('deep.equal', [second, first])
      })
      editor.save().waitForSave()

      savedPage().its('blocks').should((blocks) => {
        expect(blocks.map((b: { blockSlug: string }) => b.blockSlug)).to.deep.equal(['cta-section', 'hero'])
      })
    })

    it('PB-BLOCK-012: Should disable move up for first block and move down for the last', () => {
      editor.addBlock('hero').addBlock('cta-section')
      editor.blockIds().then(([first, last]) => {
        cy.get(editor.editorSelectors.moveUpBtn(first)).should('be.disabled')
        cy.get(editor.editorSelectors.moveDownBtn(last)).should('be.disabled')
      })
    })
  })

  describe('Array Fields', () => {
    it('PB-BLOCK-014: Should add items to array field', () => {
      editor.addBlock('features-grid')
      cy.get(editor.editorSelectors.arrayFieldAdd('items')).scrollIntoView().click()
      cy.get(editor.editorSelectors.arrayFieldItemField('items', 0, 'title')).should('exist')
    })
  })
})
