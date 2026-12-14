/**
 * @jest-environment node
 *
 * The post card's "min read" and the name of an author-less post come from the page's language: the card is a client
 * component, so the server parent (or the home page's translator) hands the texts down (#708).
 */
import { renderToStaticMarkup } from 'react-dom/server'

jest.mock('next-intl', () => ({ useLocale: () => 'es' }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePathIfInApp: (p: string) => p }))

import { PostCard } from '../../../templates/projects/blog/components/public/PostCard'

test('the featured card shows the reading time with the label it is given, not fixed English', () => {
  const html = renderToStaticMarkup(<PostCard id="p1" title="T" slug="t" authorName="Ana" readingTime={4} minReadLabel="min de lectura" variant="featured" publishedAt="2026-01-02T00:00:00.000Z" />)
  expect(html).toContain('4 min de lectura')
  expect(html).not.toContain('min read')
})

test('a card with no author name shows the name it is given, not a fixed "Anonymous"', () => {
  const html = renderToStaticMarkup(<PostCard id="p1" title="T" slug="t" authorName="Anónimo" minReadLabel="min de lectura" publishedAt="2026-01-02T00:00:00.000Z" />)
  expect(html).toContain('Anónimo')
  expect(html).not.toContain('Anonymous')
})

test('the category is text in every variant: the template has no /category page, so a link would be a 404 in the HTML (#725)', () => {
  for (const variant of ['default', 'featured'] as const) {
    const html = renderToStaticMarkup(<PostCard id="p1" title="T" slug="t" category="Finance" authorName="Ana" variant={variant} publishedAt="2026-01-02T00:00:00.000Z" />)
    expect(html).toContain('>Finance</span>')
    expect(html).not.toContain('/category/')
  }
})
