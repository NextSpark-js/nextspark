import { Suspense } from 'react'
import Link from 'next/link'
import { Separator } from '../../ui/separator'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { sel } from '@nextsparkjs/core/selectors/public'
import { APP_NAME, CONSENT_CONFIG } from '../../../lib/config/public-config-client'
import { CookieSettingsLink } from '../../consent/CookieSettingsLink'
import { CurrentYear } from './CurrentYear'

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-medium underline underline-offset-4 hover:text-foreground transition-colors"
    >
      {children}
    </Link>
  )
}

export async function PublicFooter() {
  // The messages of the layout's locale, as the navbar has them: `useTranslations` here read the request's language, which makes a
  // project with two or more languages complete every public page on each request (`◐`, `no-store`) instead of serving it static
  const t = await getPublicTranslations('footer')
  const appName = APP_NAME

  // Only the routes core guarantees; a project that wants marketing links writes its own (public)/layout.tsx
  const footerLinks = [{ name: 'docs', href: '/docs' }]

  return (
    <footer className="border-t border-border/40 bg-background" data-cy={sel('public.footer.container')}>
      <div className="container max-w-7xl mx-auto px-4 py-12 md:py-16">
        <div>
          <h3 className="text-sm font-semibold text-foreground mb-4">{t('resources')}</h3>
          <ul className="space-y-3">
            {footerLinks.map((link) => (
              <li key={link.name}>
                <Link
                  href={link.href}
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t(link.name)}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <Separator className="my-8" />

        {/* Bottom Section */}
        <div className="flex flex-col items-center justify-between gap-4 md:flex-row">
          <div className="flex items-center space-x-2" data-cy={sel('public.footer.logo')}>
            <div className="w-6 h-6 rounded bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-bold text-xs">{appName.charAt(0)}</span>
            </div>
            <span className="text-sm text-muted-foreground">
              © <Suspense fallback={<span className="inline-block w-[4ch]" />}><CurrentYear /></Suspense> {appName}. {t('allRightsReserved')}
            </span>
          </div>

          <div className="flex items-center space-x-6 text-sm text-muted-foreground">
            {CONSENT_CONFIG.enabled && <CookieSettingsLink label={t('cookieSettings')} />}
            <p className="text-center md:text-left">
              {t.rich('builtWith', {
                nextjs: (chunks) => <ExternalLink href="https://nextjs.org">{chunks}</ExternalLink>,
                supabase: (chunks) => <ExternalLink href="https://supabase.com">{chunks}</ExternalLink>,
                shadcn: (chunks) => <ExternalLink href="https://ui.shadcn.com">{chunks}</ExternalLink>,
              })}
            </p>
          </div>
        </div>
      </div>
    </footer>
  )
}
