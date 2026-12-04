/**
 * Authentication Configuration Prompts (Step 8)
 *
 * Collects registration mode and the authentication methods.
 * Registration mode controls how new users can sign up.
 */

import { checkbox, input, select } from '@inquirer/prompts'
import { showSection, showInfo } from '../banner.js'
import type { WizardConfig, AuthConfig, WizardMode, RegistrationMode } from '../types.js'

/**
 * Registration mode options
 */
const REGISTRATION_MODE_OPTIONS = [
  {
    name: 'Open (anyone can register)',
    value: 'open' as RegistrationMode,
    description: 'Signup open to everyone with the sign-in methods you choose',
  },
  {
    name: 'Domain-Restricted (Google OAuth only for specific domains)',
    value: 'domain-restricted' as RegistrationMode,
    description: 'Only Google OAuth for allowed email domains (e.g., @yourcompany.com)',
  },
  {
    name: 'Invitation-Only (registration via invite link)',
    value: 'invitation-only' as RegistrationMode,
    description: 'Users can only register when invited by an existing user',
  },
]

/**
 * Authentication method options. The email code is the default sign-in (#202); each method chosen is one the
 * project's `auth.methods` lists (see `authMethods`).
 */
const AUTH_METHOD_OPTIONS = [
  {
    name: 'Email code (passwordless)',
    value: 'emailOtp',
    description: 'A one-time code sent by email, no password',
    checked: true,
  },
  {
    name: 'Email & Password',
    value: 'emailPassword',
    description: 'Traditional email and password authentication, with sign-up and password reset',
    checked: false,
  },
  {
    name: 'Google OAuth',
    value: 'googleOAuth',
    description: 'Sign in with Google accounts',
    checked: false,
  },
]

/**
 * Get default auth configuration
 */
export function getDefaultAuthConfig(): AuthConfig {
  return {
    registrationMode: 'open',
    emailOtp: true,
    emailPassword: false,
    googleOAuth: false,
    emailVerification: true,
  }
}

/**
 * Run authentication configuration prompts
 */
export async function promptAuthConfig(
  _mode: WizardMode = 'interactive',
  totalSteps: number = 8
): Promise<Pick<WizardConfig, 'auth'>> {
  showSection('Authentication', 8, totalSteps)

  showInfo('Configure how users will authenticate to your application.')
  console.log('')

  // Select registration mode
  const registrationMode = await select({
    message: 'How should new users register?',
    choices: REGISTRATION_MODE_OPTIONS,
    default: 'open',
  })

  console.log('')

  // Determine auth methods based on registration mode
  let emailOtp = true
  let emailPassword = false
  let googleOAuth = false

  let allowedDomains: string[] | undefined

  if (registrationMode === 'domain-restricted') {
    // Domain-restricted requires Google OAuth, email login is hidden
    googleOAuth = true
    emailOtp = false
    emailPassword = false
    showInfo('Domain-restricted mode: Google OAuth enabled, email login hidden on login page.')
    console.log('')

    const domainsInput = await input({
      message: 'Allowed email domains (comma-separated, e.g. yourcompany.com, partner.org):',
      validate: (value) => {
        if (!value.trim()) return 'At least one domain is required for domain-restricted mode'
        const domains = value.split(',').map((d) => d.trim()).filter(Boolean)
        const invalid = domains.find((d) => !d.includes('.'))
        if (invalid) return `Invalid domain: "${invalid}" (must contain a dot)`
        return true
      },
    })

    allowedDomains = domainsInput.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean)
    console.log('')
  } else {
    // Open or invitation-only: let user choose methods
    const selectedMethods = await checkbox({
      message: 'Which authentication methods do you want to enable?',
      choices: AUTH_METHOD_OPTIONS,
      validate: (chosen) => chosen.length > 0 || 'Choose at least one way to sign in',
    })

    emailOtp = selectedMethods.includes('emailOtp')
    emailPassword = selectedMethods.includes('emailPassword')
    googleOAuth = selectedMethods.includes('googleOAuth')
  }

  // Core always requires a verified email for password sign-in, so there is nothing to ask about it
  const auth: AuthConfig = {
    registrationMode,
    emailOtp,
    emailPassword,
    googleOAuth,
    emailVerification: true,
    allowedDomains,
  }

  return { auth }
}
