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
