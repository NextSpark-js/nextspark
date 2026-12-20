/**
 * @jest-environment jsdom
 *
 * The invitation page is rendered per request in the request's language: its content sits in a `<div lang>` of that
 * locale and only `auth.acceptInvite` crosses to the browser, the rest of the messages stay on the server.
 */
import React from 'react'
import { render } from '@testing-library/react'

const mockProvider = jest.fn()
jest.mock('next-intl', () => ({
  NextIntlClientProvider: ({ messages, children }: { messages: unknown; children: React.ReactNode }) => {
    mockProvider(messages)
    return <>{children}</>
  },
}))
jest.mock('next-intl/server', () => ({
  getLocale: async () => 'es',
  getMessages: async () => ({ auth: { acceptInvite: { title: 'Invitación' }, login: { title: 'Entrar' } }, dashboard: { title: 'Panel' } }),
}))
jest.mock('@nextsparkjs/core/providers/html-lang', () => ({ HtmlLang: () => <i data-testid="html-lang" /> }))
jest.mock('../../../src/routes/_internal/accept-invite-view', () => ({ AcceptInviteView: () => <p>the view</p> }))

import AcceptInvitePage from '../../../src/routes/(auth)/accept-invite/[token]/page'

describe('the invitation page language', () => {
  it('marks its content with the request locale, sends only its own messages, and sets the document language', async () => {
    const { container, getByTestId, getByText } = render(await AcceptInvitePage())
    const wrapper = container.firstElementChild as HTMLElement
    expect(wrapper.getAttribute('lang')).toBe('es')
    expect(wrapper.style.display).toBe('contents')
    expect(mockProvider).toHaveBeenCalledWith({ auth: { acceptInvite: { title: 'Invitación' } } })
    expect(getByTestId('html-lang')).toBeTruthy()
    expect(getByText('the view')).toBeTruthy()
  })
})
