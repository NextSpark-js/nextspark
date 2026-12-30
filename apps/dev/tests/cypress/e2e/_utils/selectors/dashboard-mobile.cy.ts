/**
 * UI Selectors Validation: Dashboard Mobile
 *
 * The top bar, the bottom navigation and its two sheets, on a phone screen (they are hidden from 1024px up).
 */

import { DashboardPOM } from '../../../src/features/DashboardPOM'
import { loginAsDefaultDeveloper } from '../../../src/session-helpers'

describe('Dashboard Mobile Selectors Validation', { tags: ['@ui-selectors', '@dashboard', '@mobile'], viewportWidth: 375, viewportHeight: 812 }, () => {
  const s = DashboardPOM.create().selectors

  beforeEach(() => {
    loginAsDefaultDeveloper()
    cy.visit('/dashboard')
  })

  it('SEL_DMOB_001: should find the top bar', { tags: '@SEL_DMOB_001' }, () => {
    cy.get(s.mobileTopbarContainer).should('be.visible')
    cy.get(s.mobileTopbarUserProfile).should('be.visible')
    cy.get(s.mobileTopbarThemeToggle).should('be.visible')
  })

  it('SEL_DMOB_002: should go to a page from the bottom navigation', { tags: '@SEL_DMOB_002' }, () => {
    cy.get(s.mobileBottomNavContainer).should('be.visible')
    cy.get(s.mobileBottomNavItem('settings')).should('be.visible').click()
    cy.url().should('include', '/dashboard/settings')
  })

  it('SEL_DMOB_003: should open the "More" sheet', { tags: '@SEL_DMOB_003' }, () => {
    cy.get(s.mobileBottomNavItem('more')).click()
    cy.get(s.mobileMoreSheetContainer).should('be.visible')
    cy.get(s.mobileMoreSheetItem('profile')).should('exist')
    cy.get(s.mobileMoreSheetSuperadminLink).should('exist')
    cy.get(s.mobileMoreSheetTeamSwitcher).should('exist')
    cy.get(s.mobileMoreSheetSignoutButton).should('exist')
  })

  it('SEL_DMOB_004: should open the create sheet and start a task', { tags: '@SEL_DMOB_004' }, () => {
    cy.get(s.mobileBottomNavItem('create')).click()
    cy.get(s.mobileQuickCreateSheetContainer).should('be.visible')
    cy.get(s.mobileQuickCreateSheetItem('tasks')).click()
    cy.url().should('include', '/dashboard/tasks/create')
  })
})
