/** @jest-environment jsdom */
import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react'

const readiness: {
  state: 'loading' | 'ready' | 'unavailable' | 'error'
  availableMethods: string[]
  capabilities: { invitationSignup: boolean; invitationPasswordSignup: boolean; passwordRecovery: boolean }
} = {
  state: 'loading',
  availableMethods: [],
  capabilities: { invitationSignup: false, invitationPasswordSignup: false, passwordRecovery: false },
}
const mockSearch = { value: '' }
const mockPush = jest.fn()

jest.mock('@/core/hooks/useAuthReadiness', () => ({ useAuthReadiness: () => readiness }))
const mockSocialSignIn = jest.fn(async () => {})
const mockSignIn = jest.fn<(...args: any[]) => Promise<unknown>>()
const mockSignUp = jest.fn<(...args: any[]) => Promise<unknown>>()
jest.mock('@/core/hooks/useAuth', () => ({
  useAuthActions: () => ({ signIn: mockSignIn, signUp: mockSignUp, socialSignIn: mockSocialSignIn, resendVerificationEmail: jest.fn() }),
}))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => new URLSearchParams(mockSearch.value),
}))
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, options?: Record<string, unknown>) =>
    typeof options?.defaultValue === 'string' ? options.defaultValue : key,
}))
jest.mock('@/core/lib/selectors/auth-sel', () => ({ sel: (path: string) => path }))
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }))

import { toast } from 'sonner'
import { SignupForm } from '@/core/components/auth/forms/SignupForm'

const byCy = (path: string) => document.querySelector(`[data-cy="${path}"]`) as HTMLElement | null

describe('SignupForm runtime readiness', () => {
  beforeEach(() => {
    readiness.state = 'loading'
    readiness.availableMethods = []
    readiness.capabilities = { invitationSignup: false, invitationPasswordSignup: false, passwordRecovery: false }
    mockSearch.value = ''
    mockPush.mockClear()
    jest.mocked(toast.success).mockClear()
  })

  test('does not offer signup actions while readiness is loading', () => {
    render(<SignupForm />)

    expect(byCy('auth.signup.readinessLoading')).toBeInTheDocument()
    expect(byCy('auth.signup.submitButton')).not.toBeInTheDocument()
    expect(byCy('auth.signup.googleButton')).not.toBeInTheDocument()
  })

  test('offers only Google when email/password is unavailable', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['google']
    render(<SignupForm />)

    expect(byCy('auth.signup.googleButton')).toBeInTheDocument()
    expect(byCy('auth.signup.submitButton')).not.toBeInTheDocument()
  })

  // #279: a button for each ready built-in provider, none for one that is not ready
  test('offers GitHub, Microsoft and Apple only when the server reports them ready', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-password', 'apple', 'github']
    render(<SignupForm />)

    expect(byCy('auth.signup.submitButton')).toBeInTheDocument()
    expect(byCy('auth.signup.appleButton')).toHaveTextContent('signup.form.continueWithApple')
    expect(byCy('auth.signup.githubButton')).toHaveTextContent('signup.form.continueWithGitHub')
    expect(byCy('auth.signup.microsoftButton')).not.toBeInTheDocument()
    expect(byCy('auth.signup.googleButton')).not.toBeInTheDocument()

    fireEvent.click(byCy('auth.signup.githubButton')!)
    expect(mockSocialSignIn).toHaveBeenCalledWith('github', undefined)
  })

  test('the Google button has its own text and starts the Google sign-in', async () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['google']
    // the server's own text is English: the form says its translated one
    mockSocialSignIn.mockRejectedValueOnce(new Error('Internal Server Error'))
    render(<SignupForm />)

    expect(byCy('auth.signup.googleButton')).toHaveTextContent('signup.form.continueWithGoogle')
    fireEvent.click(byCy('auth.signup.googleButton')!)
    expect(mockSocialSignIn).toHaveBeenCalledWith('google', undefined)
    await waitFor(() => expect(byCy('auth.signup.error')).toHaveTextContent('login.messages.socialSignInFailed'))
    expect(byCy('auth.signup.error')).not.toHaveTextContent('Internal Server Error')
    expect(byCy('auth.signup.error')).toHaveAttribute('role', 'alert')
    expect(document.querySelectorAll('[data-cy="auth.signup.error"]')).toHaveLength(1)
    expect(byCy('auth.signup.googleButton')).toBeEnabled()
  })

  test('another provider failing says the same failure text as the login page, not the raw error', async () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['github']
    mockSocialSignIn.mockRejectedValueOnce(new Error('Failed to fetch'))
    render(<SignupForm />)
    fireEvent.click(byCy('auth.signup.githubButton')!)

    await waitFor(() => expect(byCy('auth.signup.error')).toHaveTextContent('login.messages.socialSignInFailed'))
    expect(byCy('auth.signup.error')).not.toHaveTextContent('Failed to fetch')
  })

  test('a 429 on a social sign-up says the rate limit, as the login page does', async () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['google']
    mockSocialSignIn.mockRejectedValueOnce(Object.assign(new Error('Too many requests'), { code: 'RATE_LIMITED' }))
    render(<SignupForm />)
    fireEvent.click(byCy('auth.signup.googleButton')!)

    await waitFor(() => expect(byCy('auth.signup.error')).toHaveTextContent('login.errors.rateLimited'))
  })

  test('the error has room from the button when there is no password form, and from the form when there is', async () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['google']
    mockSocialSignIn.mockRejectedValue(new Error('x'))
    const only = render(<SignupForm />)
    fireEvent.click(byCy('auth.signup.googleButton')!)
    await waitFor(() => expect(byCy('auth.signup.error')).toHaveClass('mb-4'))
    only.unmount()

    readiness.availableMethods = ['email-password', 'google']
    render(<SignupForm />)
    fireEvent.click(byCy('auth.signup.googleButton')!)
    await waitFor(() => expect(byCy('auth.signup.error')).toHaveClass('mt-4'))
  })

  test('a registration-mode code on a social sign-up shows its own text', async () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['google']
    mockSocialSignIn.mockRejectedValueOnce(Object.assign(new Error("This email's domain can't sign in here."), { code: 'DOMAIN_NOT_ALLOWED' }))
    render(<SignupForm />)
    fireEvent.click(byCy('auth.signup.googleButton')!)

    await waitFor(() => expect(byCy('auth.signup.error')).toHaveTextContent('registrationErrors.domainNotAllowed'))
  })

  test('a provider without a known button (one the map enabled) draws nothing', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['discord' as never, 'github']
    render(<SignupForm />)

    expect(byCy('auth.signup.githubButton')).toBeInTheDocument()
    expect(byCy('auth.signup.discordButton')).not.toBeInTheDocument()
  })

  test('a social provider alone is enough to offer sign-up, as Google alone was', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['microsoft']
    render(<SignupForm />)

    expect(byCy('auth.signup.microsoftButton')).toBeInTheDocument()
    expect(byCy('auth.signup.noMethods')).not.toBeInTheDocument()
    expect(byCy('auth.signup.otpOnly')).not.toBeInTheDocument()
  })

  test('shows no methods without broken controls', () => {
    readiness.state = 'unavailable'
    render(<SignupForm />)

    expect(byCy('auth.signup.noMethods')).toBeInTheDocument()
    expect(byCy('auth.signup.submitButton')).not.toBeInTheDocument()
    expect(byCy('auth.signup.googleButton')).not.toBeInTheDocument()
  })

  test('ready with email OTP only explains the OTP path instead of rendering an empty card', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-otp']
    readiness.capabilities = { invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: true }
    render(<SignupForm />)

    expect(byCy('auth.signup.otpOnly')).toHaveTextContent('signup.otpOnly.message')
    const link = byCy('auth.signup.otpLoginLink')
    expect(link).toHaveAttribute('href', '/login')
    expect(link).toHaveTextContent('signup.otpOnly.loginLink')
    expect(byCy('auth.signup.submitButton')).not.toBeInTheDocument()
    expect(byCy('auth.signup.googleButton')).not.toBeInTheDocument()
  })

  test('the OTP link keeps a safe callbackUrl and drops an external one', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-otp']
    mockSearch.value = 'callbackUrl=%2Fdashboard%3Ftab%3D1'
    const { unmount } = render(<SignupForm />)
    expect(byCy('auth.signup.otpLoginLink')).toHaveAttribute(
      'href',
      '/login?callbackUrl=%2Fdashboard%3Ftab%3D1',
    )
    unmount()

    mockSearch.value = 'callbackUrl=https%3A%2F%2Fevil.example'
    render(<SignupForm />)
    expect(byCy('auth.signup.otpLoginLink')).toHaveAttribute('href', '/login')
  })

  test('invitation registration stays usable under the passwordless preset when the backend is enabled', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-otp', 'google']
    readiness.capabilities = { invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: false }
    mockSearch.value = 'inviteToken=tok-123&fromInvite=true&email=invitee%40example.com'
    render(<SignupForm />)

    expect(byCy('auth.signup.submitButton')).toBeInTheDocument()
    expect(byCy('auth.signup.email')).toHaveValue('invitee@example.com')
    expect(byCy('auth.signup.inviteUnavailable')).not.toBeInTheDocument()
    expect(byCy('auth.signup.otpOnly')).not.toBeInTheDocument()
  })

  test('invitation registration does not depend on login methods being ready', () => {
    readiness.state = 'unavailable'
    readiness.availableMethods = []
    readiness.capabilities = { invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: false }
    mockSearch.value = 'inviteToken=tok-123'
    render(<SignupForm />)

    expect(byCy('auth.signup.submitButton')).toBeInTheDocument()
    expect(byCy('auth.signup.noMethods')).not.toBeInTheDocument()
  })

  test('with the password backend off an invitation shows the form without a password field', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-password', 'email-otp']
    readiness.capabilities = { invitationSignup: true, invitationPasswordSignup: false, passwordRecovery: false }
    mockSearch.value = 'inviteToken=tok-123'
    render(<SignupForm />)

    expect(byCy('auth.signup.submitButton')).toBeInTheDocument()
    expect(byCy('auth.signup.email')).toBeInTheDocument()
    expect(byCy('auth.signup.password')).not.toBeInTheDocument()
    expect(byCy('auth.signup.confirmPassword')).not.toBeInTheDocument()
    expect(byCy('auth.signup.inviteUnavailable')).not.toBeInTheDocument()
  })

  test('a server without invitation signup keeps the invitation closed when passwords are off', () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-otp']
    readiness.capabilities = { invitationSignup: false, invitationPasswordSignup: false, passwordRecovery: false }
    mockSearch.value = 'inviteToken=tok-123'
    render(<SignupForm />)

    expect(byCy('auth.signup.inviteUnavailable')).toHaveTextContent('signup.inviteUnavailable')
    expect(byCy('auth.signup.submitButton')).not.toBeInTheDocument()
  })

  test('a password-less invitation sends no password and then opens the code login with the email', async () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-otp', 'google']
    readiness.capabilities = { invitationSignup: true, invitationPasswordSignup: false, passwordRecovery: false }
    mockSearch.value = 'inviteToken=tok-123&fromInvite=true&email=invitee%40example.com'
    const fetchMock = jest.fn(async () => new Response(JSON.stringify({ data: { redirectTo: '/dashboard/settings/teams' } }), { status: 201 }))
    global.fetch = fetchMock as unknown as typeof fetch
    render(<SignupForm />)

    fireEvent.change(byCy('auth.signup.firstName')!, { target: { value: 'Ana' } })
    fireEvent.change(byCy('auth.signup.lastName')!, { target: { value: 'Diaz' } })
    fireEvent.click(byCy('auth.signup.termsCheckbox')!)
    fireEvent.click(byCy('auth.signup.submitButton')!)

    await waitFor(() => expect(mockPush).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/v1/auth/signup-with-invite')
    const body = JSON.parse(init.body as string)
    expect(body).toMatchObject({ email: 'invitee@example.com', firstName: 'Ana', lastName: 'Diaz', inviteToken: 'tok-123' })
    expect(body).not.toHaveProperty('password')
    const target = new URL(mockPush.mock.calls[0][0] as string, 'https://x.test')
    expect(target.pathname).toBe('/login')
    expect(Object.fromEntries(target.searchParams)).toEqual({
      email: 'invitee@example.com',
      fromInvite: 'true',
      callbackUrl: '/dashboard/settings/teams',
    })
  })

  describe('an invitation with a password', () => {
    beforeEach(() => {
      readiness.state = 'ready'
      readiness.availableMethods = ['email-password']
      readiness.capabilities = { invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: false }
      mockSearch.value = 'inviteToken=tok-123&fromInvite=true&email=invitee%40example.com'
      mockSignIn.mockReset()
    })

    function submit(status = 201, body: object | string = { data: { redirectTo: '/dashboard/settings/teams' } }) {
      global.fetch = jest.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch
      render(<SignupForm />)
      fireEvent.change(byCy('auth.signup.firstName')!, { target: { value: 'Ana' } })
      fireEvent.change(byCy('auth.signup.lastName')!, { target: { value: 'Diaz' } })
      fireEvent.change(byCy('auth.signup.password')!, { target: { value: 'NewPassw0rd!xyz' } })
      fireEvent.change(byCy('auth.signup.confirmPassword')!, { target: { value: 'NewPassw0rd!xyz' } })
      fireEvent.click(byCy('auth.signup.termsCheckbox')!)
      fireEvent.click(byCy('auth.signup.submitButton')!)
    }

    test('signs in with the password just typed, goes to redirectTo and stays busy', async () => {
      mockSignIn.mockResolvedValue({ user: { id: 'user-1' } })
      submit()

      await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith({ email: 'invitee@example.com', password: 'NewPassw0rd!xyz', redirectTo: '/dashboard/settings/teams' }))
      await act(async () => {})
      expect(mockPush).not.toHaveBeenCalled()
      // nothing to tell: the sign-in worked
      expect(toast.success).not.toHaveBeenCalled()
      // the page is on its way out: a second click must not send the sign-up again
      expect(byCy('auth.signup.submitButton')).toBeDisabled()
    })

    test.each([
      ['fails', () => mockSignIn.mockRejectedValue(new Error('Too many requests'))],
      ['answers without a session', () => mockSignIn.mockResolvedValue(null)],
    ])('when that sign-in %s, opens /login with the email and says the account exists', async (_label, arrange) => {
      arrange()
      submit()

      await waitFor(() => expect(mockPush).toHaveBeenCalled())
      const target = new URL(mockPush.mock.calls[0][0] as string, 'https://x.test')
      expect(target.pathname).toBe('/login')
      expect(Object.fromEntries(target.searchParams)).toEqual({ email: 'invitee@example.com', fromInvite: 'true', callbackUrl: '/dashboard/settings/teams' })
      expect(toast.success).toHaveBeenCalledWith('signup.messages.inviteSuccess', { description: 'signup.messages.inviteJoinedTeam' })
      expect(byCy('auth.signup.error')).not.toBeInTheDocument()
    })

    test('an answer that is not JSON shows the generic text, not the parser error', async () => {
      submit(502, '<html>Bad Gateway</html>')

      await waitFor(() => expect(byCy('auth.signup.error')).toHaveTextContent('signup.errors.failedToCreate'))
      expect(mockSignIn).not.toHaveBeenCalled()
      expect(byCy('auth.signup.submitButton')).toBeEnabled()
    })

    test('the sign-in link keeps the way back to the invitation', () => {
      mockSearch.value += '&callbackUrl=%2Faccept-invite%2Ftok-123'
      render(<SignupForm />)

      expect(byCy('auth.signup.loginLink')).toHaveAttribute('href', '/login?callbackUrl=%2Faccept-invite%2Ftok-123')
    })

    test.each([
      [409, 'USER_ALREADY_EXISTS', 'signup.errors.userAlreadyExists'],
      [403, 'EMAIL_MISMATCH', 'signup.errors.emailMismatch'],
      [410, 'INVITATION_EXPIRED', 'signup.errors.invitationExpired'],
      [404, 'INVITATION_NOT_FOUND', 'signup.errors.invitationNotFound'],
      [403, 'SEAT_LIMIT_REACHED', 'signup.errors.teamFull'],
      [403, 'INVITATIONS_DISABLED', 'signup.errors.invitationsDisabled'],
      [429, 'RATE_LIMIT_EXCEEDED', 'login.errors.rateLimited'],
      [500, undefined, 'signup.errors.failedToCreate'],
      [403, 'DOMAIN_NOT_ALLOWED', 'registrationErrors.domainNotAllowed'],
    ])('a %s %s answer shows its own text and does not sign in', async (status, code, key) => {
      submit(status, { code })

      await waitFor(() => expect(byCy('auth.signup.error')).toHaveTextContent(key))
      expect(mockSignIn).not.toHaveBeenCalled()
      expect(byCy('auth.signup.submitButton')).toBeEnabled()
    })
  })

  test('an invitation with no capability and no method stays closed', () => {
    readiness.state = 'unavailable'
    readiness.availableMethods = []
    mockSearch.value = 'inviteToken=tok-123'
    render(<SignupForm />)

    expect(byCy('auth.signup.noMethods')).toBeInTheDocument()
    expect(byCy('auth.signup.submitButton')).not.toBeInTheDocument()
  })

  test.each(['loading', 'error'] as const)('an invitation fails closed while readiness is %s', (state) => {
    readiness.state = state
    readiness.capabilities = { invitationSignup: true, invitationPasswordSignup: true, passwordRecovery: true }
    mockSearch.value = 'inviteToken=tok-123'
    render(<SignupForm />)

    expect(byCy(state === 'loading' ? 'auth.signup.readinessLoading' : 'auth.signup.readinessError')).toBeInTheDocument()
    expect(byCy('auth.signup.submitButton')).not.toBeInTheDocument()
  })

  // #722: Better Auth answers in English; the form says an existing account in its own language
  test('a "User already exists" answer shows the text of the form for an existing account', async () => {
    readiness.state = 'ready'
    readiness.availableMethods = ['email-password']
    mockSignUp.mockRejectedValue(new Error('User already exists.'))
    render(<SignupForm />)

    fireEvent.change(byCy('auth.signup.firstName')!, { target: { value: 'Ana' } })
    fireEvent.change(byCy('auth.signup.lastName')!, { target: { value: 'Diaz' } })
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: 'ana@example.com' } })
    fireEvent.change(byCy('auth.signup.password')!, { target: { value: 'NewPassw0rd!xyz' } })
    fireEvent.change(byCy('auth.signup.confirmPassword')!, { target: { value: 'NewPassw0rd!xyz' } })
    fireEvent.click(byCy('auth.signup.termsCheckbox')!)
    fireEvent.click(byCy('auth.signup.submitButton')!)

    await waitFor(() => expect(byCy('auth.signup.error')).toHaveTextContent('signup.errors.userAlreadyExists'))
    expect(byCy('auth.signup.error')).not.toHaveTextContent('User already exists')
  })
})
