/**
 * Patterns Edit Page
 *
 * Wrapper that delegates to the BuilderEditorView for pattern editing.
 */

import { BlockTextsScope } from '@nextsparkjs/core/routes/_internal/block-texts-scope'
import { PatternEditView } from '@nextsparkjs/core/routes/_internal/pattern-edit-view'

export default function PatternEditPage() {
  return (
    <BlockTextsScope>
      <PatternEditView />
    </BlockTextsScope>
  )
}
