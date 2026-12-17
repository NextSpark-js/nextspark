/**
 * The invitation email names the invited role in the language of the email; a role the catalog has no text for (a
 * project's own) is written as it is.
 */
import en from '../../../src/messages/en/email.json'
import es from '../../../src/messages/es/email.json'

const catalogs: Record<string, { teamInvitation: { roles: Record<string, string> } }> = { en, es }
jest.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: string }) => {
    const { roles } = catalogs[locale].teamInvitation
    return Object.assign(
      (key: string, values?: Record<string, unknown>) => (key.startsWith('roles.') ? roles[key.slice(6)] : `${key} ${JSON.stringify(values ?? {})}`),
      { has: (key: string) => key.startsWith('roles.') && key.slice(6) in roles },
    )
  },
}))

import teamInvitation from '../../../src/emails/team-invitation'

const data = (role: string) => ({
  inviteeEmail: 'a@example.test', inviterName: 'Ana', teamName: 'Acme', role,
  acceptUrl: 'https://example.com/accept-invite/tok', expiresIn: '7 días', appName: 'App',
})

describe('the role in the invitation email', () => {
  it('is the catalog text of the email language', async () => {
    expect((await teamInvitation(data('admin'), 'es')).html).toContain(es.teamInvitation.roles.admin)
    expect((await teamInvitation(data('admin'), 'en')).html).toContain(en.teamInvitation.roles.admin)
  })

  it('is written as it is when the catalog has no text for it, and escaped', async () => {
    const { html } = await teamInvitation(data('<b>editor</b>'), 'es')
    expect(html).toContain('&lt;b&gt;editor&lt;/b&gt;')
  })
})
