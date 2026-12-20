import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { archivesInPlaceOn, h1InHiddenSegment, judge, readMetadata, verifyPublicMetadata } from './verify-public-metadata.mjs'

const head = ({ title, path, desc = 'A description', og = true, canonical = true }) =>
  `<html><head><title>${title}</title>` +
  (canonical ? `<link rel="canonical" href="https://app.example${path}"/>` : '') +
  (og ? `<meta property="og:title" content="${title}"/><meta property="og:description" content="${desc}"/>` : '') +
  '</head><body></body></html>'

test('reads the title, canonical and og tags, whatever the attribute order', () => {
  const html = '<title>A &amp; B</title><link href="https://x.example/a" rel="canonical"/><meta content="T" property="og:title"/><meta property="og:description" content="D"/>'
  assert.deepEqual(readMetadata(html), { title: 'A & B', canonical: 'https://x.example/a', ogTitle: 'T', ogDescription: 'D' })
  assert.deepEqual(readMetadata('<title>x</title>'), { title: 'x', canonical: null, ogTitle: null, ogDescription: null })
})

test('flags what #365 describes: shared title, no canonical, no og tags', () => {
  const page = (path, html) => ({ path, ...readMetadata(html) })
  assert.deepEqual(judge([page('/', head({ title: 'Home', path: '/' })), page('/support', head({ title: 'Support', path: '/support' }))]), [])
  const bad = judge([page('/', head({ title: 'App', path: '/', canonical: false, og: false })), page('/support', head({ title: 'App', path: '/support' }))])
  assert.ok(bad.includes('/: no canonical link'))
  assert.ok(bad.includes('/: no og:title'))
  assert.ok(bad.includes('/: no og:description'))
  assert.ok(bad.some(p => /^\/support: shares the title "App" with \//.test(p)))
  assert.ok(judge([page('/docs', head({ title: 'Docs', path: '/support' }))])[0].includes("not this page's URL"))
  assert.ok(judge([{ path: '/x', title: 'X', canonical: '/x', ogTitle: 'X', ogDescription: 'D' }])[0].includes('not an absolute URL'))
})

test('requests every path of a running server', async t => {
  const server = createServer((req, res) => {
    const title = req.url === '/' ? 'Home' : req.url.slice(1)
    res.writeHead(200).end(head({ title, path: req.url }))
  })
  await new Promise(resolve => server.listen(0, resolve))
  t.after(() => server.close())
  const result = await verifyPublicMetadata({ baseUrl: `http://localhost:${server.address().port}` })
  assert.equal(result.ok, true, result.problems.join('\n'))
  assert.equal(result.pages.length, 4)
})

test('flags a page whose <h1> is in the hidden segment React writes for a large Suspense boundary (#724)', async t => {
  const inPlace = '<body><main><h1>Posts</h1></main><footer></footer></body>'
  const moved = '<body><main><!--$?--><template id="B:0"></template><!--/$--></main><footer></footer><div hidden id="S:0"><h1>Posts</h1></div><script>$RC("B:0","S:0")</script></body>'
  assert.equal(h1InHiddenSegment(inPlace), false)
  assert.equal(h1InHiddenSegment(moved), true)
  assert.equal(h1InHiddenSegment('<body><h1>A</h1><div hidden id="S:1"><p>x</p></div></body>'), false, 'a hidden segment after an h1 in place is not the h1 moved')
  assert.equal(h1InHiddenSegment('<body><main><div hidden id="S:0"><div><p>small</p></div></div><h1>A</h1></main></body>'), false, 'a small hidden segment before an h1 in place is not the h1 moved')
  assert.equal(h1InHiddenSegment('<body><div hidden id="S:0"><div><p>x</p></div><section><h1>A</h1></section></div></body>'), true, 'an h1 inside the segment, after a nested div')
  const server = createServer((req, res) => {
    const title = req.url === '/' ? 'Home' : req.url.slice(1)
    res.writeHead(200).end(head({ title, path: req.url }) + (req.url === '/blog' ? moved : inPlace))
  })
  await new Promise(resolve => server.listen(0, resolve))
  t.after(() => server.close())
  const baseUrl = `http://localhost:${server.address().port}`
  const result = await verifyPublicMetadata({ baseUrl, inPlace: true })
  assert.equal(result.ok, false)
  assert.deepEqual(result.problems.map(problem => problem.split(':')[0]), ['/blog'])
  // a project with the option off (the default) has its large pages there by design
  assert.equal((await verifyPublicMetadata({ baseUrl })).ok, true)
})

test('archivesInPlaceOn reads the literal true in the project config only', t => {
  const dir = mkdtempSync(join(tmpdir(), 'inplace-'))
  t.after(() => rmSync(dir, { recursive: true }))
  mkdirSync(join(dir, 'config'))
  const write = text => writeFileSync(join(dir, 'config', 'app.config.ts'), text)
  assert.equal(archivesInPlaceOn(dir), false, 'no config')
  write('export const APP_CONFIG_OVERRIDES = {\n  publicArchivesInPlace: true,\n}\n')
  assert.equal(archivesInPlaceOn(dir), true)
  write('export const APP_CONFIG_OVERRIDES = {\n  // publicArchivesInPlace: true,\n  publicArchivesInPlace: false,\n}\n')
  assert.equal(archivesInPlaceOn(dir), false)
})
