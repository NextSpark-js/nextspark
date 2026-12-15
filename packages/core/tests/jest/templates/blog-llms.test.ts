/**
 * @jest-environment node
 *
 * /llms.txt and /llms-full.txt (#725): the llmstxt.org shape, and the text of a post as markdown whether it was written
 * as markdown or saved by the editor as HTML.
 */
jest.mock('@/lib/html-content', () => ({ isHtmlContent: (c: string) => /^\s*<(p|h[1-6]|div|ul|ol)[\s>]/i.test(c) }), { virtual: true })

import { buildLlmsFullTxt, buildLlmsTxt, contentToMarkdown } from '../../../templates/projects/blog/lib/llms'

const posts = [
  { title: 'First [post]', slug: 'first-post', excerpt: 'About the first', content: '## Heading\n\nbody **bold**', publishedAt: '2026-02-01T10:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', authorName: 'Lucia' },
  { title: 'Second', slug: 'a slug', excerpt: null, content: '<h2>Part</h2><p>Hello <a href="https://x.test">link</a> &amp; <strong>more</strong></p><ul><li>one</li></ul>', publishedAt: null, createdAt: '2026-01-01T00:00:00.000Z', authorName: null },
]
const base = { name: 'My Blog', description: 'Thoughts', posts, origin: 'https://example.com', basePath: '/b' }

test('llms.txt is the site name, a summary and a link with a one-line note for each post', () => {
  const lines = buildLlmsTxt(base).split('\n')
  expect(lines[0]).toBe('# My Blog')
  expect(lines[2]).toBe('> Thoughts')
  expect(lines).toContain('## Posts')
  expect(lines).toContain('- [First post](https://example.com/b/posts/first-post): About the first')
  // no excerpt: the start of the text stands in, and the slug is encoded
  expect(lines.find(l => l.includes('a%20slug'))).toBe('- [Second](https://example.com/b/posts/a%20slug): Part Hello link(https://x.test) & more one')
})

test('llms-full.txt carries each post as markdown under its title, with url, date and author', () => {
  const text = buildLlmsFullTxt(base)
  expect(text).toContain('# First [post]\n\nURL: https://example.com/b/posts/first-post\nPublished: 2026-02-01\nAuthor: Lucia\n')
  // the post's own headings sit under its title
  expect(text).toContain('### Heading')
  expect(text).toContain('body **bold**')
  expect(text).toContain('## Part\n\nHello [link](https://x.test) & **more**\n\n- one')
  expect(text).toContain('Published: 2026-01-01')
})

test('contentToMarkdown leaves markdown alone and strips what it cannot convert', () => {
  expect(contentToMarkdown('# T\r\n\r\ntext')).toBe('# T\n\ntext')
  expect(contentToMarkdown('<p>a<script>x</script></p>')).not.toContain('<')
})

test('raw html in markdown (a bare first line saved by the editor) is converted outside code, and an autolink or code stays', () => {
  const md = contentToMarkdown('Intro<h2>Title</h2><div>Body <b>bold</b></div>')
  expect(md).toBe('Intro\n\n## Title\n\nBody **bold**')
  expect(md).not.toMatch(/<[a-z]/i)
  const keep = contentToMarkdown('See <https://x.test> and `<header>` here\n\n```html\n<div class="a">x</div>\n```')
  expect(keep).toContain('<https://x.test>')
  expect(keep).toContain('`<header>`')
  expect(keep).toContain('<div class="a">x</div>')
  expect(contentToMarkdown('x <script>alert(1)</script><img src="a.png" onerror="1"> y')).not.toMatch(/<(script|img)/i)
})
