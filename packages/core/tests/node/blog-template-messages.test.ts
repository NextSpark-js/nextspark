/**
 * The blog template's Spanish catalog names its entity in Spanish: the public archive reads `entity.plural` for its title,
 * heading and browse line, so an English "Posts" there shows on /posts of an es project (#693).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BLOG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../templates/projects/blog')
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(BLOG, file), 'utf8'))

test('the es posts entity is named in Spanish (#693)', () => {
  const es = read('entities/posts/messages/es.json')
  assert.equal(es.title, 'Publicaciones')
  assert.equal(es.plural, 'Publicaciones')
  assert.equal(es.entity.plural, 'Publicaciones')
  assert.equal(es.entity.singular, 'publicación')
  const { dashboard, ...entity } = es // the dashboard texts have their own tests
  assert.ok(dashboard)
  assert.doesNotMatch(JSON.stringify(entity), /\bposts?\b/i)
})

// #694: the post page renders the title as its h1, so a sample body that opens with `# Title` made two h1.
test('no sample post body opens with its own h1 (#694)', () => {
  const sql = fs.readFileSync(path.join(BLOG, 'migrations/999_theme_sample_data.sql'), 'utf8')
  assert.match(sql, /E'[A-Z][^\n]*\\n\\n## /, 'the sample posts are still there')
  assert.doesNotMatch(sql, /E'#\s/)
})

test('the /authors heading and intro come from the template messages, in en and es (#694)', () => {
  const en = read('messages/en.json').blog.authors
  const es = read('messages/es.json').blog.authors
  assert.equal(en.title, 'Our Authors')
  assert.ok(es.title && es.subtitle && es.title !== en.title && es.subtitle !== en.subtitle)
  const page = fs.readFileSync(path.join(BLOG, 'templates/(public)/authors/page.tsx'), 'utf8')
  assert.match(page, /t\('authors\.title'\)/)
  assert.doesNotMatch(page, /['"]use client['"]/, 'the heading is rendered on the server')
  assert.match(page, /getPublicTranslations\('blog'\)/)
  assert.doesNotMatch(page, /Our Authors|Meet the writers/)
})

test('the author page gets its <title> from a server layout that reads the author name (#694)', () => {
  const layout = fs.readFileSync(path.join(BLOG, 'templates/(public)/author/[username]/layout.tsx'), 'utf8')
  assert.doesNotMatch(layout, /['"]use client['"]/)
  assert.match(layout, /export async function generateMetadata/)
  assert.match(layout, /getAuthorName\(username\)/)
  assert.match(layout, /t\('author\.notFound'\)/)
  assert.doesNotMatch(layout, /Author not found|Posts by/)
  assert.match(layout, /pageMetadata\(\{ title: name/)
  const lib = fs.readFileSync(path.join(BLOG, 'lib/public-posts.ts'), 'utf8')
  assert.match(lib, /export async function getAuthorName[\s\S]*?'use cache'/)
})

// #702: the texts of the public pages that a client component used to hold in English come from the server.
test('the /authors loading text and the footer line are read on the server, in en and es (#702)', () => {
  for (const file of ['messages/en.json', 'messages/es.json']) {
    const blog = read(file).blog
    assert.ok(blog.authors.loading && blog.footer.description, file)
  }
  assert.notEqual(read('messages/es.json').blog.footer.description, read('messages/en.json').blog.footer.description)
  assert.notEqual(read('messages/es.json').blog.authors.loading, read('messages/en.json').blog.authors.loading)
  const page = fs.readFileSync(path.join(BLOG, 'templates/(public)/authors/page.tsx'), 'utf8')
  assert.match(page, /loadingText=\{t\('authors\.loading'\)\}/)
  const layout = fs.readFileSync(path.join(BLOG, 'templates/(public)/layout.tsx'), 'utf8')
  assert.match(layout, /description=\{t\('footer\.description'\)\}/)
  assert.match(layout, /getPublicTranslations\('blog'\)/)
})

// #703: the server already knows whether the author exists, so the page does not fetch for one that does not.
test('the author page answers an unknown author on the server and only a known one gets the fetching profile (#703)', () => {
  const page = fs.readFileSync(path.join(BLOG, 'templates/(public)/author/[username]/page.tsx'), 'utf8')
  assert.doesNotMatch(page, /['"]use client['"]/)
  assert.match(page, /getAuthorName\(username\)/)
  assert.match(page, /if \(name\) \{\s*return \(\s*<AuthorProfile/)
  assert.match(page, /t\('author\.notFound'\)/)
  const profile = fs.readFileSync(path.join(BLOG, 'components/public/AuthorProfile.tsx'), 'utf8')
  assert.match(profile, /^'use client'/m)
  // the name is the one the server shows (the username for an author with no name), never the API's possibly empty one
  assert.doesNotMatch(profile, /author\.name/)
  assert.match(page, /<AuthorProfile\s+username=\{username\}\s+name=\{name\}/)
  assert.match(profile, /fetch\(withBasePath\(`\/api\/authors\//)
  for (const file of ['messages/en.json', 'messages/es.json']) assert.ok(read(file).blog.author.loading, file)
})

// #708: the post page, the footer and the author profile held English text in a project whose language is Spanish.
test('the post page, the footer and the author profile read their texts from the en and es catalogs (#708)', () => {
  const en = read('messages/en.json').blog
  const es = read('messages/es.json').blog
  const get = (catalog: Record<string, unknown>, key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], catalog)
  const sources: Record<string, string[]> = {
    'templates/(public)/posts/[slug]/page.tsx': [
      'Back to Blog', 'Back to all posts', 'min read', '>\\s*Share\\s*<', 'Save\\s*$', 'You might also like', 'More articles',
    ],
    'templates/(public)/layout.tsx': ['Quick Links', 'All rights reserved'],
    'templates/(public)/author/[username]/page.tsx': ['Posts by', 'published post'],
    'components/public/BlogFooter.tsx': ['Quick Links', 'All Posts', 'Connect\\s*$', 'All rights reserved', 'Made with'],
    'components/public/AuthorProfile.tsx': ['published post', 'Posts by', 'No published posts yet'],
    'components/public/AuthorBio.tsx': ['More articles'],
    'components/public/RelatedPosts.tsx': ['min read', 'Related Articles'],
    'components/public/PostCard.tsx': ['Anonymous', 'min read'],
    'templates/(public)/page.tsx': ['Anonymous', 'minReadLabel="', "minReadLabel=\\{'"],
  }
  for (const [file, english] of Object.entries(sources)) {
    const source = fs.readFileSync(path.join(BLOG, file), 'utf8')
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    for (const text of english) assert.doesNotMatch(code, new RegExp(text, 'm'), `${file} still holds "${text}"`)
    for (const [, key] of source.matchAll(/\bt(?:\.raw)?\('([\w.]+)'/g)) {
      assert.ok(get(en, key), `en has ${key}`)
      assert.ok(get(es, key), `es has ${key}`)
      assert.notEqual(get(es, key), get(en, key), `es translates ${key}`)
    }
  }
  const page = fs.readFileSync(path.join(BLOG, 'templates/(public)/posts/[slug]/page.tsx'), 'utf8')
  assert.match(page, /getPublicTranslations\('blog'\)/)
  const layout = fs.readFileSync(path.join(BLOG, 'templates/(public)/layout.tsx'), 'utf8')
  for (const key of ['quickLinks', 'home', 'allPosts', 'dashboard', 'connect', 'rights', 'madeWith', 'by']) assert.match(layout, new RegExp(`t\\('footer\\.${key}'\\)`))
})

// #717: the posts list of the dashboard reads its texts, bulk actions included, from the catalog in en and es.
test('the posts list texts are in the en and es catalogs with the same keys, and the page has no fixed text left (#717)', () => {
  const keys = (node: unknown, prefix = ''): string[] =>
    node && typeof node === 'object'
      ? Object.entries(node).flatMap(([key, value]) => keys(value, `${prefix}${key}.`))
      : [prefix.slice(0, -1)]
  const en = read('entities/posts/messages/en.json').dashboard.posts
  const es = read('entities/posts/messages/es.json').dashboard.posts
  assert.deepEqual(keys(es).sort(), keys(en).sort())
  assert.notEqual(es.bulk.publish, en.bulk.publish)
  assert.notEqual(es.notice.failed, en.notice.failed)
  const page = fs.readFileSync(path.join(BLOG, 'templates/dashboard/(main)/posts/page.tsx'), 'utf8')
  assert.match(page, /useTranslations\('posts\.dashboard\.posts'\)/)
  assert.doesNotMatch(page, />\s*(Publish All|Delete All|Unpublish|Delete|Edit|View Live)\s*</)
  assert.doesNotMatch(page, /Manage and organize|Showing \{|No posts found|just now|Yesterday/i)
})

// #717: unpublishing keeps `publishedAt`, which is only safe while every public read of a post needs status 'published'.
test('every public read of a post requires status published, so a draft that keeps its date is never public (#717)', () => {
  for (const file of ['lib/public-posts.ts', 'config/hooks/proxy.ts', 'api/posts/public/route.ts', 'api/authors/route.ts', 'api/authors/[username]/route.ts']) {
    const source = fs.readFileSync(path.join(BLOG, file), 'utf8')
    assert.match(source, /status\s*=\s*'published'/, `${file} reads posts without the published rule`)
  }
  // the post page read, the related-posts read and the shared rule of the feed (#721) and the category and tag pages each
  // carry it, and those reads use that rule
  const lib = fs.readFileSync(path.join(BLOG, 'lib/public-posts.ts'), 'utf8')
  assert.equal((lib.match(/status = 'published'/g) ?? []).length, 3)
  assert.equal((lib.match(/\$\{PUBLIC_POST\}/g) ?? []).length, 4) // the feed, both lists, and the category's name (a category with no public post is not found)
})

// #717: the create and edit pages of the dashboard, and the editor components they use, read their texts from the catalog in
// en and es. The texts live in the posts entity's messages (`posts.dashboard.*`): the dashboard receives every entity's
// namespace and the public pages do not, so they add nothing to a public route or to the config every route loads.
test('the create and edit pages and the editor components read their texts from posts.dashboard.editor, in en and es (#717)', () => {
  const keys = (node: unknown, prefix = ''): string[] =>
    node && typeof node === 'object'
      ? Object.entries(node).flatMap(([key, value]) => keys(value, `${prefix}${key}.`))
      : [prefix.slice(0, -1)]
  const en = read('entities/posts/messages/en.json')
  const es = read('entities/posts/messages/es.json')
  assert.deepEqual(keys(es.dashboard).sort(), keys(en.dashboard).sort())
  for (const l of ['en', 'es']) {
    const blog = read(`messages/${l}.json`)
    assert.equal(blog.blogDashboard, undefined, 'no dashboard text in a top-level namespace of the template')
    assert.equal(blog.blog.dashboard?.posts, undefined, 'no dashboard text in the public `blog` namespace')
  }
  // every text is translated, not copied (a few are the same word in both languages)
  const at = (node: any, key: string) => key.split('.').reduce((n: any, p) => n[p], node)
  assert.deepEqual(keys(en.dashboard.editor).filter(k => at(en.dashboard.editor, k) === at(es.dashboard.editor, k)), [])
  for (const file of ['templates/dashboard/(main)/posts/create/page.tsx', 'templates/dashboard/(main)/posts/[id]/edit/page.tsx']) {
    const page = fs.readFileSync(path.join(BLOG, file), 'utf8')
    assert.match(page, /useTranslations\('posts\.dashboard\.editor'\)/, file)
    const code = page.replace(/\{\/\*[\s\S]*?\*\/\}|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
    assert.doesNotMatch(code, /Post Settings|Save Draft|Danger Zone|Delete Post|Auto-saved|Failed to (save|load|delete)|Brief description|Show on homepage|Back to Posts|unsaved changes|Publish date|Slug<|Excerpt</, file)
    assert.doesNotMatch(code, /labels=\{\{/, `${file} passes no texts to the components: they read their own`)
  }
  const components = { 'components/editor/WysiwygEditor.tsx': 'toolbar', 'components/editor/FeaturedImageUpload.tsx': 'image', 'components/editor/TaxonomyFields.tsx': '' }
  for (const [file, part] of Object.entries(components)) {
    const source = fs.readFileSync(path.join(BLOG, file), 'utf8')
    assert.match(source, new RegExp(`useTranslations\\('posts\\.dashboard\\.editor${part ? `\\.${part}` : ''}'\\)`), `${file} reads its own texts`)
    assert.doesNotMatch(source, /DEFAULT_LABELS|labels\??:/, `${file} carries no English copy of its texts`)
    for (const [, key] of source.matchAll(/\bt\('([\w.]+)'/g)) assert.ok(at(en.dashboard.editor, part ? `${part}.${key}` : key), `en has ${key}`)
  }
  const config = fs.readFileSync(path.join(BLOG, 'config/app.config.ts'), 'utf8')
  assert.doesNotMatch(config, /clientNamespaces|blogDashboard/, 'the app config reaches every route: a key there costs bytes everywhere')
})

// #717: the category and tag pages and the post's links to them read their titles from the public catalog, in en and es.
test('the category and tag pages have their texts in en and es (#717)', () => {
  const en = read('messages/en.json').blog
  const es = read('messages/es.json').blog
  for (const key of ['category.notFound', 'tag.title', 'tag.notFound']) {
    const [a, b] = key.split('.')
    assert.ok(en[a][b] && es[a][b] && en[a][b] !== es[a][b], key)
  }
  assert.match(en.tag.title, /\{tag\}/)
  assert.match(es.tag.title, /\{tag\}/)
  for (const file of ['templates/(public)/category/[slug]/page.tsx', 'templates/(public)/tag/[tag]/page.tsx']) {
    const page = fs.readFileSync(path.join(BLOG, file), 'utf8')
    assert.doesNotMatch(page, /Posts tagged|Category not found|Tag not found/, file)
  }
  const fields = fs.readFileSync(path.join(BLOG, 'entities/posts/posts.fields.ts'), 'utf8')
  assert.match(fields, /name: 'tags',\s*type: 'tags'/)
  for (const l of ['en', 'es']) assert.ok(read(`entities/posts/messages/${l}.json`).fields.tags.label, l)
})
