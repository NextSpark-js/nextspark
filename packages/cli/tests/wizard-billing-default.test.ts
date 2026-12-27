import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { buildConfig } from '../src/wizard/defaults.js'
import { buildSitemap } from '../../core/src/lib/seo/sitemap.js'
import { nextsparkConfigSource } from '../src/wizard/generators/index.js'

const info = { projectName: 'a', projectSlug: 'a', projectDescription: 'a' }

test('the default answers have no billing', () => {
  const config = buildConfig(info)
  assert.equal(config.billingModel, 'free')
  assert.equal(config.features.billing, false)
})

test('freemium and paid turn billing on, free turns it off: the two cannot contradict each other', () => {
  for (const model of ['free', 'freemium', 'paid'] as const) {
    const config = buildConfig(info, { billingModel: model })
    assert.equal(config.billingModel, model)
    assert.equal(config.features.billing, model !== 'free', model)
  }
})

test('billing left off writes features.billing: false to nextspark.config.ts, and on writes no flag (#425)', () => {
  const off = nextsparkConfigSource({ plugins: [], template: 'starter', version: '1.0.0', billing: false })
  const on = nextsparkConfigSource({ plugins: ['x'], template: 'crm', version: '1.0.0', billing: true })
  assert.match(off, /\n  features: \{ billing: false \},\n/)
  assert.doesNotMatch(on, /features/)
  assert.match(on, /plugins: \["x"\],\n  \/\/ [^\n]*\n  apiDir: 'routes',\n  \/\/ [^\n]*\n  template: \{ name: "crm", version: "1\.0\.0" \},\n\}\)\n$/)
})

test('a new project keeps its Route Handlers out of api/, which Vercel builds as functions of its own (#798)', () => {
  for (const template of ['starter', 'blog', 'crm', 'productivity']) {
    assert.match(nextsparkConfigSource({ plugins: [], template, version: '1.0.0', billing: true }), /\n  apiDir: 'routes',\n/, template)
    assert.equal(existsSync(new URL(`../../core/templates/projects/${template}/api`, import.meta.url)), false, template)
  }
})

test('the file says template.version is the version the project was created with: update-core leaves it as it is', () => {
  assert.match(nextsparkConfigSource({ plugins: [], template: 'starter', version: '1.0.0', billing: true }), /\n  \/\/ the template and the version this project was created with: [^\n]*update-core leaves it as it is\n  template:/)
})

test('a blog project keeps /posts out of its sitemap: the home is the archive its canonical points to (#725)', () => {
  const blog = nextsparkConfigSource({ plugins: [], template: 'blog', version: '1.0.0', billing: true })
  assert.match(blog, /\n  sitemap: \{ exclude: \['\/posts', '\/posts\/page\/\*'\] \},\n  \/\/ [^\n]*\n  template: \{ name: "blog"/)
  for (const template of ['starter', 'crm', 'productivity']) {
    assert.doesNotMatch(nextsparkConfigSource({ plugins: [], template, version: '1.0.0', billing: true }), /sitemap/, template)
  }
})

test('the exclude the wizard writes for a blog keeps /posts and the noindex /posts/page/* out of the sitemap, and nothing else (#725)', () => {
  const source = nextsparkConfigSource({ plugins: [], template: 'blog', version: '1.0.0', billing: true })
  const exclude = JSON.parse(source.match(/exclude: (\[.*?\])/)![1].replace(/'/g, '"')) as string[]
  const urls = buildSitemap({ origin: 'https://x.test', exclude, staticPaths: ['/', '/authors', '/posts', '/posts/page/search', '/posts/page/2', '/posts/a-post', '/page/2'] }).map(entry => entry.url)
  assert.deepEqual(urls, ['https://x.test/', 'https://x.test/authors', 'https://x.test/posts/a-post', 'https://x.test/page/2'])
})
