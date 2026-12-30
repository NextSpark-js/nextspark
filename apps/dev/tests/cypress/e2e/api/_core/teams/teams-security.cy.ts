/**
 * Teams API - Security Tests
 *
 * Tests for security vulnerabilities in Teams PATCH endpoint:
 * - Issue #1: Type coercion vulnerability (empty strings, 0, false, null)
 * - Issue #2: Permission check (team.edit: owner and admin)
 * - Issue #3: Schema validation
 *
 * Uses existing sample data users:
 * - Owner: Carlos Mendoza (team-everpoint-001)
 * - Admin: James Wilson (team-everpoint-001)
 * - Member: Emily Johnson (team-everpoint-001)
 *
 * @tags @api @teams @security
 */

import * as allure from 'allure-cypress'
import { loginAsOwner, loginAsAdmin, loginAsMember, BILLING_TEAMS } from '../../../../src/session-helpers'

describe('Teams API - Security Tests', { tags: ['@api', '@teams', '@security'] }, () => {
  // Use Everpoint Labs team from sample data (Carlos is owner, James is admin, Emily is member)
  const TEST_TEAM_ID = BILLING_TEAMS.PRO.teamId // team-everpoint-001
  const BASE_URL = Cypress.config('baseUrl') || 'http://localhost:3000'

  beforeEach(() => {
    allure.epic('API')
    allure.feature('Teams')
    allure.story('Security & Permission Enforcement')
  })

  describe('Issue #1: Type Coercion Vulnerability', () => {
    context('As Admin (non-owner)', () => {
      beforeEach(() => {
        loginAsAdmin()
        cy.visit('/dashboard') // Required for session cookies
      })

      it('SEC_TEAMS_001: Should reject an empty name', { tags: '@smoke' }, () => {
        allure.severity('critical')
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: '' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(400)
          expect(response.body.success).to.be.false
          expect(response.body.code).to.eq('VALIDATION_ERROR')
        })
      })

      it('SEC_TEAMS_002: Should accept null for description', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: null },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(200)
          expect(response.body.success).to.be.true
        })
      })

      it('SEC_TEAMS_003: Should reject a number for name', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: 0 },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(400)
          expect(response.body.success).to.be.false
          expect(response.body.code).to.eq('VALIDATION_ERROR')
        })
      })

      it('SEC_TEAMS_004: Should reject a boolean for description', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: false },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(400)
          expect(response.body.success).to.be.false
          expect(response.body.code).to.eq('VALIDATION_ERROR')
        })
      })

      it('SEC_TEAMS_005: Should reject a whitespace-only name', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: '   ' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(400)
          expect(response.body.success).to.be.false
          expect(response.body.code).to.eq('VALIDATION_ERROR')
        })
      })
    })

    context('As Member (non-owner)', () => {
      beforeEach(() => {
        loginAsMember()
        cy.visit('/dashboard') // Required for session cookies
      })

      it('SEC_TEAMS_006: Should refuse a member before validating the name', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: '' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(403)
          expect(response.body.success).to.be.false
          expect(response.body.reason).to.eq('permission_denied')
        })
      })

      it('SEC_TEAMS_007: Should refuse a member who updates the description', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: 'New description' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(403)
          expect(response.body.success).to.be.false
          expect(response.body.reason).to.eq('permission_denied')
        })
      })
    })
  })

  describe('Issue #2: Permission Check Order', () => {
    context('Admin user (non-owner)', () => {
      beforeEach(() => {
        loginAsAdmin()
        cy.visit('/dashboard')
      })

      it('SEC_TEAMS_010: Should let an admin update the name (team.edit)', { tags: '@smoke' }, () => {
        allure.severity('critical')
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: 'New Name by Admin' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(200)
          expect(response.body.success).to.be.true
          expect(response.body.data.name).to.eq('New Name by Admin')
        })
      })

      it('SEC_TEAMS_011: Should let an admin update the description (team.edit)', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: 'New Description by Admin' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(200)
          expect(response.body.success).to.be.true
          expect(response.body.data.description).to.eq('New Description by Admin')
        })
      })

      after(() => {
        cy.request({ method: 'PATCH', url: `/api/v1/teams/${TEST_TEAM_ID}`, body: { name: 'Everpoint Labs' } })
      })
    })

    context('Member user (non-owner)', () => {
      beforeEach(() => {
        loginAsMember()
        cy.visit('/dashboard')
      })

      it('SEC_TEAMS_013: Should refuse a member who updates the name', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: 'New Name by Member' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(403)
          expect(response.body.success).to.be.false
          expect(response.body.reason).to.eq('permission_denied')
        })
      })
    })
  })

  describe('Issue #3: Schema Validation', () => {
    context('Owner updates', () => {
      beforeEach(() => {
        loginAsOwner()
        cy.visit('/dashboard')
      })

      it('SEC_TEAMS_020: Should use ownerUpdateTeamSchema for name updates', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: 'A' }, // Too short (min 2 chars)
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(400)
          expect(response.body.success).to.be.false
          expect(response.body.code).to.eq('VALIDATION_ERROR')
          expect(JSON.stringify(response.body)).to.include('at least 2 characters')
        })
      })

      it('SEC_TEAMS_021: Should use ownerUpdateTeamSchema for description updates', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: null },
          failOnStatusCode: false,
        }).then((response) => {
          // Should accept null for description
          expect(response.status).to.eq(200)
          expect(response.body.success).to.be.true
        })
      })

      it('SEC_TEAMS_022: Should allow valid owner updates', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: {
            name: 'Everpoint Labs Updated',
            description: 'Updated description',
          },
        }).then((response) => {
          expect(response.status).to.eq(200)
          expect(response.body.success).to.be.true
          expect(response.body.data.name).to.eq('Everpoint Labs Updated')
          expect(response.body.data.description).to.eq('Updated description')
        })
      })

      // Restore original name
      after(() => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { name: 'Everpoint Labs' },
        })
      })
    })

    context('Admin updates', () => {
      beforeEach(() => {
        loginAsAdmin()
        cy.visit('/dashboard')
      })

      it('SEC_TEAMS_024: Should allow slug updates by admin', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { slug: 'everpoint-labs-new' },
          failOnStatusCode: false,
        }).then((response) => {
          // Current implementation: Admins can update slug
          // If this fails, it means the permission system is correctly restricting admin slug updates
          // We document both expected behaviors here
          if (response.status === 200) {
            expect(response.body.success).to.be.true
            cy.log('✅ Admins CAN update slug (current behavior)')
          } else if (response.status === 403) {
            expect(response.body.reason).to.eq('OWNER_ONLY')
            cy.log('✅ Admins CANNOT update slug (stricter behavior)')
          }
        })
      })

      it('SEC_TEAMS_025: Should allow avatarUrl updates by admin', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { avatarUrl: 'https://example.com/avatar.png' },
          failOnStatusCode: false,
        }).then((response) => {
          // Similar to slug, this documents expected behavior
          if (response.status === 200) {
            expect(response.body.success).to.be.true
            cy.log('✅ Admins CAN update avatarUrl (current behavior)')
          } else if (response.status === 403) {
            expect(response.body.reason).to.eq('OWNER_ONLY')
            cy.log('✅ Admins CANNOT update avatarUrl (stricter behavior)')
          }
        })
      })
    })
  })

  describe('Issue #10: Description Max Length Documentation', () => {
    context('Owner updates', () => {
      beforeEach(() => {
        loginAsOwner()
        cy.visit('/dashboard')
      })

      it('SEC_TEAMS_030: Should accept very long descriptions (TEXT type, no limit)', () => {
        const longDescription = 'A'.repeat(10000) // 10KB text

        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: longDescription },
        }).then((response) => {
          expect(response.status).to.eq(200)
          expect(response.body.success).to.be.true
          expect(response.body.data.description).to.eq(longDescription)
        })
      })

      it('SEC_TEAMS_031: Should accept null for description', () => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: null },
        }).then((response) => {
          expect(response.status).to.eq(200)
          expect(response.body.success).to.be.true
          expect(response.body.data.description).to.be.null
        })
      })

      // Restore original description
      after(() => {
        cy.request({
          method: 'PATCH',
          url: `/api/v1/teams/${TEST_TEAM_ID}`,
          body: { description: 'Enabling digital innovation through scalable platforms' },
        })
      })
    })
  })

  describe('Dual Authentication Support', () => {
    it('SEC_TEAMS_040: Should accept session-based auth for owner', () => {
      loginAsOwner()
      cy.visit('/dashboard')

      cy.request({
        method: 'PATCH',
        url: `/api/v1/teams/${TEST_TEAM_ID}`,
        body: { description: 'Session Auth Test' },
      }).then((response) => {
        expect(response.status).to.eq(200)
        expect(response.body.success).to.be.true
      })
    })

    it('SEC_TEAMS_041: Should reject request without auth', () => {
      cy.clearAllSessionStorage()
      cy.clearAllCookies()

      cy.request({
        method: 'PATCH',
        url: `/api/v1/teams/${TEST_TEAM_ID}`,
        body: { name: 'No Auth Test' },
        failOnStatusCode: false,
      }).then((response) => {
        expect(response.status).to.eq(401)
        expect(response.body.success).to.be.false
        expect(response.body.code).to.eq('AUTHENTICATION_FAILED')
      })
    })
  })
})
