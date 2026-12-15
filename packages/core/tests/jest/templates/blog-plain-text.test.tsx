/**
 * @jest-environment node
 *
 * The automatic description and the feed summary (#725): tags out, entities decoded once, and the output still escaped
 * by whoever prints it (React for the meta tags, the JSON-LD element, the feed's escapeXml).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { JsonLd } from '../../../src/lib/seo/json-ld'
import { plainText } from '../../../templates/projects/blog/lib/plain-text'
import { buildFeed } from '../../../templates/projects/blog/lib/feed'

jest.mock('@/lib/plain-text', () => jest.requireActual('../../../templates/projects/blog/lib/plain-text'), { virtual: true })

const item = (content: string) => ({ id: '1', title: 'T', slug: 't', excerpt: null, content, publishedAt: '2026-02-01T10:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' })

test('an entity of the editor reads as its character', () => {
  expect(plainText('<p>R&amp;D &quot;lab&quot;&nbsp;it&#39;s</p>')).toBe('R&D "lab" it\'s')
})

test('entities are decoded once: &amp;lt; is &lt;, never <', () => {
  expect(plainText('<p>&amp;lt;b&amp;gt;</p>')).toBe('&lt;b&gt;')
})

test('a decoded <script> is text where it is printed, never a tag', () => {
  const text = plainText('<p>&lt;script&gt;alert(1)&lt;/script&gt; R&amp;D</p>')
  expect(text).toBe('<script>alert(1)</script> R&D')
  expect(renderToStaticMarkup(<meta name="description" content={text} />)).not.toContain('<script>')
  const ld = renderToStaticMarkup(<JsonLd data={{ description: text }} />)
  expect(ld.match(/<script/g)).toHaveLength(1)
  expect(ld).not.toContain('alert(1)</script>')
  const xml = buildFeed({ posts: [item('<p>&lt;script&gt;alert(1)&lt;/script&gt; R&amp;D</p>')], origin: 'https://b.example' })
  expect(xml).toContain('&lt;script&gt;alert(1)&lt;/script&gt; R&amp;D')
  expect(xml).not.toContain('<script>')
})

test('the feed summary shows R&D once escaped, not R&amp;amp;D', () => {
  const xml = buildFeed({ posts: [item('<p>R&amp;D</p>')], origin: 'https://b.example' })
  expect(xml).toContain('<description>R&amp;D</description>')
})
