/**
 * @jest-environment jsdom
 */

/**
 * A flex child is as wide as its widest content unless its width ignores the content: a code block or a table made the docs
 * layout 1197 px wide on a 320 px screen.
 */
import { describe, test, expect } from '@jest/globals'
import { render } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import { DocsLayout } from '@/core/components/docs/docs-layout'

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))

const srcRoot = path.resolve(__dirname, '../../../../src')
const read = (file: string) => fs.readFileSync(path.join(srcRoot, file), 'utf8')

describe('docs layout', () => {
  test('the client layout adds no class for the width: that is JavaScript sent to every docs page', () => {
    const { container } = render(
      <DocsLayout>
        {[<nav key="s">sidebar</nav>, <div key="p" data-testid="main">main</div>]}
      </DocsLayout>
    )
    const column = container.querySelector('[data-testid="main"]')!.parentElement!
    expect(column.className).not.toMatch(/min-w-0/)
    expect(read('components/docs/docs-layout.tsx')).not.toMatch(/min-w-0/)
  })

  test('the docs route layout (a server component) does not count its content in its width', () => {
    const layout = read('routes/(public)/docs/layout.tsx')
    expect(layout).toMatch(/className="docs-main flex-1/)
    expect(fs.readFileSync(path.resolve(srcRoot, '../styles/docs.css'), 'utf8')).toMatch(/\.docs-main \{[^}]*contain: inline-size/)
  })

  test('the docs stylesheet lets a table scroll on its own', () => {
    const css = fs.readFileSync(path.resolve(srcRoot, '../styles/docs.css'), 'utf8')
    expect(css).toMatch(/\.docs-content table \{[^}]*overflow-x: auto/)
  })
})
