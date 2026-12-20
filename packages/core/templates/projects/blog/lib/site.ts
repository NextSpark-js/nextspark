/**
 * The blog's identity, read from the project's config (`app.name` and `app.description` of config/app.config.ts, or
 * NEXT_PUBLIC_APP_NAME): the navbar, the footer, the titles, `og:site_name`, the feed and `llms.txt` all use it (#725).
 */
import { APP_NAME } from '@nextsparkjs/core/lib/config/public-config-client'
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config/config-client'

export const SITE_NAME = APP_NAME

/** What the wizard writes when no description is given (`<name> - built with NextSpark`), and core's own default: placeholders, not a description. */
export const isPlaceholderDescription = (description: string) => description === 'Application' || / - built with NextSpark$/.test(description)

/** The configured description; `fallback` (a translated sentence) when the project sets none or keeps a placeholder. */
export function siteDescription(fallback: string): string {
  const configured = APP_CONFIG_MERGED.app.description?.trim()
  return configured && !isPlaceholderDescription(configured) ? configured : fallback
}

/** The title of the home and of page 1: the layout's `%s | name` template does not reach a page next to the layout, so the name is added here. */
export const homeTitle = (heading: string) => `${heading} | ${SITE_NAME}`
