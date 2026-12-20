/** The email registry of the invitation tests: the invitation email is recorded (to, locale) and rendered as a line. */
type Mail = { slug: string; locale?: string; data: unknown }
export const sentMails: Mail[] = []
export const EMAIL_REGISTRY = {
  'team-invitation': (data: unknown, locale?: string) => {
    sentMails.push({ slug: 'team-invitation', locale, data })
    return { subject: `invitation (${locale})`, html: `<p>${locale}</p>` }
  },
}
