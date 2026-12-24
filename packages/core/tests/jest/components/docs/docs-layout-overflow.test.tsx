/**
 * @jest-environment jsdom
 */

/**
 * A flex child is as wide as its widest content unless its width ignores the content: a code block or a table made the docs
 * layout 1197 px wide on a 320 px screen. And with `publicArchivesInPlace` the page must not sit behind a Suspense boundary, where React
 * writes a page of over 12.8 kB as a hidden segment at the end of the HTML (no heading without JavaScript).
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

  test('the docs route layout (a server component) does not count its content in its width, and has no Suspense boundary', () => {
    const layout = read('routes/(public)/docs/layout.tsx')
    expect(layout).toMatch(/className="docs-main flex-1/)
    expect(fs.readFileSync(path.resolve(srcRoot, '../styles/docs.css'), 'utf8')).toMatch(/div:where\(\.docs-main\) \{[^}]*contain: inline-size/)
    expect(layout).not.toMatch(/Suspense/)
  })

  test('a docs page renders in place on a Cache Components host only when the project asked for it', () => {
    const page = read('routes/(public)/docs/[section]/[page]/page.cc.tsx')
    expect(page).toMatch(/if \(APP_CONFIG_MERGED\.publicArchivesInPlace === true\) renderInPlace\('\/docs\/\[section\]\/\[page\]'\)/)
  })

  test('the docs stylesheet lets a table scroll and keeps a heading below the sticky bar', () => {
    const css = fs.readFileSync(path.resolve(srcRoot, '../styles/docs.css'), 'utf8')
    expect(css).toMatch(/\.docs-content :where\(table\) \{[^}]*overflow-x: auto/)
    expect(css).toMatch(/:is\(\.docs-main, \.docs-content\) :where\(h1, h2, h3, h4, h5, h6\)\[id\] \{[^}]*scroll-margin-top/)
  })
})

describe('docs page metadata', () => {
  test.each(['page.tsx', 'page.cc.tsx'])('%s takes its description and image from the shared helpers', file => {
    const page = read(`routes/(public)/docs/[section]/[page]/${file}`)
    expect(page).toMatch(/description: docDescription\((doc\.)?metadata, (doc\.)?summary, /)
    expect(page).toMatch(/image: docImage\((doc\.)?metadata\)/)
    expect(page).toMatch(/<h1 id=\{titleHeadingId\(metadata\.title\)\}/)
  })
})

describe('superadmin docs page', () => {
  test.each(['page.tsx', 'page.cc.tsx'])('%s gives its title the id the parser reserved for it', file => {
    const page = read(`routes/superadmin/docs/[section]/[page]/${file}`)
    expect(page).toMatch(/import \{ titleHeadingId \} from '@nextsparkjs\/core\/lib\/docs\/heading-ids'/)
    expect(page).toMatch(/<h2 id=\{titleHeadingId\(metadata\.title\)\}/)
  })
})
