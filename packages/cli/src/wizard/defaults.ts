/**
 * NextSpark Wizard Defaults
 *
 * The wizard asks three questions (languages, team mode, billing). Everything else is fixed here, to the values the
 * generated starter has always had: an email code plus Google sign-in, the full dashboard, both content features.
 */

import type { WizardConfig, ProjectType, TeamMode, BillingModel, RegistrationMode } from './types.js'
import { AVAILABLE_LOCALES } from './types.js'

export const TEAM_MODES: readonly TeamMode[] = ['multi-tenant', 'single-tenant', 'single-user']
export const BILLING_MODELS: readonly BillingModel[] = ['free', 'freemium', 'paid']
export const PROJECT_TYPES: readonly ProjectType[] = ['web', 'web-mobile']

/** What the three questions answer when nobody does (`--yes`, or the Enter key). */
export const DEFAULT_TEAM_MODE: TeamMode = 'multi-tenant'

/**
 * The team mode nobody answered: the template's own (blog is single-user, crm single-tenant), else multi-tenant. A
 * template written for one mode would otherwise contradict its own comments and limits.
 */
export function defaultTeamModeFor(theme: string | null | undefined): TeamMode {
  if (theme === 'blog') return 'single-user'
  if (theme === 'crm') return 'single-tenant'
  return DEFAULT_TEAM_MODE
}
export const DEFAULT_BILLING_MODEL: BillingModel = 'free'

/**
 * The registration mode of a project: the template's own (a blog has one account per author, each with its own team
 * that publishes on the public site, so it ships `invitation-only`), else open. The summary shows this value, and the
 * generator leaves the template's mode alone when it is the one in the answers.
 */
export function defaultRegistrationModeFor(theme: string | null | undefined): RegistrationMode {
  return theme === 'blog' ? 'invitation-only' : 'open'
}

function parseChoice<T extends string>(flag: string, value: string, valid: readonly T[]): T {
  const chosen = value.trim().toLowerCase()
  if (!(valid as readonly string[]).includes(chosen)) {
    throw new Error(`Unknown value "${value}" for ${flag}. Valid values: ${valid.join(', ')}.`)
  }
  return chosen as T
}

/** `--teams`: one of multi-tenant, single-tenant, single-user. Throws with the valid values otherwise. */
export function parseTeamMode(value: string): TeamMode {
  return parseChoice('--teams', value, TEAM_MODES)
}

/** `--billing`: one of free, freemium, paid. Throws with the valid values otherwise. */
export function parseBillingModel(value: string): BillingModel {
  return parseChoice('--billing', value, BILLING_MODELS)
}

/** `--type`: web or web-mobile. Throws with the valid values otherwise. */
export function parseProjectType(value: string): ProjectType {
  return parseChoice('--type', value, PROJECT_TYPES)
}

/** The roles of a team mode: a single-user project has only its owner. */
export function rolesFor(teamMode: TeamMode): string[] {
  return teamMode === 'single-user' ? ['owner'] : ['owner', 'admin', 'member', 'viewer']
}

/** The languages of a project: what the i18n prompt returns. */
export type LocaleSelection = Pick<WizardConfig, 'defaultLocale' | 'supportedLocales'>

/**
 * The languages `--locales` (and `--default-locale`) select, as the i18n prompt would return them: the supported
 * locales in the catalog's order whatever the order given, each once, and the default one the prompt offers first
 * (`en` when selected, else the first). An unknown locale, an empty list, or a default that is not in the list throws.
 */
export function parseLocales(locales: string, defaultLocale?: string): LocaleSelection {
  const valid = Object.keys(AVAILABLE_LOCALES)
  const requested = locales.split(',').map(l => l.trim().toLowerCase()).filter(Boolean)
  if (requested.length === 0) {
    throw new Error(`--locales needs at least one language. Valid locales: ${valid.join(', ')}.`)
  }
  const unknown = requested.filter(l => !valid.includes(l))
  if (unknown.length > 0) {
    throw new Error(`Unknown locale${unknown.length > 1 ? 's' : ''} "${unknown.join('", "')}" in --locales. Valid locales: ${valid.join(', ')}.`)
  }
  const supportedLocales = valid.filter(l => requested.includes(l))
  const chosen = defaultLocale?.trim().toLowerCase()
  if (chosen !== undefined && !supportedLocales.includes(chosen)) {
    throw new Error(`--default-locale "${defaultLocale}" is not one of the selected locales (${supportedLocales.join(', ')}).`)
  }
  return {
    supportedLocales,
    defaultLocale: chosen ?? (supportedLocales.includes('en') ? 'en' : supportedLocales[0]),
  }
}

/** The answers the wizard collects; anything missing takes its default. */
export interface WizardAnswers {
  teamMode?: TeamMode
  billingModel?: BillingModel
  locales?: LocaleSelection
  projectType?: ProjectType
  /** The template, which sets the default registration mode */
  theme?: string | null
}

/**
 * The full configuration from the project's name and the answers. Roles follow the team mode, `features.billing`
 * follows the billing model (so the answers cannot contradict each other), and every other value is the fixed default.
 */
export function buildConfig(
  projectInfo: Pick<WizardConfig, 'projectName' | 'projectSlug' | 'projectDescription'>,
  answers: WizardAnswers = {}
): WizardConfig {
  const teamMode = answers.teamMode ?? DEFAULT_TEAM_MODE
  const billingModel = answers.billingModel ?? DEFAULT_BILLING_MODEL
  return {
    ...projectInfo,
    projectType: answers.projectType ?? 'web',
    teamMode,
    teamRoles: rolesFor(teamMode),
    defaultLocale: answers.locales?.defaultLocale ?? 'en',
    supportedLocales: answers.locales?.supportedLocales ?? ['en'],
    billingModel,
    currency: 'usd',
    features: {
      analytics: true,
      billing: billingModel !== 'free',
    },
    // the starter ships both (its default)
    contentFeatures: {
      pages: true,
      blog: true,
    },
    auth: {
      registrationMode: defaultRegistrationModeFor(answers.theme),
      // the passwordless sign-in decided in #202: a code by email, and Google
      emailOtp: true,
      emailPassword: false,
      googleOAuth: true,
      emailVerification: true,
    },
    dashboard: {
      search: true,
      themeToggle: true,
      support: true,
      quickCreate: true,
      superadminAccess: true,
      devtoolsAccess: true,
      sidebarCollapsed: false,
    },
    dev: {
      devKeyring: true,
    },
  }
}
