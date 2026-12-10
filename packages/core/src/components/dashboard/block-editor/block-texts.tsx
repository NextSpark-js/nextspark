'use client'

import { createContext, useCallback, useContext } from 'react'
import { useLocalizedText } from '../../../hooks/useLocalizedText'
import type { LocalizedText } from '../../../types/blocks'
import type { BlockTexts } from '../../../lib/blocks/block-texts.server'

const BlockTextsContext = createContext<BlockTexts>({})

/** Hands the editor the block names and descriptions the server resolved for the request's language (#696). */
export const BlockTextsProvider = BlockTextsContext.Provider

/**
 * The name or description of a block in the language of the page: the text the server resolved, else the registry's
 * text for the active locale. Outside a BlockTextsProvider that is the registry's text alone.
 */
export function useBlockText() {
  const texts = useContext(BlockTextsContext)
  const text = useLocalizedText()
  return useCallback(
    (block: { slug: string; name: LocalizedText; description: LocalizedText }, field: 'name' | 'description') =>
      texts[block.slug]?.[field] ?? text(block[field]),
    [texts, text]
  )
}
