/**
 * What a docs page's HTML carries, through the real remark/rehype pipeline (ESM-only, so outside Jest): an id on every
 * heading so a #anchor link reaches its section.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseMarkdownFile } from '../../src/lib/docs/parser'
import { createHeadingSlugger, slugifyHeading, titleHeadingId } from '../../src/lib/docs/heading-ids'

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

test('the social image is the frontmatter image when it is text, and none otherwise', async () => {
  assert.equal(docImage({ image: ' /docs/cover.png ' }), '/docs/cover.png')
  assert.equal(docImage({ image: 'https://example.com/a.png' }), 'https://example.com/a.png')
  for (const value of [undefined, '', '  ', 42, true, ['/a.png'], { url: '/a.png' }]) assert.equal(docImage({ image: value }), undefined)
  const { metadata } = await parse('---\ntitle: T\nimage: /docs/cover.png\n---\n\nText\n')
  assert.equal(docImage(metadata), '/docs/cover.png')
})
