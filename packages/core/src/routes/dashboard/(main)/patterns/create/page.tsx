/**
 * Patterns Create Page
 *
 * Wrapper that delegates to the generic entity create page.
 */

import { BlockTextsScope } from '@nextsparkjs/core/routes/_internal/block-texts-scope'
import { PatternsCreateView } from '@nextsparkjs/core/routes/_internal/pattern-create-view'

export default function PatternsCreatePage() {
  return (
    <BlockTextsScope>
      <PatternsCreateView />
    </BlockTextsScope>
  )
}
