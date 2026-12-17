import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages } from 'next-intl/server'
import { HtmlLang } from '@nextsparkjs/core/providers/html-lang'
import { AcceptInviteView } from '../../../_internal/accept-invite-view'

/**
 * The invitation page in the request's language (the cookie, the signed-in user's, Accept-Language). The route has a
 * token, so it is rendered per request, and only its own texts cross to the browser; the rest of `(auth)` stays static.
 */
export default async function AcceptInvitePage() {
  const { acceptInvite } = (await getMessages()).auth as Record<string, unknown>
  return (
    <div lang={await getLocale()} style={{ display: 'contents' }}>
      <NextIntlClientProvider messages={{ auth: { acceptInvite } } as never}>
        <HtmlLang />
        <AcceptInviteView />
      </NextIntlClientProvider>
    </div>
  )
}
