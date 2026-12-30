/**
 * UI Selectors Validation: Authentication
 *
 * This test validates that authentication component selectors exist in the DOM.
 * This is a lightweight test that ONLY checks selector presence, not functionality.
 *
 * Purpose:
 * - Validate AuthPOM selectors work correctly
 * - Ensure all auth.* selectors from CORE_SELECTORS are implemented
 * - Run as Phase 12 sub-gate before functional tests
 *
 * Scope:
 * - Navigate to auth pages (NO login required - public pages)
 * - Assert elements exist in DOM (no form submissions)
 * - Fast execution (< 30 seconds per describe block)
 *
 * Test IDs:
 * - SEL_AUTH_001: Login Card Structure
 * - SEL_AUTH_002: Login Form Inputs
 * - SEL_AUTH_003: Signup Form
 * - SEL_AUTH_004: Forgot Password
 * - SEL_AUTH_005: DevKeyring
 * - SEL_AUTH_006: Reset Password
 * - SEL_AUTH_007: Verify Email
 */

import { APP_CONFIG_OVERRIDES } from '../../../../../config/app.config'
import { AuthPOM } from '../../../src/core/AuthPOM'

// `domain-restricted` offers only Google: no email form, no link to sign up. Its own screen is tested in registration-control
const emailHidden = APP_CONFIG_OVERRIDES.auth.registration.mode as string === 'domain-restricted'
const itWithEmail = emailHidden ? it.skip : it
const describeWithEmail = (emailHidden ? describe.skip : describe) as typeof describe
// The keyring exists only in development
const describeKeyring = (String(Cypress.env('PRODUCTION_BUILD')) === 'true' ? describe.skip : describe) as typeof describe

// Google's button is there only when the server validated its credentials
function skipWithoutGoogle(this: Mocha.Context) {
  cy.request('/api/auth/readiness').its('body.availableMethods').then((methods: string[]) => {
    if (!methods.includes('google')) this.skip()
  })
}

describe('Auth Selectors Validation', { tags: ['@ui-selectors', '@auth'] }, () => {
  const auth = AuthPOM.create()

  // ============================================
  // SEL_AUTH_001: LOGIN CARD STRUCTURE
  // ============================================
  describe('SEL_AUTH_001: Login Card Structure', { tags: '@SEL_AUTH_001' }, () => {
    beforeEach(() => {
      auth.visitLogin()
      cy.get(auth.selectors.loginCard, { timeout: 10000 }).should('be.visible')
    })

    it('should find login card', () => {
      cy.get(auth.selectors.loginCard).should('exist')
    })

    it('should find login header', () => {
      cy.get(auth.selectors.loginHeader).should('exist')
    })

    itWithEmail('should find login footer', () => {
      cy.get(auth.selectors.loginFooter).should('exist')
    })

    itWithEmail('should find signup link', () => {
      cy.get(auth.selectors.loginSignupLink).should('exist')
    })

    it('should find Google signin button', function () {
      skipWithoutGoogle.call(this)
      cy.get(auth.selectors.loginGoogle).should('exist')
    })

    itWithEmail('should find show email button', () => {
      cy.get(auth.selectors.loginShowEmail).should('exist')
    })

    it('should find invite banner when the link comes from an invitation', () => {
      cy.visit('/login?fromInvite=true&email=invited%40example.com')
      cy.get(auth.selectors.loginInviteBanner).should('exist')
    })
  })

  // ============================================
  // SEL_AUTH_002: LOGIN FORM INPUTS
  // ============================================
  describeWithEmail('SEL_AUTH_002: Login Form Inputs', { tags: '@SEL_AUTH_002' }, () => {
    beforeEach(() => {
      auth.visitLogin()
      cy.get(auth.selectors.loginCard, { timeout: 10000 }).should('be.visible')
      cy.get(auth.selectors.loginShowEmail).click()
      cy.get(auth.selectors.loginForm, { timeout: 5000 }).should('be.visible')
    })

    it('should find login form', () => {
      cy.get(auth.selectors.loginForm).should('exist')
    })

    it('should find login options', () => {
      cy.get(auth.selectors.loginOptions).should('exist')
    })

    it('should find email input', () => {
      cy.get(auth.selectors.loginEmail).should('exist')
    })

    it('should find password input', () => {
      cy.get(auth.selectors.loginPassword).should('exist')
    })

    it('should find submit button', () => {
      cy.get(auth.selectors.loginSubmit).should('exist')
    })

    it('should find forgot password link', () => {
      cy.get(auth.selectors.loginForgotPassword).should('exist')
    })

    it('should find hide email button', () => {
      cy.get(auth.selectors.loginHideEmail).should('exist')
    })

    it('should find remember checkbox', () => {
      cy.get(auth.selectors.loginRememberCheckbox).should('exist')
    })

    it('should find email error when validation fails', () => {
      cy.get(auth.selectors.loginSubmit).click()
      cy.get(auth.selectors.loginEmailError).should('exist')
    })

    it('should find password error when validation fails', () => {
      cy.get(auth.selectors.loginEmail).type('test@example.com')
      cy.get(auth.selectors.loginSubmit).click()
      cy.get(auth.selectors.loginPasswordError).should('exist')
    })

    it('should find error alert after failed login', () => {
      cy.get(auth.selectors.loginEmail).type('nonexistent@example.com')
      cy.get(auth.selectors.loginPassword).type('wrongpassword')
      cy.get(auth.selectors.loginSubmit).click()
      cy.get(auth.selectors.loginError, { timeout: 10000 }).should('exist')
    })
  })

  // ============================================
  // SEL_AUTH_003: SIGNUP FORM
  // ============================================
  describeWithEmail('SEL_AUTH_003: Signup Form', { tags: '@SEL_AUTH_003' }, () => {
    beforeEach(() => {
      auth.visitSignup()
      auth.waitForSignupForm()
    })

    it('should find signup form', () => {
      cy.get(auth.selectors.signupForm).should('exist')
    })

    it('should find first name input', () => {
      cy.get(auth.selectors.signupFirstName).should('exist')
    })

    it('should find last name input', () => {
      cy.get(auth.selectors.signupLastName).should('exist')
    })

    it('should find email input', () => {
      cy.get(auth.selectors.signupEmail).should('exist')
    })

    it('should find password input', () => {
      cy.get(auth.selectors.signupPassword).should('exist')
    })

    it('should find confirm password input', () => {
      cy.get(auth.selectors.signupConfirmPassword).should('exist')
    })

    it('should find submit button', () => {
      cy.get(auth.selectors.signupSubmit).should('exist')
    })

    it('should find Google signup button', function () {
      skipWithoutGoogle.call(this)
      cy.get(auth.selectors.signupGoogle).should('exist')
    })

    it('should find login link', () => {
      cy.get(auth.selectors.signupLoginLink).should('exist')
    })

    it('should find invite banner when the link comes from an invitation', () => {
      cy.visit('/signup?fromInvite=true&email=invited%40example.com&inviteToken=not-a-real-token')
      cy.get(auth.selectors.signupInviteBanner).should('exist')
    })

    // A sign-up for an email that has an account answers like a new one ("check your email"), so no real input gives
    // this error without depending on the server's state: the server's refusal is stubbed
    it('should find error message when the sign-up is refused', () => {
      cy.intercept('POST', '/api/auth/sign-up/email', { statusCode: 400, body: { message: 'Sign-up refused' } })
      cy.get(auth.selectors.signupFirstName).type('Test')
      cy.get(auth.selectors.signupLastName).type('User')
      cy.get(auth.selectors.signupEmail).type('sign-up-refused@example.com')
      cy.get(auth.selectors.signupPassword).type('Test1234!')
      cy.get(auth.selectors.signupConfirmPassword).type('Test1234!')
      cy.get('[data-cy="signup-terms-checkbox"]').click()
      cy.get(auth.selectors.signupSubmit).click()
      cy.get(auth.selectors.signupError, { timeout: 10000 }).should('exist')
    })
  })

  // ============================================
  // SEL_AUTH_004: FORGOT PASSWORD
  // ============================================
  describe('SEL_AUTH_004: Forgot Password', { tags: '@SEL_AUTH_004' }, () => {
    beforeEach(() => {
      auth.visitForgotPassword()
      cy.get(auth.selectors.forgotPasswordForm, { timeout: 10000 }).should('be.visible')
    })

    it('should find forgot password form', () => {
      cy.get(auth.selectors.forgotPasswordForm).should('exist')
    })

    it('should find email input', () => {
      cy.get(auth.selectors.forgotPasswordEmail).should('exist')
    })

    it('should find submit button', () => {
      cy.get(auth.selectors.forgotPasswordSubmit).should('exist')
    })

    it('should find back to login link', () => {
      cy.get(auth.selectors.forgotPasswordBack).should('exist')
    })

    it('should find success message with its two buttons once the email is sent', () => {
      cy.intercept('POST', '/api/auth/request-password-reset', { statusCode: 200, body: { status: true } })
      auth.requestPasswordReset('someone@example.com')
      cy.get(auth.selectors.forgotPasswordSuccess).should('be.visible')
      cy.get(auth.selectors.forgotPasswordSuccessBack).should('exist')
      cy.get(auth.selectors.forgotPasswordRetry).should('exist')
    })

    it('should find error message when the server fails', () => {
      cy.intercept('POST', '/api/auth/request-password-reset', { statusCode: 500, body: { message: 'Failed' } })
      auth.requestPasswordReset('someone@example.com')
      cy.get(auth.selectors.forgotPasswordError).should('be.visible')
    })
  })

  // ============================================
  // SEL_AUTH_005: DEVKEYRING
  // ============================================
  describeKeyring('SEL_AUTH_005: DevKeyring', { tags: '@SEL_AUTH_005' }, () => {
    beforeEach(() => {
      auth.visitLogin()
      cy.get(auth.selectors.loginCard, { timeout: 10000 }).should('be.visible')
    })

    it('should find devkeyring container', () => {
      cy.get(auth.selectors.devKeyring).should('exist')
    })

    it('should find devkeyring trigger', () => {
      cy.get(auth.selectors.devKeyringTrigger).should('exist')
    })

    it('should find devkeyring content when opened', () => {
      auth.openDevKeyring()
      cy.get(auth.selectors.devKeyringContent).should('be.visible')
    })

    it('should find devkeyring user options', () => {
      auth.openDevKeyring()
      cy.get(auth.selectors.devKeyringUser(0)).should('exist')
    })
  })

  // ============================================
  // SEL_AUTH_006: RESET PASSWORD
  // ============================================
  describe('SEL_AUTH_006: Reset Password', { tags: '@SEL_AUTH_006' }, () => {
    it('should find the form, and its error when the link is not valid', () => {
      cy.visit('/reset-password?token=not-a-real-token')
      cy.get(auth.selectors.resetPasswordForm).should('exist')
      auth.resetPassword('NewPassword123!')
      cy.get(auth.selectors.resetPasswordError).should('be.visible')
    })
  })

  // ============================================
  // SEL_AUTH_007: VERIFY EMAIL
  // ============================================
  describe('SEL_AUTH_007: Verify Email', { tags: '@SEL_AUTH_007' }, () => {
    it('should find container and error when the link is not valid', () => {
      cy.visit('/verify-email?token=not-a-real-token')
      cy.get(auth.selectors.verifyEmailContainer).should('exist')
      cy.get(auth.selectors.verifyEmailError).should('exist')
    })
  })
})
