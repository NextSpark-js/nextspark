'use client'

import { createContext, useCallback, useContext } from 'react'
import { I18N_CONFIG } from '../lib/config/i18n-config-client'
import type { LocalizedText } from '../types/blocks'
import type { BlockTexts } from '../lib/blocks/block-texts.server'

const BlockTextsContext = createContext<BlockTexts>({})

/** Hands the editor the block names and descriptions the server resolved for the request's language (#696). */
export const BlockTextsProvider = BlockTextsContext.Provider

/**
 * The text of a block name or description in the language of the page. The registry holds one string per name and
 * description (the English text, else the first); the server resolves the language and hands over the texts that
 * differ, keyed by the registry's string, so this returns that text, else the string as it is. A text per locale passed
 * in directly gets the default locale's, else English, else the first.
 */
export function useLocalizedText() {
  const texts = useContext(BlockTextsContext)
  return useCallback(
    (value: LocalizedText | undefined) =>
      typeof value === 'string'
        ? texts[value] ?? value
        : value ? value[I18N_CONFIG.defaultLocale] ?? value.en ?? Object.values(value)[0] ?? '' : '',
    [texts]
  )
}
