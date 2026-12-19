import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkCorePolicies } from '../src/doctor/checks/core-policies.js'

/** A project whose .env has DATABASE_URL, and a core whose check script prints `lines` and exits with `code` (null: core has no script). */
async function doctor(code: number | null, lines: string[] = [], env = 'DATABASE_URL=postgresql://u@127.0.0.1:5432/db\n') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-doctor-policies-'))
  const core = path.join(dir, 'core')
  if (code !== null) {
    fs.mkdirSync(path.join(core, 'scripts/db'), { recursive: true })
    fs.writeFileSync(path.join(core, 'scripts/db/check-core-policies.mjs'), `console.log(${JSON.stringify(lines.join('\n'))}); process.exit(${code})\n`)
  }
  fs.writeFileSync(path.join(dir, '.env'), env)
  const previous = process.cwd()
  const previousUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
  process.chdir(dir)
  try {
    return await checkCorePolicies(core)
  } finally {
    process.chdir(previous)
    if (previousUrl !== undefined) process.env.DATABASE_URL = previousUrl
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const MISSING = [{ table: 'invoices', policy: 'invoices_update_policy', command: 'UPDATE', file: '011_invoices_table.sql' }]

test('doctor warns NS_CORE_POLICY_MISSING with the policy and the migration that creates it, and passes when nothing is missing', async () => {
  const warned = await doctor(1, ['Policies of core are missing: "invoices_update_policy" on invoices', JSON.stringify(MISSING)])
  assert.equal(warned.status, 'warn')
  assert.equal(warned.code, 'NS_CORE_POLICY_MISSING')
  assert.equal(warned.message, 'NS_CORE_POLICY_MISSING: Policies of core are missing: "invoices_update_policy" on invoices')
  assert.match(warned.fix ?? '', /CREATE POLICY of 011_invoices_table\.sql for it/)
  assert.deepEqual(await doctor(0, ['Every policy of core is there']), { name: 'Core policies', status: 'pass', message: 'Every policy of core is there' })
})

test('doctor gives no verdict without a list, on a crash, an unreadable database, no database or an older core', async () => {
  assert.equal((await doctor(1, ['Something broke'])).status, 'pass')
  assert.equal((await doctor(1, ['Policies of core are missing: x', '[]'])).status, 'pass')
  const unreadable = await doctor(2, ['Could not read the policies: connection refused'])
  assert.equal(unreadable.status, 'pass')
  assert.equal(unreadable.message, 'Not checked: Could not read the policies: connection refused')
  assert.equal((await doctor(0, ['x'], '# nothing\n')).status, 'pass')
  assert.match((await doctor(null)).message, /^Not checked/)
})
