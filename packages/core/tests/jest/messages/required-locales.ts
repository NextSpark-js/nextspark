/**
 * #637: en and es are the required catalogs, new texts are written in both. fr, de, it and pt may lag behind: a key
 * they lack renders in English (the runtime merges English under every locale), and `pnpm i18n:missing` lists them.
 */
export const REQUIRED_LOCALES = ['en', 'es']
export const isRequired = (locale: string) => REQUIRED_LOCALES.includes(locale)
