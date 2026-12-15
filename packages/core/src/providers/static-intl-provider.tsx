'use client'

/**
 * PPR-compatible IntlProvider
 *
 * Wraps use-intl's IntlProvider directly, bypassing next-intl's server wrapper
 * (NextIntlClientProvider) which accesses headers()/cookies() for `now` and `timeZone`.
 *
 * This allows the root layout to remain fully static for PPR —
 * the static shell (html/body/fonts/content) renders instantly from CDN.
 *
 * Usage in root layout:
 * ```tsx
 * import { StaticIntlProvider } from '@nextsparkjs/core/providers/static-intl-provider'
 * import { getStaticMessages } from '@nextsparkjs/core/lib/translations/static-messages'
 *
 * const messages = getStaticMessages('es')
 *
 * export default function RootLayout({ children }) {
 *   return (
 *     <html lang="es">
 *       <body>
 *         <StaticIntlProvider locale="es" messages={messages}>
 *           {children}
 *         </StaticIntlProvider>
 *       </body>
 *     </html>
 *   )
 * }
 * ```
 */
import { IntlProvider } from 'use-intl/react'
import type { IntlError } from 'use-intl'
import { Suspense, useState, type ReactNode } from 'react'

interface StaticIntlProviderProps {
  locale: string
  messages: Record<string, unknown>
  children: ReactNode
}

/**
 * `now` and `timeZone` are not configured here (reading them from the request is what this provider
 * avoids), so use-intl reports ENVIRONMENT_FALLBACK for the components that format with them.
 * That is this provider's design, not a fault: every other error is still reported.
 */
export function onStaticIntlError(error: unknown) {
  if ((error as IntlError).code === 'ENVIRONMENT_FALLBACK') return
  console.error(error)
}

export function StaticIntlProvider({ locale, messages, children }: StaticIntlProviderProps) {
  return (
    <IntlProvider locale={locale} messages={messages as never} onError={onStaticIntlError}>
      {children}
    </IntlProvider>
  )
}

/**
 * The boundary the layouts put around a page (routes/_internal/page-boundary), with its shape fixed for as long as the layout is
 * mounted. The server says whether the page in progress renders in place, and a refresh brings the answer of the route the browser is
 * on, which is not the one the layout was entered by: a layout that kept the first one never changes the type of the element above its
 * children, so a refresh does not remount the dashboard's forms. It lives in this module because the root and group layouts already
 * ship it, so it adds no module to a route.
 */
export function PageBoundaryGate({ inPlace, children }: { inPlace: boolean; children: ReactNode }) {
  const [first] = useState(inPlace)
  return first ? <>{children}</> : <Suspense fallback={null}>{children}</Suspense>
}
