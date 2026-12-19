import { getTranslations } from 'next-intl/server'
import { AUTH_IN_DEFAULT_LOCALE } from '@nextsparkjs/registries/request-locale'
import { I18N_CONFIG } from '@nextsparkjs/core/lib/config'
import { getAuthTranslations } from '@nextsparkjs/core/lib/i18n/auth-translations'

// A locale code goes into a CSS selector below: only letters, digits and hyphens do (en, pt-BR); anything else is left out
const LOCALE_CODE = /^[A-Za-z0-9-]+$/

/**
 * The line under the card of core's auth layout, in the language the group renders in.
 *
 * With `i18n.requestLocale.auth` on (or a host that reads the request anyway) it is the request's language. Without it
 * the group is prerendered in the default language, so a page that renders per request in another one (the invitation
 * page, whose `HtmlLang` sets `<html lang>`) would keep the default language's line: with two or more languages the
 * layout then carries one line per language and CSS shows the one that matches `<html lang>`. A reader with no JavaScript
 * keeps the default language (`<html lang>` is the default's until `HtmlLang` runs), and the others are `display: none`,
 * so a screen reader reads one line. A project with its own `(auth)` layout renders none of this.
 */
export async function AuthFooter() {
  const { defaultLocale } = I18N_CONFIG
  const locales = AUTH_IN_DEFAULT_LOCALE ? I18N_CONFIG.supportedLocales.filter(locale => LOCALE_CODE.test(locale)) : []
  if (locales.length < 2 || !locales.includes(defaultLocale)) {
    const t = await getAuthTranslations('auth.layout')
    return (
      <div className="mt-6 text-center">
        <p className="text-xs text-muted-foreground">{t('protected')}</p>
      </div>
    )
  }
  const line = async (locale: string) => (await getTranslations({ locale, namespace: 'auth.layout' }))('protected')
  // a language with no catalog of its own says the default language's line, as the rest of the app falls back to it
  const lines = await Promise.all(locales.map(async locale => [locale, await line(locale).catch(() => line(defaultLocale))] as const))
  // The default language's line shows unless <html lang> is another supported one, which shows its own and hides the rest
  const css = `[data-auth-footer]:not([lang="${defaultLocale}"]){display:none}` + locales
    .filter(locale => locale !== defaultLocale)
    .map(locale => `html[lang="${locale}"] [data-auth-footer][lang="${locale}"]{display:block}html[lang="${locale}"] [data-auth-footer]:not([lang="${locale}"]){display:none}`)
    .join('')
  return (
    <div className="mt-6 text-center">
      <style>{css}</style>
      {lines.map(([locale, text]) => (
        <p key={locale} lang={locale} data-auth-footer="" className="text-xs text-muted-foreground">{text}</p>
      ))}
    </div>
  )
}
