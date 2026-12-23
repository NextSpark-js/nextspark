/**
 * Settings Security (#711): the page shows the account's own sessions, and signing one out ends it.
 *
 * - SEL_SECU_001: the page, the login alerts switch and the sessions card are in the DOM.
 * - SEC_SESS_001: two logins of the same user; the second one signs the first one out from the page.
 *
 * The second test has two devices in one browser by keeping the first login's session cookie aside while the cookie jar
 * holds the second login's. Only the session cookie is put back (not the signed cache cookie Better Auth keeps next to
 * it), so the first device is believed or not by what the database says, which is what a device that is read again after
 * the cache window sees.
 */

import { SettingsPOM } from '../../../src/features/SettingsPOM'
import { loginAsDefaultDeveloper } from '../../../src/session-helpers'

const EMAIL = Cypress.env('DEVELOPER_EMAIL') || 'developer@nextspark.dev'
const PASSWORD = Cypress.env('DEVELOPER_PASSWORD') || 'Pandora1234'
const SESSIONS = '/api/v1/users/me/sessions'
const isSessionCookie = (cookie: { name: string }) => /session_token$/.test(cookie.name)

const signIn = () => cy.request({ method: 'POST', url: '/api/auth/sign-in/email', body: { email: EMAIL, password: PASSWORD } }).its('status').should('eq', 200)

describe('Settings Security Selectors Validation', { tags: ['@ui-selectors', '@settings'] }, () => {
  const settings = SettingsPOM.create()

  beforeEach(() => {
    loginAsDefaultDeveloper()
    settings.visitSecurity()
    cy.get(settings.selectors.securityContainer, { timeout: 30000 }).should('be.visible')
  })

  describe('SEL_SECU_001: Security Page Selectors', { tags: '@SEL_SECU_001' }, () => {
    it('should find the login alerts switch', () => {
      cy.get(settings.selectors.securityLoginAlertsToggle).should('exist')
    })

    it('should find the sessions card and this device', () => {
      cy.get(settings.selectors.securitySessionsContainer, { timeout: 15000 }).should('exist')
      cy.get(settings.selectors.securitySessionsList, { timeout: 15000 }).should('exist')
      cy.get('[data-cy^="security-session-current-"]').should('have.length', 1)
    })
  })
})

describe('Settings Security Sessions', { tags: ['@settings', '@security', '@SEC_SESS_001'] }, () => {
  const settings = SettingsPOM.create()

  it('SEC_SESS_001: the second login signs the first one out from the page', () => {
    // Device A
    cy.clearAllCookies()
    signIn()
    cy.getCookies().then(cookies => {
      const cookie = cookies.find(isSessionCookie)
      expect(cookie, 'the session cookie of device A').to.exist
      cy.wrap(cookie).as('deviceA')
    })
    cy.request(SESSIONS).then(({ body }) => {
      const current = body.data.sessions.filter((session: { current: boolean }) => session.current)
      expect(current, 'the one session flagged current').to.have.length(1)
      expect(JSON.stringify(body), 'the list carries no session token').not.to.match(/"token"/)
      cy.wrap(current[0].id).as('deviceAId')
    })

    // Device B: its own cookie jar, and the page lists A
    cy.clearAllCookies()
    signIn()
    settings.visitSecurity()
    cy.get('@deviceAId').then(id => {
      cy.get(settings.selectors.securitySessionRevokeButton(String(id)), { timeout: 30000 }).should('be.visible').click()
    })
    cy.get(settings.selectors.securitySessionsConfirm).click()
    cy.get('@deviceAId').then(id => {
      cy.get(settings.selectors.securitySessionRow(String(id))).should('not.exist')
    })

    // Device A again: only its session cookie
    cy.clearAllCookies()
    cy.get('@deviceA').then(cookie => {
      const { name, value } = cookie as unknown as { name: string; value: string }
      // A __Secure- cookie (a production build) can only be set with `secure`; in dev the cookie has no prefix
      cy.setCookie(name, value, { secure: name.startsWith('__Secure-') })
    })
    cy.request('/api/auth/get-session').its('body').should('eq', null)
    cy.request({ url: SESSIONS, failOnStatusCode: false }).its('status').should('eq', 401)
  })

  it('SEC_SESS_001: the list is refused to an API key and Better Auth\'s own list is not served', () => {
    cy.clearAllCookies()
    signIn()
    cy.request({ url: '/api/auth/list-sessions', failOnStatusCode: false }).its('status').should('eq', 404)
    // A valid key with the widest scope, made by the signed-in developer
    cy.request({ method: 'POST', url: '/api/v1/api-keys', body: { name: 'sec-sess-001', scopes: ['*'] } }).then(({ body }) => {
      const { id, key } = body.data
      // The session cookie wins over the header, so clear it: the request is the key's alone.
      // The statuses are kept and checked after the key is deleted: an assertion that fails first must not leave an active key behind (#732)
      const statuses: number[] = []
      cy.clearAllCookies()
      cy.request({ url: SESSIONS, headers: { 'x-api-key': 'nsk_invalid' }, failOnStatusCode: false }).then(({ status }) => statuses.push(status))
      cy.request({ url: SESSIONS, headers: { 'x-api-key': key }, failOnStatusCode: false }).then(({ status }) => statuses.push(status))
      signIn()
      cy.request({ method: 'DELETE', url: `/api/v1/api-keys/${id}` }).its('status').should('eq', 200).then(() => {
        expect(statuses[0], 'an invalid key').to.be.oneOf([401, 403])
        expect(statuses[1], 'a valid key').to.eq(403)
      })
    })
  })
})
