/**
 * @jest-environment jsdom
 *
 * A registration-policy code from the auth API (DOMAIN_NOT_ALLOWED: a sign-in
 * from a domain outside allowedDomains) shows its own translated message on
 * the login form and on the auth error page, not a generic error.
 */
import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals'
import { render, fireEvent, waitFor } from '@testing-library/react'

const mockSignIn = jest.fn<(...args: any[]) => Promise<any>>()
const mockGoogleSignIn = jest.fn<(...args: any[]) => Promise<any>>()
const mockSendOtp = jest.fn<(...args: any[]) => Promise<any>>()
const mockSignInWithOtp = jest.fn<(...args: any[]) => Promise<any>>()

const mockAuthHook = () => ({
    signIn: mockSignIn,
    googleSignIn: mockGoogleSignIn,
    sendOtp: mockSendOtp,
    signInWithOtp: mockSignInWithOtp,
    user: null,
    session: null,
    isLoading: false,
  })

jest.mock('@/core/hooks/useAuth', () => ({
  useAuth: () => mockAuthHook(),
  useAuthActions: () => mockAuthHook(),
}))

jest.mock('@/core/hooks/useLastAuthMethod', () => ({
  useLastAuthMethod: () => ({ lastMethod: null, saveAuthMethod: jest.fn(), clearAuthMethod: jest.fn(), isReady: true }),
}))

jest.mock('@/core/hooks/useAuthReadiness', () => ({
  useAuthReadiness: () => ({ state: 'ready', availableMethods: mockConfig.PUBLIC_AUTH_CONFIG.methods }),
}))

const mockSearch = { value: '' }
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockSearch.value),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, options?: Record<string, unknown>) => {
    if (options && typeof options.email === 'string') return `${key}:${options.email}`
    if (options && typeof options.minutes === 'number') return `${key}:${options.minutes}`
    if (options && typeof options.time === 'string') return `${key}:${options.time}`
    return key
  },
}))


jest.mock('@/core/components/auth/DevKeyring', () => ({
  DevKeyring: ({ config }: { config: { enabled: boolean } }) =>
    config.enabled ? <div data-testid="dev-keyring" /> : null,
}))

// Selector helper: pass the path through so assertions can target data-cy by path
jest.mock('@/core/lib/selectors/auth-sel', () => ({
  sel: (path: string) => path,
}))

// Mutable auth config — each test sets the preset it needs before rendering
const mockConfig: { PUBLIC_AUTH_CONFIG: any; DEV_KEYRING_CONFIG: any } = {
  PUBLIC_AUTH_CONFIG: {
    registration: { mode: 'open' },
    providers: { google: { enabled: true } },
    methods: ['email-otp', 'google'],
    otp: { expiresIn: 300, otpLength: 6 },
  },
  DEV_KEYRING_CONFIG: undefined,
}
jest.mock('@/core/lib/config/public-config-client', () => ({
  get PUBLIC_AUTH_CONFIG() {
    return mockConfig.PUBLIC_AUTH_CONFIG
  },
}))
jest.mock('@nextsparkjs/registries/dev-keyring.client', () => ({
  get DEV_KEYRING_CONFIG() {
    return mockConfig.DEV_KEYRING_CONFIG
  },
}))

const nodeEnvBeforeLoginFormImport = process.env.NODE_ENV
process.env.NODE_ENV = 'development'
const { LoginForm } = require('@/core/components/auth/forms/LoginForm')
const { AuthErrorPage } = require('@/core/components/auth/pages/AuthErrorPage')
process.env.NODE_ENV = nodeEnvBeforeLoginFormImport

const byCy = (path: string) => document.querySelector(`[data-cy="${path}"]`) as HTMLElement | null
const authError = (code?: string) =>
  Object.assign(new Error("This email's domain can't sign in here. Use your organization's email."), { code })

async function requestCode(email: string) {
  render(<LoginForm />)
  fireEvent.click(byCy('auth.login.showEmail')!)
  fireEvent.change(byCy('auth.login.otpEmailInput')!, { target: { value: email } })
  fireEvent.click(byCy('auth.login.otpSend')!)
}

describe('LoginForm — registration-policy codes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSendOtp.mockResolvedValue({ success: true })
  })

  test('sending a code: DOMAIN_NOT_ALLOWED shows the translated domain message', async () => {
    mockSendOtp.mockRejectedValue(authError('DOMAIN_NOT_ALLOWED'))
    await requestCode('someone@other.example')

    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('registrationErrors.domainNotAllowed'))
    expect(byCy('auth.login.otpCodeInput')).not.toBeInTheDocument()
  })

  test('verifying a code: DOMAIN_NOT_ALLOWED shows the translated domain message', async () => {
    mockSignInWithOtp.mockRejectedValue(authError('DOMAIN_NOT_ALLOWED'))
    await requestCode('someone@other.example')
    await waitFor(() => expect(byCy('auth.login.otpCodeInput')).toBeInTheDocument())
    fireEvent.change(byCy('auth.login.otpCodeInput')!, { target: { value: '123456' } })
    fireEvent.click(byCy('auth.login.otpSubmit')!)

    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('registrationErrors.domainNotAllowed'))
  })

  test('SIGNUP_RESTRICTED has its own message too', async () => {
    mockSendOtp.mockRejectedValue(authError('SIGNUP_RESTRICTED'))
    await requestCode('someone@other.example')

    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('registrationErrors.signupRestricted'))
  })

  test('sending a code: EMAIL_SEND_FAILED shows the translated could-not-send message and stays on the email step', async () => {
    mockSendOtp.mockRejectedValue(Object.assign(new Error('The email could not be sent. Try again later.'), { code: 'EMAIL_SEND_FAILED' }))
    await requestCode('someone@nextspark.dev')

    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('emailErrors.sendFailed'))
    expect(byCy('auth.login.errorAlert')).not.toHaveTextContent('could not be sent')
    expect(byCy('auth.login.otpCodeInput')).not.toBeInTheDocument()
  })

  test('a 429 shows the wait in minutes, on the code request and on the code check', async () => {
    mockSendOtp.mockRejectedValueOnce(Object.assign(new Error('Too many requests'), { code: 'RATE_LIMITED', retryAfter: 61 }))
    await requestCode('someone@nextspark.dev')
    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('login.errors.rateLimitedWait:2'))
    expect(byCy('auth.login.otpCodeInput')).not.toBeInTheDocument()
  })

  test('a 429 while verifying the code shows the wait too', async () => {
    mockSignInWithOtp.mockRejectedValue(Object.assign(new Error('Too many requests'), { code: 'RATE_LIMITED', retryAfter: 900 }))
    await requestCode('someone@nextspark.dev')
    await waitFor(() => expect(byCy('auth.login.otpCodeInput')).toBeInTheDocument())
    fireEvent.change(byCy('auth.login.otpCodeInput')!, { target: { value: '123456' } })
    fireEvent.click(byCy('auth.login.otpSubmit')!)
    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('login.errors.rateLimitedWait:15'))
  })

  test('an error without a code keeps the existing handling', async () => {
    mockSignInWithOtp.mockRejectedValue(new Error('Invalid OTP'))
    await requestCode('someone@nextspark.dev')
    await waitFor(() => expect(byCy('auth.login.otpCodeInput')).toBeInTheDocument())
    fireEvent.change(byCy('auth.login.otpCodeInput')!, { target: { value: '123456' } })
    fireEvent.click(byCy('auth.login.otpSubmit')!)

    // The message of the catalog's key (next-intl has no defaultValue)
    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('login.errors.otpInvalid'))
    expect(byCy('auth.login.errorAlert')).not.toHaveTextContent('registrationErrors')
  })
})

describe('AuthErrorPage — OAuth redirect with ?error=DOMAIN_NOT_ALLOWED', () => {
  test('shows the domain message instead of the generic one', () => {
    mockSearch.value = 'error=DOMAIN_NOT_ALLOWED'
    render(<AuthErrorPage />)
    expect(byCy('auth-error-title')).toHaveTextContent('unable_to_create.title')
    expect(byCy('auth-error-page')).toHaveTextContent('registrationErrors.domainNotAllowed')
  })

  test('an unknown error stays generic', () => {
    mockSearch.value = 'error=something_else'
    render(<AuthErrorPage />)
    expect(byCy('auth-error-title')).toHaveTextContent('generic.title')
    expect(byCy('auth-error-page')).toHaveTextContent('generic.description')
  })
})

describe('LoginForm — a social sign-in error shows with any mix of methods', () => {
  const methodsBefore = mockConfig.PUBLIC_AUTH_CONFIG.methods
  beforeEach(() => { jest.clearAllMocks(); mockGoogleSignIn.mockRejectedValue(authError('SOCIAL_FAILED')) })
  afterEach(() => { mockConfig.PUBLIC_AUTH_CONFIG.methods = methodsBefore })
  const alerts = () => document.querySelectorAll('[data-cy="auth.login.errorAlert"]')

  test('with Google as the only method (no email form), the failure shows once, as an alert', async () => {
    mockConfig.PUBLIC_AUTH_CONFIG.methods = ['google']
    render(<LoginForm />)
    fireEvent.click(byCy('auth.login.googleSignin')!)

    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveAttribute('role', 'alert'))
    expect(byCy('auth.login.errorAlert')).toHaveTextContent('login.messages.socialSignInFailed')
    expect(alerts()).toHaveLength(1)
  })

  test('a refusal with no code the form knows says the same text as the sign-up page, not "server error" or "no account"', async () => {
    mockConfig.PUBLIC_AUTH_CONFIG.methods = ['google']
    for (const message of ['Internal Server Error', 'Provider not found']) {
      mockGoogleSignIn.mockRejectedValueOnce(new Error(message))
      const { unmount } = render(<LoginForm />)
      fireEvent.click(byCy('auth.login.googleSignin')!)
      await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('login.messages.socialSignInFailed'))
      unmount()
    }
  })

  test('a 429 with no time to wait on a social sign-in says the rate limit, not the generic text', async () => {
    mockConfig.PUBLIC_AUTH_CONFIG.methods = ['google']
    mockGoogleSignIn.mockRejectedValueOnce(Object.assign(new Error('Too many requests'), { code: 'RATE_LIMITED' }))
    render(<LoginForm />)
    fireEvent.click(byCy('auth.login.googleSignin')!)

    await waitFor(() => expect(byCy('auth.login.errorAlert')).toHaveTextContent('login.errors.rateLimited'))
    expect(byCy('auth.login.errorAlert')).not.toHaveTextContent('socialSignInFailed')
  })

  test('with the email form open beside Google, the failure shows once too', async () => {
    render(<LoginForm />)
    fireEvent.click(byCy('auth.login.showEmail')!)
    fireEvent.click(byCy('auth.login.googleSignin')!)

    await waitFor(() => expect(alerts()).toHaveLength(1))
    expect(byCy('auth.login.errorAlert')).toHaveAttribute('role', 'alert')
  })

  test('an error does not follow the user from the buttons to the email form, or back', async () => {
    mockSendOtp.mockRejectedValue(authError('DOMAIN_NOT_ALLOWED'))
    render(<LoginForm />)

    // a Google failure, then the email form: the Google error is gone
    fireEvent.click(byCy('auth.login.googleSignin')!)
    await waitFor(() => expect(alerts()).toHaveLength(1))
    fireEvent.click(byCy('auth.login.showEmail')!)
    expect(alerts()).toHaveLength(0)

    // a failure of the code request, then back to the buttons: the form error is gone
    fireEvent.change(byCy('auth.login.otpEmailInput')!, { target: { value: 'someone@other.example' } })
    fireEvent.click(byCy('auth.login.otpSend')!)
    await waitFor(() => expect(alerts()).toHaveLength(1))
    fireEvent.click(byCy('auth.login.hideEmail')!)
    expect(alerts()).toHaveLength(0)
  })

  test('the password form: its error is gone after going back to the buttons', async () => {
    mockConfig.PUBLIC_AUTH_CONFIG.methods = ['email-password', 'google']
    mockSignIn.mockRejectedValue(new Error('Invalid email or password'))
    render(<LoginForm />)
    fireEvent.click(byCy('auth.login.showEmail')!)
    fireEvent.change(byCy('auth.login.emailInput')!, { target: { value: 'ada@example.com' } })
    fireEvent.change(byCy('auth.login.passwordInput')!, { target: { value: 'Secret123!' } })
    fireEvent.click(byCy('auth.login.submit')!)
    await waitFor(() => expect(alerts()).toHaveLength(1))

    fireEvent.click(byCy('auth.login.hideEmail')!)
    expect(alerts()).toHaveLength(0)
  })

  test('with no email form open, the alert has room above the first button', async () => {
    mockConfig.PUBLIC_AUTH_CONFIG.methods = ['google']
    render(<LoginForm />)
    fireEvent.click(byCy('auth.login.googleSignin')!)

    await waitFor(() => expect(alerts()).toHaveLength(1))
    expect(alerts()[0].parentElement).toHaveClass('mb-4')
  })
})
