/**
 * @jest-environment jsdom
 *
 * Selecting a block in the Layout tab scrolls the preview only. On a narrow screen the panels are stacked in an area that
 * scrolls too, and scrollIntoView moved it: the list the person was using went out of view.
 */
import { render } from '@testing-library/react'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/core/components/dashboard/block-editor/tree-view-node', () => ({ TreeViewNode: () => null }))

import { TreeView } from '@/core/components/dashboard/block-editor/tree-view'
import { sel } from '@/core/lib/test'

it('scrolls the preview, not the area around it', () => {
  const scrolled: Element[] = []
  Element.prototype.scrollTo = function (this: Element) { scrolled.push(this) } as typeof Element.prototype.scrollTo
  const scrollIntoView = jest.fn()
  Element.prototype.scrollIntoView = scrollIntoView
  const noop = () => undefined
  render(
    <div className="overflow-y-auto" data-testid="stacked-panels">
      <div className="overflow-y-auto" data-testid="preview">
        <div data-cy={sel('blockEditor.previewCanvas.block', { id: 'b1' })} />
      </div>
      <TreeView blocks={[{ id: 'b1', blockSlug: 'hero', props: {} }]} selectedBlockId="b1" onSelectBlock={noop} onReorder={noop} onDuplicate={noop} onRemove={noop} />
    </div>
  )
  expect(scrolled.map((el) => el.getAttribute('data-testid'))).toEqual(['preview'])
  expect(scrollIntoView).not.toHaveBeenCalled()
})
