/**
 * @jest-environment node
 *
 * /llms.txt and /llms-full.txt (#725): the llmstxt.org shape, and the text of a post as markdown whether it was written
 * as markdown or saved by the editor as HTML.
 */
jest.mock('@/lib/html-content', () => jest.requireActual('../../../templates/projects/blog/lib/html-content'), { virtual: true })

jest.mock('@/lib/plain-text', () => jest.requireActual('../../../templates/projects/blog/lib/plain-text'), { virtual: true })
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

test('code is left as written: ~~~ fences, fences of four or more backticks holding a shorter one, double-backtick spans', () => {
  const tilde = contentToMarkdown('a <b>x</b>\n\n~~~html\n<div class="a">x</div>\n~~~\n\nb <i>y</i>')
  expect(tilde).toContain('~~~html\n<div class="a">x</div>\n~~~')
  expect(tilde).toContain('a **x**')
  expect(tilde).toContain('b *y*')
  const long = contentToMarkdown('a\n\n````md\n```html\n<p>x</p>\n```\n````\n\nz <b>w</b>')
  expect(long).toContain('````md\n```html\n<p>x</p>\n```\n````')
  expect(long).toContain('z **w**')
  expect(contentToMarkdown('Use ``<b>x`<i>y</i>`` and <u>u</u>')).toBe('Use ``<b>x`<i>y</i>`` and u')
})

test('indented blocks and unclosed fences are not recognised as code: their tags are converted', () => {
  expect(contentToMarkdown('a\n\n```\n<div>open</div>\n\n<b>x</b>')).not.toMatch(/<(div|b)>/)
  expect(contentToMarkdown('    <div>indented</div>\n\nz')).not.toMatch(/<div>/)
})

test('editor content with a bare first line is converted whole, with a code span inside a tag', () => {
  expect(contentToMarkdown('Intro<h2>Use `npm` now</h2>')).toBe('Intro\n\n## Use `npm` now')
})

test('a code block of the editor keeps its lines: <br> inside <pre> is a line break (#725)', () => {
  const md = contentToMarkdown('<p>Run:</p><pre># install<br>npm i x &lt;y&gt;<br><br>done</pre>')
  expect(md).toBe('Run:\n\n```\n# install\nnpm i x <y>\n\ndone\n```')
  expect(contentToMarkdown('Intro<h2>T</h2><pre>a<br/>b</pre>')).toContain('```\na\nb\n```')
})

test('llms-full.txt lowers the post\'s headings but not a # comment inside a code fence', () => {
  const text = buildLlmsFullTxt({
    ...base,
    posts: [{ title: 'T', slug: 's', excerpt: null, content: '# Head\n\n```sh\n# install\nnpm i\n```\n\n~~~\n# tilde\n~~~\n\n## Two', publishedAt: null, createdAt: '2026-01-01T00:00:00.000Z', authorName: null }],
  })
  expect(text).toContain('\n## Head\n')
  expect(text).toContain('\n### Two\n')
  expect(text).toContain('```sh\n# install\nnpm i\n```')
  expect(text).toContain('~~~\n# tilde\n~~~')
  expect(text).not.toContain('## install')
})
