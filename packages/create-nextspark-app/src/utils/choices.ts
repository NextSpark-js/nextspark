/**
 * The values --teams, --billing and --type accept, checked here before the install so a typo does not cost minutes.
 * They are the wizard's (packages/cli/src/wizard/defaults.ts), which the project's own CLI validates again; a test keeps
 * them equal.
 */
export const TEAM_MODES = ['multi-tenant', 'single-tenant', 'single-user']
export const BILLING_MODELS = ['free', 'freemium', 'paid']
export const PROJECT_TYPES = ['web', 'web-mobile']
export const PLUGINS = ['ai', 'langchain', 'social-media-publisher']
export const THEMES = ['starter', 'blog', 'crm', 'productivity']

function check(flag: string, value: string | undefined, valid: string[]): void {
  if (value === undefined) return
  if (!valid.includes(value.trim().toLowerCase())) {
    throw new Error(`Unknown value "${value}" for ${flag}. Valid values: ${valid.join(', ')}.`)
  }
}

export function checkChoices(options: { teams?: string; billing?: string; type?: string; theme?: string; plugins?: string; preset?: string }): void {
  if (options.preset !== undefined) {
    throw new Error('--preset was replaced by --teams <multi-tenant|single-tenant|single-user> and --billing <free|freemium|paid>.')
  }
  check('--teams', options.teams, TEAM_MODES)
  check('--billing', options.billing, BILLING_MODELS)
  check('--type', options.type, PROJECT_TYPES)
  if (options.plugins !== undefined) {
    for (const plugin of options.plugins.split(',').map(p => p.trim())) {
      if (!PLUGINS.includes(plugin)) throw new Error(`Unknown plugin "${plugin}". Valid options: ${PLUGINS.join(', ')}.`)
    }
  }
  if (options.theme !== undefined && !THEMES.includes(options.theme)) {
    throw new Error(`Unknown project template "${options.theme}". Valid options: ${THEMES.join(', ')}.`)
  }
}
