/** Markdown for user content (#725): links, images and tables render, one h1 at most, stable heading ids, no raw html. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdownToHtml, normalizeHeadings } from '../../src/lib/markdown/render-markdown'

test('renders links, images, tables and code', async () => {
  const html = await markdownToHtml('Intro [a link](https://example.com) and ![alt text](https://x.test/i.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nlet x = 1\n```\n')
  assert.match(html, /<a href="https:\/\/example\.com">a link<\/a>/)
  assert.match(html, /<img src="https:\/\/x\.test\/i\.png" alt="alt text">/)
  assert.match(html, /<table>/)
  assert.match(html, /<pre><code class="language-js">/)
})

test('a # never produces a second h1: every heading moves down and gets a unique id', async () => {
  const html = await markdownToHtml('# Ignored h1\n\n## Second Part\n\ntext\n\n## Second Part\n')
  assert.doesNotMatch(html, /<h1/)
  assert.match(html, /<h2 id="ignored-h1">Ignored h1<\/h2>/)
  assert.match(html, /<h3 id="second-part">Second Part<\/h3>/)
  assert.match(html, /<h3 id="second-part-1">/)
})

test('keeps the levels when there is no h1, and drops raw html', async () => {
  const html = await markdownToHtml('## Uno\n\n<script>globalThis.pwned = 1</script>\n')
  assert.match(html, /<h2 id="uno">Uno<\/h2>/)
  assert.doesNotMatch(html, /<script/)
})

test('normalizeHeadings serves editor html too: h1 becomes h2, an existing id stays, accents fold', () => {
  assert.equal(normalizeHeadings('<h1>Título único</h1><h2 id="mine">X</h2>'), '<h2 id="titulo-unico">Título único</h2><h3 id="mine">X</h3>')
})
