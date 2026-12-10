import { Suspense, type ReactNode } from 'react'
import { BlockTextsProvider } from '@nextsparkjs/core/components/dashboard/block-editor/block-texts'
import { getBlockTexts } from '@nextsparkjs/core/lib/blocks/block-texts.server'

async function ResolvedBlockTexts({ children }: { children: ReactNode }) {
  return <BlockTextsProvider value={await getBlockTexts()}>{children}</BlockTextsProvider>
}

/**
 * Renders `children` with the block names and descriptions of the request's language (#696): for a page that shows the
 * block editor or the block list. The language is read at request time, so the page sits behind its own Suspense boundary.
 */
export function BlockTextsScope({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ResolvedBlockTexts>{children}</ResolvedBlockTexts>
    </Suspense>
  )
}
