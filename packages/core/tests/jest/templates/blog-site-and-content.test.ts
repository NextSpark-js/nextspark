/**
 * @jest-environment node
 *
 * #725 round 2: what counts as HTML content, the site description placeholders, and dateModified.
 */
jest.mock('next/cache', () => ({ cacheLife: jest.fn(), cacheTag: jest.fn() }))
jest.mock('@nextsparkjs/core/lib/markdown/render-markdown', () => ({ markdownToHtml: jest.fn(), normalizeHeadings: jest.fn() }))
let description = ''
jest.mock('@nextsparkjs/core/lib/config/public-config-client', () => ({ APP_NAME: 'My Blog' }))
jest.mock('@nextsparkjs/core/lib/config/config-client', () => ({ APP_CONFIG_MERGED: { get app() { return { description } } } }))

import { isHtmlContent } from '../../../templates/projects/blog/lib/post-content'
import { siteDescription } from '../../../templates/projects/blog/lib/site'
import { postJsonLd } from '../../../templates/projects/blog/lib/json-ld'

test('content that starts with a block tag is HTML, even after whitespace', () => {
  for (const html of ['<p>Hi</p>', '\n  <h2>Title</h2><p>x</p>', '<UL><li>a</li></ul>', '<pre><code>x</code></pre>', '<figure><img src="a"></figure>']) expect(isHtmlContent(html)).toBe(true)
})

test('markdown that only mentions a tag is markdown (#725)', () => {
  for (const md of ['# Intro\n\nUse `<header>` for the top. See [link](https://x.test).', 'A `<p>` in a sentence\n\n<p>not first</p>', 'Text <h2>inline', '## <header> tag']) expect(isHtmlContent(md)).toBe(false)
})

test('the wizard default and core placeholder are not a description; a real one is', () => {
  const fallback = 'translated subtitle'
  for (const placeholder of ['', 'Application', 'blogx - built with NextSpark', 'Some Name - built with NextSpark']) {
    description = placeholder
    expect(siteDescription(fallback)).toBe(fallback)
  }
  description = 'Notes on building things'
  expect(siteDescription(fallback)).toBe('Notes on building things')
})

test('dateModified is never earlier than datePublished (a scheduled post is saved before its date)', () => {
  const base = { id: 'p', userId: null, title: 'T', slug: 't', content: '', excerpt: null, featuredImage: null, category: null, createdAt: '2026-01-01T00:00:00.000Z' }
  const site = { origin: 'https://x.test', description: 'd', author: null }
  const scheduled = postJsonLd({ ...site, post: { ...base, publishedAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z' } })
  expect(scheduled.dateModified).toBe('2026-03-01T00:00:00.000Z')
  const edited = postJsonLd({ ...site, post: { ...base, publishedAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-02-05T00:00:00.000Z' } })
  expect(edited.dateModified).toBe('2026-02-05T00:00:00.000Z')
})
