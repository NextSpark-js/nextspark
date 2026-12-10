import assert from 'node:assert/strict'
import test from 'node:test'
import { ledgerRow } from './ledger-rows.mjs'

const before = { id: 3, filename: '003_user_metas.sql', executed_at: '2026-01-01T00:00:00Z' }
const hash = 'a'.repeat(64)

test('a row that gained content_hash (filled in or null) is the row it was', () => {
  assert.equal(ledgerRow('_migrations', { ...before, content_hash: hash }), ledgerRow('_migrations', before))
  assert.equal(ledgerRow('_migrations', { ...before, content_hash: null }), ledgerRow('_migrations', before))
})

test('ids, timestamps and column order are not part of the row', () => {
  assert.equal(ledgerRow('_migrations', { executed_at: 'x', filename: '003_user_metas.sql', id: 99 }), ledgerRow('_migrations', before))
})

test('a renamed file, another table or another value in a column the row had is a different row', () => {
  assert.notEqual(ledgerRow('_migrations', { ...before, filename: '003_renamed.sql', content_hash: hash }), ledgerRow('_migrations', before))
  assert.notEqual(ledgerRow('_entity_migrations', before), ledgerRow('_migrations', before))
  const entity = { entity_name: 'tasks', filename: '001.sql', source_type: 'theme' }
  assert.notEqual(ledgerRow('_entity_migrations', { ...entity, source_type: 'plugin', content_hash: hash }), ledgerRow('_entity_migrations', entity))
})

test('a new column other than content_hash, and a content_hash that is not a hash, are not accepted', () => {
  assert.notEqual(ledgerRow('_migrations', { ...before, checksum: hash }), ledgerRow('_migrations', before))
  assert.throws(() => ledgerRow('_migrations', { ...before, content_hash: 'not a hash' }), /neither null nor a SHA-256/)
  assert.throws(() => ledgerRow('_migrations', { ...before, content_hash: '' }), /neither null nor a SHA-256/)
})
