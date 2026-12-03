/**
 * Every literal `sel('...')` path used by the core components and routes exists in the core selectors (#504, #638):
 * an undeclared path gets no data-cy and logs "Invalid selector path" in the browser.
 */
import { describe, test, expect } from '@jest/globals'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { CORE_SELECTORS, getNestedValue } from '@/core/lib/selectors'

const SRC = join(__dirname, '../../../../src')
const ROOTS = [join(SRC, 'components'), join(SRC, 'routes')]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) ? [p] : []
  })
}

// Paths that were already undeclared when this check was widened (each renders INVALID_SELECTOR_*).
// Fix one by declaring it or by dropping the sel() call, then remove it here: the test also fails on a stale entry.
const KNOWN_UNDECLARED = [
  "components/dashboard/block-editor/batch-action-bar.tsx: blockEditor.batchActionBar.container",
  "components/dashboard/block-editor/batch-action-bar.tsx: blockEditor.batchActionBar.count",
  "components/dashboard/block-editor/batch-action-bar.tsx: blockEditor.batchActionBar.copy",
  "components/dashboard/block-editor/batch-action-bar.tsx: blockEditor.batchActionBar.paste",
  "components/dashboard/block-editor/batch-action-bar.tsx: blockEditor.batchActionBar.duplicate",
  "components/dashboard/block-editor/batch-action-bar.tsx: blockEditor.batchActionBar.delete",
  "components/dashboard/block-editor/batch-action-bar.tsx: blockEditor.batchActionBar.deselect",
  "components/dashboard/block-editor/block-settings-panel.tsx: blockEditor.blockPropertiesPanel.multiSelect",
  "components/dashboard/block-editor/tree-view-node.tsx: blockEditor.treeView.nodeCheckbox",
  "components/dashboard/block-editor/tree-view-node.tsx: blockEditor.treeView.nodeCopy",
  "components/dashboard/block-editor/tree-view-node.tsx: blockEditor.treeView.nodeDuplicate",
  "components/dashboard/block-editor/tree-view-node.tsx: blockEditor.treeView.nodeRemove",
  "components/media/MediaList.tsx: media.list.checkbox",
  "routes/(auth)/reset-password/page.tsx: auth.resetPassword.passwordInput",
  "routes/(auth)/reset-password/page.tsx: auth.resetPassword.confirmInput",
  "routes/(auth)/reset-password/page.tsx: auth.resetPassword.submit",
  "routes/(auth)/reset-password/page.tsx: auth.resetPassword.back",
  "routes/(auth)/verify-email/page.tsx: auth.verifyEmail.loading",
  "routes/(auth)/verify-email/page.tsx: auth.verifyEmail.success",
  "routes/(auth)/verify-email/page.tsx: auth.verifyEmail.errorMessage",
  "routes/(auth)/verify-email/page.tsx: auth.verifyEmail.backSignup",
  "routes/(auth)/verify-email/page.tsx: auth.verifyEmail.goLogin",
]

describe('core selector paths (#504, #638)', () => {
  test('every sel() path used by the components and routes is declared', () => {
    const missing: string[] = []
    for (const file of ROOTS.flatMap(files)) {
      const src = readFileSync(file, 'utf8')
      for (const m of src.matchAll(/\bsel\(\s*(['"`])([^'"`]+)\1/g)) {
        if (m[2].includes('${')) continue
        if (typeof getNestedValue(CORE_SELECTORS as unknown as Record<string, unknown>, m[2]) !== 'string') {
          missing.push(`${file.slice(SRC.length + 1)}: ${m[2]}`)
        }
      }
    }
    expect(missing).toEqual(KNOWN_UNDECLARED)
  })
})
