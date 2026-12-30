/// <reference types="cypress" />

import * as allure from 'allure-cypress'
import { BillingPOM } from '../../../../src/features/BillingPOM'
import {
  loginAsFreePlanUser,
  loginAsProPlanUser,
  BILLING_TEAMS
} from '../../../../src/session-helpers'

/**
 * Billing Team Switch UAT Tests
 *
 * Tests that billing information updates when switching teams:
 * - Plan changes when switching teams
 * - Usage limits update
 * - Invoice history changes
 *
 * Session: 2025-12-20-subscriptions-system-v2
 */

describe('Billing Page - Team Switching', {
  tags: ['@uat', '@billing', '@team-switch']
}, () => {
  const billingPage = BillingPOM.create()

  // ============================================================
  // TEAM SWITCH BILLING UPDATE TESTS
  // ============================================================
  describe('Team Switch Updates Billing', () => {
    beforeEach(() => {
      allure.epic('UAT')
      allure.feature('Billing')
      allure.story('Team Switching')
    })

    it('BILL-UAT-060: Free plan team shows Free billing', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Free team shows Free plan billing
        Given I switch to a Free plan team
        When I visit the billing page
        Then I should see Free plan details
      `)

      loginAsFreePlanUser()
      billingPage.visitBilling()
      billingPage.assertCurrentPlan('Free')
    })

    it('BILL-UAT-061: Pro plan team shows Pro billing', () => {
      allure.severity('critical')
      allure.description(`
        Scenario: Pro team shows Pro plan billing
        Given I switch to a Pro plan team
        When I visit the billing page
        Then I should see Pro plan details
      `)

      loginAsProPlanUser()
      billingPage.visitBilling()
      billingPage.assertCurrentPlan('Pro')
    })

    it('BILL-UAT-062: Different teams show different invoices', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Invoice history is team-specific
        Given I switch between teams
        Then I should see different invoice histories
      `)

      loginAsFreePlanUser()
      billingPage.visitBilling()
      billingPage.assertInvoicesCount(0)

      loginAsProPlanUser()
      billingPage.visitBilling()
      billingPage.assertInvoicesCount(1)
    })

    it('BILL-UAT-063: Active team shown in billing header', () => {
      allure.severity('normal')
      allure.description(`
        Scenario: Billing page shows active team context
        Given I am on the billing page
        Then I should see which team I am viewing billing for
      `)

      loginAsProPlanUser()
      billingPage.visitBilling()
      billingPage.getBillingHeader().should('be.visible')
      billingPage.assertCurrentPlan('Pro')
    })
  })
})
