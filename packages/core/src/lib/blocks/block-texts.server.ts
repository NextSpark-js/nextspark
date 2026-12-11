import 'server-only'
import { getLocale } from 'next-intl/server'
import { BLOCK_TEXTS } from '@nextsparkjs/registries/block-texts'
import { resolveLocalizedText } from './localized-text'
import { I18N_CONFIG } from '../config/i18n-config-client'

/** The text of a block name or description in the language of the request, by the text the client registry keeps for it. */
export type BlockTexts = Record<string, string>

/**
 * Block names and descriptions for `locale` (#696). The client registry keeps one text per field (English, else the first),
 * so this lists only what differs from it, keyed by that text: nothing in English, nothing for a block that gives one
 * plain text. A block that lists no text for `locale` falls back to English, then to the default locale, then to the
 * first one. Two blocks that share a registry text but not its translation are left in the registry's language.
 */
export function resolveBlockTexts(locale: string, defaultLocale?: string): BlockTexts {
  const out: BlockTexts = {}
  const seen: BlockTexts = {}
  const clashes = new Set<string>()
  for (const texts of Object.values(BLOCK_TEXTS)) {
    for (const value of [texts.name, texts.description]) {
      if (!value) continue
      const key = resolveLocalizedText(value, 'en')
      const text = resolveLocalizedText(value, locale, defaultLocale)
      if (key in seen && seen[key] !== text) clashes.add(key)
      seen[key] = text
    }
  }
  for (const [key, text] of Object.entries(seen)) if (text !== key && !clashes.has(key)) out[key] = text
  return out
}

/** The block texts of the request's language, to hand to BlockTextsProvider. */
export async function getBlockTexts(): Promise<BlockTexts> {
  return resolveBlockTexts(await getLocale(), I18N_CONFIG.defaultLocale)
}
