/**
 * @jest-environment jsdom
 *
 * #674: the invitation page shows the invited role in the language of the page (#649) and a role of the project's own
 * by its key. The page has one way to accept (the automatic one when the signed-in email matches): the manual accept
 * button and its `valid` state were never reachable and are gone.
 */
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'

let mockUser: { email: string } | null = null
const TEXTS: Record<string, string> = { 'roles.viewer': 'lector', inviteSummary: '{roleName}', mismatchDescription: 'mismatch' }

jest.mock('next/navigation', () => ({ useParams: () => ({ token: 'tok' }), useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }))
jest.mock('next-intl', () => ({
  useTranslations: () => Object.assign(
    (key: string) => TEXTS[key] ?? key,
    {
      has: (key: string) => key in TEXTS,
      rich: (key: string, values: Record<string, unknown>) => (key === 'inviteSummary' ? String(values.roleName) : key),
    },
  ),
}))
jest.mock('@nextsparkjs/core/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser, isLoading: false }) }))
jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePath: (path: string) => path }))
jest.mock('@nextsparkjs/core/selectors/teams', () => ({ sel: (path: string) => path }))

import { AcceptInviteView } from '../../../src/routes/_internal/accept-invite-view'

const invitation = (role: string, email = 'a@b.c') =>
  jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { teamName: 'Team', inviterName: 'Ana', role, email } }) })

describe('the invitation page', () => {
  beforeEach(() => { mockUser = null })

  it('shows the role with the text of the page, and a role of the project by its key', async () => {
    global.fetch = invitation('viewer') as never
    const { unmount } = render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getAllByText('lector').length).toBeGreaterThan(0))
    unmount()

    global.fetch = invitation('editor') as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getAllByText('editor').length).toBeGreaterThan(0))
  })

  it('accepts by itself when the signed-in email matches, and never offers a manual button', async () => {
    mockUser = { email: 'A@B.c' }
    const fetchMock = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { teamName: 'Team', inviterName: 'Ana', role: 'viewer', email: 'a@b.c' } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
    global.fetch = fetchMock as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getByText('successTitle')).toBeTruthy())
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/team-invitations/tok/accept')
    expect(screen.queryByText('accept')).toBeNull()
  })

  // #722: the page says it in its own language, not with the API's English text
  it('shows its own text when the invitation cannot be validated', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ success: false, error: 'Internal server error', code: 'INTERNAL_ERROR' }) }) as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getAllByText('errors.validate').length).toBeGreaterThan(0))
    expect(screen.queryByText('Internal server error')).toBeNull()
  })

  it('shows its own text when accepting fails', async () => {
    mockUser = { email: 'a@b.c' }
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { teamName: 'Team', inviterName: 'Ana', role: 'viewer', email: 'a@b.c' } }) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Internal server error', code: 'INTERNAL_ERROR' }) }) as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getAllByText('errors.accept').length).toBeGreaterThan(0))
    expect(screen.queryByText('Internal server error')).toBeNull()
  })

  // #744: a full team and a project without invitations each say why the accept failed
  it.each([
    ['SEAT_LIMIT_REACHED', 'errors.teamFull'],
    ['INVITATIONS_DISABLED', 'errors.invitationsDisabled'],
  ])('says why when the accept is refused with %s', async (code, text) => {
    mockUser = { email: 'a@b.c' }
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { teamName: 'Team', inviterName: 'Ana', role: 'viewer', email: 'a@b.c' } }) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ success: false, error: 'This team has reached its limit of 3 members', code }) }) as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0))
    expect(screen.queryByText('errors.accept')).toBeNull()
  })

  // the accept finds the invitation answered meanwhile: the page reads what it was answered with
  it.each([
    ['INVITATION_ACCEPTED', 'acceptedTitle'], ['INVITATION_DECLINED', 'declinedTitle'], ['INVITATION_EXPIRED', 'expiredTitle'],
  ])('says what an invitation answered meanwhile was answered with (%s)', async (code, title) => {
    mockUser = { email: 'a@b.c' }
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { teamName: 'Team', inviterName: 'Ana', role: 'viewer', email: 'a@b.c' } }) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Invitation is no longer pending', code: 'INVITATION_NOT_PENDING' }) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ success: false, code }) }) as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getByText(title)).toBeTruthy())
    expect(screen.queryByText('errorTitle')).toBeNull()
  })

  const used = (code: string) => jest.fn().mockResolvedValue({ ok: false, json: async () => ({ success: false, error: 'Invitation has already been accepted', code }) })

  it('says an accepted invitation was accepted, and sends a signed-in user to the teams and a signed-out one to sign in', async () => {
    global.fetch = used('INVITATION_ACCEPTED') as never
    const signedOut = render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getByText('acceptedTitle')).toBeTruthy())
    expect(screen.getByText('signIn').closest('a')?.getAttribute('href')).toBe('/login?callbackUrl=%2Fdashboard%2Fsettings%2Fteams')
    expect(screen.queryByText('errorTitle')).toBeNull()
    signedOut.unmount()

    mockUser = { email: 'a@b.c' }
    global.fetch = used('INVITATION_ACCEPTED') as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getByText('acceptedTitle')).toBeTruthy())
    expect(screen.getByText('goToTeams').closest('a')?.getAttribute('href')).toBe('/dashboard/settings/teams')
  })

  it('says a declined invitation was declined, without naming the team or the person', async () => {
    global.fetch = used('INVITATION_DECLINED') as never
    render(<AcceptInviteView />)
    await waitFor(() => expect(screen.getByText('declinedTitle')).toBeTruthy())
    expect(screen.getByText('declinedDescription')).toBeTruthy()
    expect(screen.queryByText('errorTitle')).toBeNull()
  })
})
