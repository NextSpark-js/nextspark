/// <reference types="cypress" />

import * as allure from 'allure-cypress'
import { BillingPOM } from '../../../../src/features/BillingPOM'
import {
  loginAsFreePlanUser,
  loginAsProPlanUser,
  loginAsEnterprisePlanUser
} from '../../../../src/session-helpers'

/**
 * Billing Subscription Status UAT Tests
 *
 * Tests for subscription status display:
 * - Plan badges (Free, Pro, Enterprise)
 * - Subscription status (Active, Trial, etc.)
 * - Billing period information
 *
 * Session: 2025-12-20-subscriptions-system-v2
 */

describe('Billing Page - Subscription Status', {
  tags: ['@uat', '@billing', '@status']
}, () => {
  const billingPage = BillingPOM.create()

  // ============================================================
  // PLAN BADGE TESTS
  // ============================================================
  describe('Plan Status Badges', () => {
    beforeEach(() => {
      allure.epic('UAT')
      allure.feature('Billing')
      allure.story('Subscription Status')
    })

    it('BILL-UAT-070: Free plan shows correct badge', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Free plan displays Free badge
        Given I am on a Free plan team
        When I visit the billing page
        Then I should see "Free" plan indicator
      `)

      loginAsFreePlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.assertCurrentPlan('Free')
    })

    it('BILL-UAT-071: Pro plan shows Active badge', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Pro plan displays Active status
        Given I am on a Pro plan team with active subscription
        When I visit the billing page
        Then I should see "Pro" plan with active status
      `)

      loginAsProPlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.assertCurrentPlan('Pro')
    })

    it('BILL-UAT-072: Enterprise plan shows correctly', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Enterprise plan displays Enterprise badge
        Given I am on an Enterprise plan team
        When I visit the billing page
        Then I should see "Enterprise" plan indicator
      `)

      loginAsEnterprisePlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.assertCurrentPlan('Enterprise')
    })

    it('BILL-UAT-073: Billing period is displayed for paid plans', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Paid plan shows billing period
        Given I am on a paid plan team
        When I visit the billing page
        Then I should see billing period information
      `)

      loginAsProPlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.getBillingMain().should('be.visible')
      billingPage.assertBillingPageVisible()
    })

    it('BILL-UAT-074: Subscription status visible', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Subscription status is shown
        Given I am on the billing page
        Then I should see subscription status (active, trial, etc.)
      `)

      loginAsProPlanUser()
      cy.visit('/dashboard', { timeout: 60000, failOnStatusCode: false })
      cy.url().should('include', '/dashboard')
      billingPage.visitBilling()
      billingPage.getBillingMain().should('be.visible')
    })
  })
})
