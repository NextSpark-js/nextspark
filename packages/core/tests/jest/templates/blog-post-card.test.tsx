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

test('the card links a category only by the slug of one of the post\'s real categories, never one made from its text (#725)', () => {
  for (const variant of ['default', 'featured'] as const) {
    const linked = renderToStaticMarkup(<PostCard id="p1" title="T" slug="t" category="Finance" categories={[{ name: 'Money', slug: 'money' }]} authorName="Ana" variant={variant} publishedAt="2026-01-02T00:00:00.000Z" />)
    expect(linked).toContain('<a href="/category/money"')
    expect(linked).toContain('>Money</a>')
    expect(linked).not.toContain('/category/finance')
    const plain = renderToStaticMarkup(<PostCard id="p1" title="T" slug="t" category="Finance" authorName="Ana" variant={variant} publishedAt="2026-01-02T00:00:00.000Z" />)
    expect(plain).toContain('>Finance</span>')
    expect(plain).not.toContain('/category/')
  }
})
