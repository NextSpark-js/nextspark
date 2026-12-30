/// <reference types="cypress" />

import * as allure from 'allure-cypress'
import { BillingPOM } from '../../../../src/features/BillingPOM'
import {
  loginAsFreePlanUser,
  loginAsProPlanUser,
  loginAsEnterprisePlanUser,
  BILLING_TEAMS
} from '../../../../src/session-helpers'

/**
 * Billing Page UAT Tests
 *
 * Tests the billing settings page as real users with different subscription plans:
 * - Free Plan: Carlos's personal team
 * - Pro Plan: Everpoint Labs
 * - Enterprise Plan: Ironvale Global
 *
 * These are browser-based UAT tests that validate the UI from the user's perspective.
 *
 * Session: 2025-12-20-subscriptions-system-v2
 */

describe('Billing Page - UAT Tests', {
  tags: ['@uat', '@billing', '@regression']
}, () => {
  const billingPage = BillingPOM.create()

  // ============================================================
  // FREE PLAN USER TESTS
  // ============================================================
  describe('Free Plan User - Billing Page Access', () => {
    beforeEach(() => {
      allure.epic('UAT')
      allure.feature('Billing')
      allure.story('Free Plan User')

      loginAsFreePlanUser()
    })

    it('BILL-UAT-001: Free plan user can view billing page', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Free plan user views billing page
        Given I am logged in as Carlos (Free plan team)
        When I visit /dashboard/settings/billing
        Then I should see the billing page
        And I should see my current plan is Free
      `)

      billingPage.visitBilling()
      billingPage.assertBillingPageVisible()
      billingPage.assertCurrentPlan('Free')
    })

    it('BILL-UAT-002: Free plan user sees upgrade button', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Free plan user sees upgrade option
        Given I am on the billing page with Free plan
        Then I should see the upgrade button
      `)

      billingPage.visitBilling()
      billingPage.assertUpgradeButtonVisible()
    })

    it('BILL-UAT-003: Free plan user sees usage limits', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Free plan user can see their usage
        Given I am on the billing page with Free plan
        Then I should see my usage displayed
      `)

      billingPage.visitBilling()
      billingPage.assertUsageVisible()
    })

    it('BILL-UAT-004: Free plan user has no invoices', () => {
      allure.severity('low')
      allure.description(`
        Scenario: Free plan user has no billing history
        Given I am on the billing page with Free plan
        Then I should see no invoices (free plan)
      `)

      billingPage.visitBilling()
      billingPage.assertInvoicesCount(0)
    })
  })

  // ============================================================
  // PRO PLAN USER TESTS
  // ============================================================
  describe('Pro Plan User - Billing Page Access', () => {
    beforeEach(() => {
      allure.epic('UAT')
      allure.feature('Billing')
      allure.story('Pro Plan User')

      loginAsProPlanUser()
    })

    it('BILL-UAT-010: Pro plan user can view billing page', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Pro plan user views billing page
        Given I am logged in as Carlos (Pro plan team - Everpoint)
        When I visit /dashboard/settings/billing
        Then I should see the billing page
        And I should see my current plan is Pro
      `)

      billingPage.visitBilling()
      billingPage.assertBillingPageVisible()
      billingPage.assertCurrentPlan('Pro')
    })

    it('BILL-UAT-011: Pro plan user sees invoices', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Pro plan user can see billing history
        Given I am on the billing page with Pro plan
        Then I should see my invoices
      `)

      billingPage.visitBilling()
      billingPage.assertInvoicesCount(1)
    })

    it('BILL-UAT-012: Pro plan user sees usage limits', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Pro plan user can see their usage
        Given I am on the billing page with Pro plan
        Then I should see my usage displayed
      `)

      billingPage.visitBilling()
      billingPage.assertUsageVisible()
    })
  })

  // ============================================================
  // ENTERPRISE PLAN USER TESTS
  // ============================================================
  describe('Enterprise Plan User - Billing Page Access', () => {
    beforeEach(() => {
      allure.epic('UAT')
      allure.feature('Billing')
      allure.story('Enterprise Plan User')

      loginAsEnterprisePlanUser()
    })

    it('BILL-UAT-020: Enterprise plan user can view billing page', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Enterprise plan user views billing page
        Given I am logged in as Ana (Enterprise plan team - Ironvale)
        When I visit /dashboard/settings/billing
        Then I should see the billing page
        And I should see my current plan is Enterprise
      `)

      billingPage.visitBilling()
      billingPage.assertBillingPageVisible()
      billingPage.assertCurrentPlan('Enterprise')
    })

    it('BILL-UAT-021: Enterprise plan user sees invoices', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Enterprise plan user can see billing history
        Given I am on the billing page with Enterprise plan
        Then I should see my invoices
      `)

      billingPage.visitBilling()
      billingPage.assertInvoicesCount(1)
    })
  })

  // ============================================================
  // NAVIGATION TESTS
  // ============================================================
  describe('Billing Page Navigation', () => {
    beforeEach(() => {
      allure.epic('UAT')
      allure.feature('Billing')
      allure.story('Navigation')

      loginAsFreePlanUser()
    })

    it('BILL-UAT-030: Upgrade button navigates to the plans page', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: User can navigate to the plans from billing
        Given I am on the billing page
        When I click the upgrade button
        Then I should be on the plans page
      `)

      billingPage.visitBilling()
      billingPage.clickUpgrade()
      cy.url().should('include', '/dashboard/settings/plans')
    })
  })
})
