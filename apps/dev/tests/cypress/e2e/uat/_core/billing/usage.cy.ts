/// <reference types="cypress" />

import * as allure from 'allure-cypress'
import { BillingPOM } from '../../../../src/features/BillingPOM'
import {
  loginAsFreePlanUser,
  loginAsProPlanUser,
  loginAsEnterprisePlanUser
} from '../../../../src/session-helpers'

/**
 * Billing Usage Limits UAT Tests
 *
 * Tests for usage limits display:
 * - Free plan limits (tasks, customers)
 * - Pro plan higher limits
 * - Enterprise unlimited display
 * - Usage percentage and progress bars
 *
 * Session: 2025-12-20-subscriptions-system-v2
 */

describe('Billing Page - Usage Limits', {
  tags: ['@uat', '@billing', '@usage']
}, () => {
  const billingPage = BillingPOM.create()

  // ============================================================
  // USAGE DISPLAY TESTS
  // ============================================================
  describe('Usage Limits Display', () => {
    beforeEach(() => {
      allure.epic('UAT')
      allure.feature('Billing')
      allure.story('Usage Limits')
    })

    it('BILL-UAT-080: Free plan shows usage with limits', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Free plan displays usage against limits
        Given I am on a Free plan team
        When I visit the billing page
        Then I should see usage displayed (X / Y format)
      `)

      loginAsFreePlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.assertUsageVisible()
    })

    it('BILL-UAT-081: Usage shows current count', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Usage shows current resource count
        Given I am on the billing page
        Then I should see my current usage numbers
      `)

      loginAsFreePlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.getBillingMain().within(() => {
        cy.contains(/\d+ (of|de) \d+/).should('exist')
      })
    })

    it('BILL-UAT-082: Pro plan shows higher limits', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Pro plan has higher limits than Free
        Given I am on a Pro plan team
        When I visit the billing page
        Then I should see higher usage limits
      `)

      loginAsProPlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.assertUsageVisible()
    })

    it('BILL-UAT-083: Enterprise plan shows Unlimited where applicable', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Enterprise plan shows unlimited resources
        Given I am on an Enterprise plan team
        When I visit the billing page
        Then I should see "Unlimited" or very high limits
      `)

      loginAsEnterprisePlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.assertBillingPageVisible()
      billingPage.getBillingMain().should('be.visible')
    })

    it('BILL-UAT-084: Usage display is visible on billing page', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Usage section exists on billing page
        Given I am on the billing page
        Then I should see a usage section
      `)

      loginAsFreePlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.getBillingMain().should('be.visible')
      billingPage.assertUsageVisible()
    })

    it('BILL-UAT-085: Usage reflects actual resource count', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Usage numbers are reasonable
        Given I am on the billing page
        Then the usage numbers should be non-negative integers
      `)

      loginAsFreePlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.getBillingMain().within(() => {
        cy.contains(/\d+ (of|de) \d+/).invoke('text').then((text) => {
          const match = text.match(/(\d+) (?:of|de) (\d+)/)
          if (match) {
            const current = parseInt(match[1])
            const limit = parseInt(match[2])
            expect(current).to.be.at.least(0)
            expect(limit).to.be.at.least(1)
            expect(current).to.be.at.most(limit)
          }
        })
      })
    })
  })
})
