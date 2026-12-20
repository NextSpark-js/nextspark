/**
 * The dashboard home of the blog and productivity templates greets from the message catalogs, not from English text in
 * the page: "Good morning, X" was built in the code, so an es project greeted in English. Real ICU (use-intl), as the app.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTranslator } from 'use-intl/core'

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../templates/projects')
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(TEMPLATES, file), 'utf8'))
const source = (file: string) => fs.readFileSync(path.join(TEMPLATES, file), 'utf8')
const BLOG_PAGE = 'blog/templates/dashboard/(main)/page.tsx'
const PRODUCTIVITY_PAGE = 'productivity/templates/dashboard/(main)/page.tsx'

test('blog: the greeting takes the name as a parameter, in en and es', () => {
  const greeting = (locale: string, key: string, name: string) =>
    createTranslator({ locale, messages: read(`blog/entities/posts/messages/${locale}.json`), namespace: 'dashboard.home' } as never)(key as never, { name })
  assert.equal(greeting('en', 'greetingMorning', 'Ana'), 'Good morning, Ana')
  assert.equal(greeting('en', 'greetingAfternoon', 'Ana'), 'Good afternoon, Ana')
  assert.equal(greeting('en', 'greetingEvening', 'Ana'), 'Good evening, Ana')
  assert.equal(greeting('es', 'greetingMorning', 'Ana'), 'Buenos días, Ana')
  assert.equal(greeting('es', 'greetingAfternoon', 'Ana'), 'Buenas tardes, Ana')
  assert.equal(greeting('es', 'greetingEvening', 'Ana'), 'Buenas noches, Ana')
})

test('blog: every key of the home block exists in en and es, and the page reads no key that is missing', () => {
  const en = read('blog/entities/posts/messages/en.json').dashboard
  const es = read('blog/entities/posts/messages/es.json').dashboard
  const leaves = (node: Record<string, unknown>, prefix = ''): string[] =>
    Object.entries(node).flatMap(([key, value]) => typeof value === 'object' && value ? leaves(value as Record<string, unknown>, `${prefix}${key}.`) : [`${prefix}${key}`])
  assert.deepEqual(leaves(es.home).sort(), leaves(en.home).sort())
  const page = source(BLOG_PAGE)
  for (const [, translator, key] of page.matchAll(/\b(t|tPosts)\('([\w.]+)'/g).map(m => [m[0], m[1], m[2]] as const)) {
    const catalog = translator === 't' ? en.home : en.posts
    assert.ok(key.split('.').reduce((node: any, part) => node?.[part], catalog) !== undefined, `${translator}('${key}') is not in the catalog`)
  }
  for (const key of ['greetingMorning', 'greetingAfternoon', 'greetingEvening']) assert.ok(page.includes(`'${key}'`))
})

test('blog: the page has no English text of its own', () => {
  // without the comments, which name the sections in English
  const page = source(BLOG_PAGE).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const text of ['Good morning', 'Good afternoon', 'Good evening', 'Writer', 'Ready to write', 'Total Posts', 'All time', 'Live on blog', 'In progress',
    'Recent Posts', 'Your latest articles', 'View all', 'No posts yet', 'Start writing', 'Create your first post', 'Untitled', 'Write a new post',
    'Manage posts', 'Edit, publish', 'Start creating', 'View Blog', 'New Post', 'min ago', 'Yesterday', 'days ago']) {
    assert.ok(!page.includes(text), `"${text}" is written in the page`)
  }
})

test('productivity: the same greeting, with and without a name, in en and es', () => {
  const greeting = (locale: string, key: string, name: string) =>
    createTranslator({ locale, messages: read(`productivity/entities/boards/messages/${locale}.json`), namespace: 'dashboard.home' } as never)(key as never, { name })
  assert.equal(greeting('en', 'greetingMorning', 'Ana'), 'Good morning, Ana!')
  assert.equal(greeting('en', 'greetingEvening', 'none'), 'Good evening!')
  assert.equal(greeting('es', 'greetingAfternoon', 'Ana'), '¡Buenas tardes, Ana!')
  assert.equal(greeting('es', 'greetingMorning', 'none'), '¡Buenos días!')
  const page = source(PRODUCTIVITY_PAGE)
  assert.match(page, /useTranslations\('boards\.dashboard\.home'\)/)
  assert.doesNotMatch(page, /'Good (morning|afternoon|evening)'/)
})
