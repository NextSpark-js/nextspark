/**
 * Languages question: which languages the project supports, and the default one when there is more than one.
 */

import { select, checkbox } from '@inquirer/prompts'
import { showSection, showInfo } from '../banner.js'
import type { LocaleSelection } from '../defaults.js'
import { AVAILABLE_LOCALES } from '../types.js'

/** All six languages, in the catalog's order (en first, es second); English is pre-checked. */
const LOCALE_OPTIONS = Object.entries(AVAILABLE_LOCALES).map(([value, name]) => ({
  name: `${name} (${value})`,
  value,
  checked: value === 'en',
}))

export async function promptI18nConfig(step: number, total: number): Promise<LocaleSelection> {
  showSection('Languages', step, total)

  const supportedLocales = await checkbox({
    message: 'Which languages do you want to support?',
    choices: LOCALE_OPTIONS,
    required: true,
  })

  // Ensure at least one language is selected
  if (supportedLocales.length === 0) {
    showInfo('At least one language is required. English has been selected.')
    supportedLocales.push('en')
  }

  // The default is asked only when there is a choice to make
  if (supportedLocales.length === 1) {
    showInfo(`Default language set to ${AVAILABLE_LOCALES[supportedLocales[0]]}`)
    return { defaultLocale: supportedLocales[0], supportedLocales }
  }

  console.log('')
  const defaultLocale = await select({
    message: 'Which should be the default language?',
    choices: supportedLocales.map(locale => ({
      name: `${AVAILABLE_LOCALES[locale]} (${locale})`,
      value: locale,
    })),
    default: supportedLocales.includes('en') ? 'en' : supportedLocales[0],
  })

  return { defaultLocale, supportedLocales }
}
