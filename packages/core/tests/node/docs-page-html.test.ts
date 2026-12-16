/**
 * What a docs page's HTML carries, through the real remark/rehype pipeline (ESM-only, so outside Jest): an id on every
 * heading so a #anchor link reaches its section, and the first paragraph as the description of a page with none.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseMarkdownFile } from '../../src/lib/docs/parser'
import { createHeadingSlugger, slugifyHeading, titleHeadingId } from '../../src/lib/docs/heading-ids'
import { summarize } from '../../src/lib/docs/summary'
import { docDescription } from '../../src/lib/docs/page-meta'

async function parse(markdown: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-docs-'))
  const file = path.join(dir, 'page.md')
  fs.writeFileSync(file, markdown)
  return parseMarkdownFile(file)
}

test('every heading has the id GitHub gives it, a repeated one with -1, -2', async () => {
  const { html } = await parse('---\ntitle: T\n---\n\n## Hello, World!\n\n### Setup\n\n### Setup\n\n### Setup\n\n## `Config` file_name\n\n## Ünïcode título\n')
  const ids = [...html.matchAll(/<h[1-6] id="([^"]*)"/g)].map(match => match[1])
  assert.deepEqual(ids, ['hello-world', 'setup', 'setup-1', 'setup-2', 'config-file_name', 'ünïcode-título'])
})

test('a heading written as setup-1 does not collide with the second setup', () => {
  const slug = createHeadingSlugger()
  assert.deepEqual(['Setup', 'Setup-1', 'Setup'].map(slug), ['setup', 'setup-1', 'setup-2'])
  assert.equal(slugifyHeading('  What is `x`?  '), 'what-is-x')
})

test('a combining mark stays in the id, a heading with no text has one, and the title counts for the repeats', async () => {
  assert.equal(slugifyHeading('e\u0301 caf\u00e9'), 'e\u0301-caf\u00e9')
  assert.equal(slugifyHeading('\u0939\u093f\u0928\u094d\u0926\u0940'), '\u0939\u093f\u0928\u094d\u0926\u0940')
  const { html } = await parse('---\ntitle: Setup\n---\n\n## Setup\n\n## ***\n\n## `` ``\n\n## Setup\n')
  const ids = [...html.matchAll(/<h[1-6] id="([^"]*)"/g)].map(match => match[1])
  assert.deepEqual(ids, ['setup-1', 'section', 'section-1', 'setup-2'])
  assert.equal(titleHeadingId('Setup'), 'setup')
})

test('the summary is the first paragraph as plain text, cut near 160 characters at a word', async () => {
  const long = 'word '.repeat(60).trim()
  const { summary } = await parse(`---\ntitle: T\n---\n\n# T\n\n![badge](x.png)\n\nThe **first** paragraph, with \`code\`, a [link](http://example.com) and <b>html</b>.\n\n${long}\n`)
  assert.equal(summary, 'The first paragraph, with code, a link and html.')
  const cut = summarize(long)
  assert.ok(cut.length <= 161 && cut.endsWith('word…'), cut)
  assert.equal(summarize('short text'), 'short text')
  // a text whose 160th character is inside a word is cut before that word, not through it
  // (9 characters a word with its space: 160 = 17 * 9 + 7, so the limit falls on the last letter of a word)
  const words = summarize('abcdefgh '.repeat(30))
  assert.ok(words.endsWith('abcdefgh…') && words.replace('…', '').split(' ').every(word => word === 'abcdefgh'), words)
  // a text with no spaces (Chinese) is cut by characters: a character outside the BMP is not split in two
  const wide = summarize('\u{20bb7}'.repeat(200))
  assert.equal(Array.from(wide).length, 161)
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(wide) && !/(?<![\ud800-\udbff])[\udc00-\udfff]/.test(wide))
  assert.equal((await parse('# Only a heading\n\n```js\ncode\n```\n')).summary, '')
})

test('the description is the frontmatter first, the first paragraph next, the generic text last; a value that is not text is ignored', () => {
  assert.equal(docDescription({ description: ' Own text ' }, 'First paragraph', 'Generic'), 'Own text')
  assert.equal(docDescription({}, 'First paragraph', 'Generic'), 'First paragraph')
  assert.equal(docDescription({ description: 42 }, '', 'Generic'), 'Generic')
})
