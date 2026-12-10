import 'server-only'
import { getLocale } from 'next-intl/server'
import { BLOCK_TEXTS } from '@nextsparkjs/registries/block-texts'
import { resolveLocalizedText } from './localized-text'
import { I18N_CONFIG } from '../config/i18n-config-client'

/** The name and description of a block in the language of the request, for the blocks whose text is not the one the client registry has. */
export type BlockTexts = Record<string, { name?: string; description?: string }>

/**
 * Block names and descriptions for `locale` (#696). The client registry keeps one text per field (English, else the first),
 * so this lists only what differs from it: nothing in English, and nothing for a block that gives one plain text. A block
 * that lists no text for `locale` falls back to English, then to the default locale, then to the first one.
 */
export function resolveBlockTexts(locale: string, defaultLocale?: string): BlockTexts {
  const out: BlockTexts = {}
  for (const [slug, texts] of Object.entries(BLOCK_TEXTS)) {
    for (const field of ['name', 'description'] as const) {
      const value = texts[field]
      if (!value) continue
      const text = resolveLocalizedText(value, locale, defaultLocale)
      if (text !== resolveLocalizedText(value, 'en')) (out[slug] ??= {})[field] = text
    }
  }
  return out
}

/** The block texts of the request's language, to hand to BlockTextsProvider. */
export async function getBlockTexts(): Promise<BlockTexts> {
  return resolveBlockTexts(await getLocale(), I18N_CONFIG.defaultLocale)
}
