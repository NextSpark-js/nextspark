/**
 * @jest-environment node
 *
 * The author card of a blog post links to the author's own page, and to nothing when there is no such page. It linked to
 * `/about`, which the template does not have: every post page logged a 404 for the link's prefetch (#708).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePathIfInApp: (p: string) => p }))

import { AuthorBio } from '../../../templates/projects/blog/components/public/AuthorBio'

const source = readFileSync(join(__dirname, '../../../templates/projects/blog/components/public/AuthorBio.tsx'), 'utf8')

test('the "more articles" link goes to the author page of the post\'s author', () => {
  const html = renderToStaticMarkup(<AuthorBio name="Lucia" username="lucia_p" bio="Hi" />)
  expect(html).toContain('href="/author/lucia_p"')
  expect(html).not.toContain('/about')
})

test('an author with no username has no link, there being no page to link to', () => {
  const html = renderToStaticMarkup(<AuthorBio name="Lucia" username={null} />)
  expect(html).not.toContain('<a ')
  expect(html).toContain('Lucia')
})

test('the bio is shown only when the author has one', () => {
  expect(renderToStaticMarkup(<AuthorBio name="Lucia" username="l" bio={null} />)).not.toContain('author-bio-text')
})

test('it is a server component, so the card sends no JavaScript', () => {
  expect(source).not.toMatch(/^\s*['"]use client['"]/m)
})
