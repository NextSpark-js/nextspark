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
  assert.doesNotMatch(JSON.stringify(es), /\bposts?\b/i)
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
  const en = read('messages/en.json').blog.dashboard.posts
  const es = read('messages/es.json').blog.dashboard.posts
  assert.deepEqual(keys(es).sort(), keys(en).sort())
  assert.notEqual(es.bulk.publish, en.bulk.publish)
  assert.notEqual(es.notice.failed, en.notice.failed)
  const page = fs.readFileSync(path.join(BLOG, 'templates/dashboard/(main)/posts/page.tsx'), 'utf8')
  assert.match(page, /useTranslations\('blog\.dashboard\.posts'\)/)
  assert.doesNotMatch(page, />\s*(Publish All|Delete All|Unpublish|Delete|Edit|View Live)\s*</)
  assert.doesNotMatch(page, /Manage and organize|Showing \{|No posts found|just now|Yesterday/i)
})

// #717: unpublishing keeps `publishedAt`, which is only safe while every public read of a post needs status 'published'.
test('every public read of a post requires status published, so a draft that keeps its date is never public (#717)', () => {
  for (const file of ['lib/public-posts.ts', 'config/hooks/proxy.ts', 'api/posts/public/route.ts', 'api/authors/route.ts', 'api/authors/[username]/route.ts']) {
    const source = fs.readFileSync(path.join(BLOG, file), 'utf8')
    assert.match(source, /status\s*=\s*'published'/, `${file} reads posts without the published rule`)
  }
  // the post page read, the related-posts read and the feed read (#721) of the lib each carry it
  const lib = fs.readFileSync(path.join(BLOG, 'lib/public-posts.ts'), 'utf8')
  assert.equal((lib.match(/status = 'published'/g) ?? []).length, 3)
})
