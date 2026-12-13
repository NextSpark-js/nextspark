/**
 * The wizard's questions: languages, team mode and billing. A question whose flag was given is not asked, and with
 * `--yes` none is: each takes its default.
 */

import type { WizardAnswers, LocaleSelection } from '../defaults.js'
import { defaultTeamModeFor, DEFAULT_BILLING_MODEL } from '../defaults.js'
import type { TeamMode, BillingModel } from '../types.js'
import { promptTeamConfig } from './team-config.js'
import { promptI18nConfig } from './i18n-config.js'
import { promptBillingConfig } from './billing-config.js'

export { promptTeamConfig, promptI18nConfig, promptBillingConfig }

export interface GivenAnswers {
  teams?: TeamMode
  billing?: BillingModel
  locales?: LocaleSelection
  /** The project template (`--theme`): the team mode asked, or taken with `--yes`, defaults to the template's own */
  theme?: string | null
  /** `--yes`: take the default of every question that has no flag, and ask nothing */
  yes?: boolean
}

/** The answers: from flags, from the prompts, or (with `yes`) from the defaults. */
export async function collectAnswers(given: GivenAnswers): Promise<Required<Pick<WizardAnswers, 'teamMode' | 'billingModel' | 'locales'>>> {
  const asked = given.yes
    ? 0
    : [given.locales, given.teams, given.billing].filter(answer => answer === undefined).length
  let step = 0
  const next = () => ++step

  const locales = given.locales ?? (given.yes ? { defaultLocale: 'en', supportedLocales: ['en'] } : await promptI18nConfig(next(), asked))
  const defaultMode = defaultTeamModeFor(given.theme)
  const teamMode = given.teams ?? (given.yes ? defaultMode : await promptTeamConfig(next(), asked, defaultMode))
  const billingModel = given.billing ?? (given.yes ? DEFAULT_BILLING_MODEL : await promptBillingConfig(next(), asked))
  return { teamMode, billingModel, locales }
}
