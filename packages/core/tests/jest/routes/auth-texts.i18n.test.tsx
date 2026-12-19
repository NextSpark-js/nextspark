/**
 * @jest-environment jsdom
 *
 * #401: the metadata of the (auth) pages and the line of the default auth layout come from the core messages, in the
 * language the group renders in: the default locale's unless `i18n.requestLocale.auth` is on (the request's then).
 */
let mockInDefaultLocale = true
const mockGetTranslations = jest.fn()

// The mock reads the real core catalog; a request with no explicit locale is the visitor's, here Spanish
jest.mock('next-intl/server', () => {
  const real = jest.requireActual('../__mocks__/next-intl-server.js') as { getTranslations: (arg: unknown) => unknown }
  return {
    getTranslations: (arg: unknown) => {
      mockGetTranslations(arg)
      return real.getTranslations(typeof arg === 'string' ? { locale: 'es', namespace: arg } : arg)
    },
  }
})
jest.mock('@nextsparkjs/registries/request-locale', () => ({ get AUTH_IN_DEFAULT_LOCALE() { return mockInDefaultLocale } }))
const mockI18n = { defaultLocale: 'fr', supportedLocales: ['fr'] as string[] }
jest.mock('../../../src/lib/config', () => ({ get I18N_CONFIG() { return mockI18n } }))
jest.mock('@nextsparkjs/core/lib/config/public-config-client', () => ({ APP_NAME: 'App', APP_DESCRIPTION: 'Desc' }))
jest.mock('@nextsparkjs/core/components/auth/layouts/AuthWrapper', () => ({
  AuthWrapper: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
jest.mock('@nextsparkjs/core/components/auth/forms/LoginForm', () => ({ LoginForm: () => null }))
jest.mock('@nextsparkjs/core/components/auth/forms/SignupForm', () => ({ SignupForm: () => null }))
jest.mock('@nextsparkjs/core/components/auth/pages/AuthErrorPage', () => ({ AuthErrorPage: () => null }))
jest.mock('@nextsparkjs/core/lib/services', () => ({ TeamService: {} }))
jest.mock('@nextsparkjs/core/providers/group-toaster', () => ({ GroupToaster: () => null }))
jest.mock('@nextsparkjs/core/lib/i18n/client-messages', () => ({ selectMessages: () => ({}) }))

import { render, screen } from '@testing-library/react'
import { generateMetadata as loginMetadata } from '@/core/routes/(auth)/login/page'
import { generateMetadata as signupMetadata } from '@/core/routes/(auth)/signup/page'
import { generateMetadata as errorMetadata } from '@/core/routes/(auth)/auth-error/page'
import { generateMetadata as layoutMetadata } from '@/core/routes/_internal/auth-layout'
import { AuthFooter } from '@/core/routes/_internal/auth-footer'
import fr from '@/core/messages/fr/index'
import es from '@/core/messages/es/index'
import pt from '@/core/messages/pt/index'

beforeEach(() => mockGetTranslations.mockClear())

describe('while the auth group keeps the default locale (the flag off, Cache Components)', () => {
  beforeEach(() => { mockInDefaultLocale = true })

  it('the metadata of /login is in the default locale, asked for by name so nothing reads the request', async () => {
    expect(await loginMetadata()).toEqual({ title: fr.auth.login.title, description: fr.auth.login.description })
    expect(mockGetTranslations).toHaveBeenCalledWith({ locale: 'fr', namespace: 'auth' })
  })

  it('the metadata of the other pages and of the layout is too', async () => {
    expect(await signupMetadata()).toEqual({ title: fr.auth.signup.title, description: fr.auth.signup.description })
    expect(await errorMetadata()).toEqual({ title: fr.auth.error.generic.title, description: fr.auth.error.generic.description })
    const layout = await layoutMetadata()
    expect(layout.description).toBe(fr.auth.metadata.description)
    expect(layout.title).toEqual({ default: `${fr.auth.metadata.title} | App`, template: '%s | App' })
  })

  it('the line under the form is in the default locale', async () => {
    render(await AuthFooter())
    expect(screen.getByText(fr.auth.layout.protected)).toBeTruthy()
    expect(screen.queryByText('Protected with enterprise-grade encryption')).toBeNull()
  })
})

describe("with requestLocale.auth on, or a host that reads the request anyway", () => {
  beforeEach(() => { mockInDefaultLocale = false })

  it("the metadata and the line follow the request's locale", async () => {
    expect(await loginMetadata()).toEqual({ title: es.auth.login.title, description: es.auth.login.description })
    expect(mockGetTranslations).toHaveBeenCalledWith('auth')
    render(await AuthFooter())
    expect(screen.getByText(es.auth.layout.protected)).toBeTruthy()
  })
})

// With two or more languages and the group prerendered in the default one, the footer carries a line per language and CSS
// shows the one that matches <html lang>: the invitation page sets it to the request's language, the rest keep the default's
describe('the footer of a group prerendered in the default locale, with several languages', () => {
  beforeEach(() => { mockInDefaultLocale = true; mockI18n.supportedLocales = ['fr', 'es', 'pt'] })
  afterEach(() => { mockI18n.supportedLocales = ['fr'] })
  const lines = () => [...document.querySelectorAll('[data-auth-footer]')].map(p => [p.getAttribute('lang'), p.textContent])

  it('has one line per language, each in its own', async () => {
    render(await AuthFooter())
    expect(lines()).toEqual([['fr', fr.auth.layout.protected], ['es', es.auth.layout.protected], ['pt', pt.auth.layout.protected]])
  })

  it('shows the default language unless <html lang> is another one of them, and then only that one', async () => {
    render(await AuthFooter())
    const css = document.querySelector('style')!.textContent!
    // by class, not by the <style>: a CSP without 'unsafe-inline' drops that, and every line would show
    expect([...document.querySelectorAll('[data-auth-footer]:not(.hidden)')].map(p => p.getAttribute('lang'))).toEqual(['fr'])
    for (const locale of ['es', 'pt']) {
      expect(css).toContain(`html[lang="${locale}"] [data-auth-footer][lang="${locale}"]{display:block}`)
      expect(css).toContain(`html[lang="${locale}"] [data-auth-footer]:not([lang="${locale}"]){display:none}`)
    }
    expect(css).not.toContain('html[lang="fr"]') // the default's line is the one without the class
  })

  it('leaves a locale code that is not a plain code out of the lines and the CSS', async () => {
    mockI18n.supportedLocales = ['fr', 'es', 'x"]{}a']
    render(await AuthFooter())
    expect(lines().map(([locale]) => locale)).toEqual(['fr', 'es'])
    expect(document.querySelector('style')!.textContent).not.toContain('x"')
  })

  it('is a single line when the group follows the request, or has one language, or does not list the default', async () => {
    mockInDefaultLocale = false
    const first = render(await AuthFooter())
    expect(first.container.querySelectorAll('p')).toHaveLength(1)
    expect(first.container.querySelector('style')).toBeNull()
    first.unmount()
    mockInDefaultLocale = true; mockI18n.supportedLocales = ['fr']
    const second = render(await AuthFooter())
    expect(second.container.querySelectorAll('p')).toHaveLength(1)
    second.unmount()
    mockI18n.supportedLocales = ['es', 'pt']
    expect(render(await AuthFooter()).container.querySelectorAll('p')).toHaveLength(1)
  })
})
