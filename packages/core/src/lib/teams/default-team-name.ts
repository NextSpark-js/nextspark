import { I18N_CONFIG } from '../config'
import { NAMES } from './messages/default-team-names'

// The name of the personal team a user gets at sign-up, in the project's default language (the language of the
// user is not known yet): `owner` is the user's name, empty when the account has none
export function defaultTeamName(owner: string | null | undefined, locale: string = I18N_CONFIG.defaultLocale): string {
  const names = NAMES[locale.split(/[-_]/)[0].toLowerCase()] ?? NAMES.en
  const ownerName = owner?.trim()
  return ownerName ? names.owned(ownerName) : names.anonymous
}
