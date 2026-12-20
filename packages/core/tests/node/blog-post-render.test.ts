/**
 * The post body as the page renders it (#725), with the REAL markdown renderer and the REAL sanitizer: what Chrome's editor
 * saves (a bare first line before the first tag) keeps its tags, markdown that mentions a tag stays markdown, and nothing
 * executable survives on either path. `renderPostContent` itself needs Next's cache, so the same two branches are composed here;
 * a source check ties this composition to the file.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { markdownToHtml, normalizeHeadings } from '../../src/lib/markdown/render-markdown'
import { sanitizeBlockHtml } from '../../src/lib/blocks/sanitize-html'
import { isHtmlContent } from '../../templates/projects/blog/lib/html-content'

const render = async (content: string) =>
  sanitizeBlockHtml(isHtmlContent(content) ? normalizeHeadings(content) : await markdownToHtml(content.replace(/\r\n/g, '\n'), { allowHtml: true }))

test('the render composition is the one of lib/post-content.ts', () => {
  const src = fs.readFileSync(new URL('../../templates/projects/blog/lib/post-content.ts', import.meta.url), 'utf8')
  assert.match(src, /isHtmlContent\(content\) \? normalizeHeadings\(content\) : markdownToHtml\(content\.replace\(\/\\r\\n\/g, '\\n'\), \{ allowHtml: true \}\)/)
  const page = fs.readFileSync(new URL('../../templates/projects/blog/templates/(public)/posts/[slug]/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /lazyImages\(sanitizeBlockHtml\(bodyHtml\)\)/)
})

test('what Chrome\'s editor saves with a bare first line keeps its blocks, bold, link and image', async () => {
  let html = await render('First line<div>Second <b>bold</b></div>')
  assert.match(html, /<p>First line<\/p>/)
  assert.match(html, /<div>Second <b>bold<\/b><\/div>/)
  html = await render('Intro<h2>Title</h2><div>Body</div>')
  assert.match(html, /<h2 id="title">Title<\/h2>/)
  assert.match(html, /<div>Body<\/div>/)
  assert.match(await render('See&nbsp;<a href="https://example.com">here</a>'), /<a href="https:\/\/example\.com">here<\/a>/)
  assert.equal(await render('<img src="/a.png" alt="a">'), '<img src="/a.png" alt="a" />')
})

test('a post saved by the editor that starts with a block tag is its html, with one h1 at most and heading ids', async () => {
  const saved = '<h1>Big</h1><p>Hi <b>there</b></p><h2>Part</h2><div>x</div>'
  assert.equal(await render(saved), sanitizeBlockHtml(normalizeHeadings(saved)))
  const html = await render(saved)
  assert.doesNotMatch(html, /<h1/)
  assert.match(html, /<h2 id="big">Big<\/h2>/)
  assert.match(html, /<h3 id="part">Part<\/h3>/)
})

test('markdown that mentions a tag in inline code or a fenced block stays markdown', async () => {
  const html = await render('# Intro\n\nUse `<header>` for the top, see [the docs](https://example.com).\n\n```html\n<div onclick="x()">hi</div>\n```\n')
  assert.match(html, /<code>&lt;header&gt;<\/code>/)
  assert.match(html, /<a href="https:\/\/example\.com">the docs<\/a>/)
  assert.match(html, /<pre><code class="language-html">&lt;div onclick="x\(\)"&gt;hi&lt;\/div&gt;/)
  assert.doesNotMatch(html, /<header|<div onclick/)
})

test('onerror, script and javascript: are removed on the html path and on the markdown path', async () => {
  const evil = '<img src=x onerror=alert(1)><script>alert(1)</script><a href="javascript:alert(1)">y</a><svg onload=alert(1)></svg>'
  for (const content of [`<p>x ${evil}</p>`, `bare text ${evil}`, `${evil}\n\n[z](javascript:alert(1))`, 'x\n\n<script>alert(1)</script>\n\ny']) {
    const html = await render(content)
    assert.doesNotMatch(html, /onerror|onload|<script|<svg|javascript:/i, content)
  }
})

test('markdownToHtml drops raw html unless allowHtml is asked for', async () => {
  assert.doesNotMatch(await markdownToHtml('Intro<h2>T</h2><script>1</script>'), /<h2|<script/)
  assert.match(await markdownToHtml('Intro<h2>T</h2>', { allowHtml: true }), /<h2/)
})

// What main showed for these: the saved text as it is (HTML through the sanitizer). Ids are the only addition of #725.
const main = (saved: string) => sanitizeBlockHtml(saved)
const noIds = (html: string) => html.replace(/ id="[^"]*"/g, '')

test('editor content whose first line is bare text comes out as main showed it, whatever markdown would read in it', async () => {
  for (const saved of [
    'Run this<h2>Install</h2><pre>ls *.ts *.js __init__ [a](b)</pre>',
    '2026. A year<h2>T</h2><div>x</div>',
    '# Big<h2>T</h2><div>x</div>',
    '1. first<div>x</div><h2>T</h2>',
    'a*b*c<h2>T</h2><div>x</div>',
    'snake_case_name<h2>T</h2><div>2 * 3 * 4</div>',
  ]) {
    assert.equal(isHtmlContent(saved), true, saved)
    assert.equal(noIds(await render(saved)), main(saved), saved)
  }
  const code = await render('Run this<h2>Install</h2><pre>ls *.ts *.js __init__ [a](b)</pre>')
  assert.doesNotMatch(code, /<strong>|<a /)
})

test('multi-line markdown that mentions a tag in code is still markdown, one-line markdown with a raw h2 p or hr is html as on main', async () => {
  const md = '# Intro\n\nUse `<header>` and `<h2>` here, see [docs](https://example.com).\n\n* one\n* two'
  assert.equal(isHtmlContent(md), false)
  const html = await render(md)
  assert.match(html, /<code>&lt;header&gt;<\/code>/)
  assert.match(html, /<a href="https:\/\/example\.com">docs<\/a>/)
  assert.match(html, /<ul>/)
  assert.equal(isHtmlContent('Use `<h2>` in code, see [a](b)'), false) // inside backticks it is not a tag
  assert.equal(isHtmlContent('A line of *markdown* with a <hr> in it'), true)
  assert.equal(isHtmlContent('Pasted\n<h2>Title</h2>'), false) // pasted HTML with a line break: allowHtml keeps its tags
  assert.match(await render('Pasted\n<h2>Title</h2>\n\nmore'), /<h2 id="title">Title<\/h2>/)
})

test('text that markdown reads as syntax: the ones that stay as typed', async () => {
  for (const [typed, expected] of [
    ['snake_case_name<div>x</div>', /<p>snake_case_name<\/p>/],
    ['2 * 3 * 4<div>x</div>', /<p>2 \* 3 \* 4<\/p>/],
  ] as const) assert.match(await render(typed), expected, typed)
})
