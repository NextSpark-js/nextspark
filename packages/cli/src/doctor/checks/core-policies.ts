/**
 * Core policies Health Check
 *
 * Runs core's scripts/db/check-core-policies.mjs against MIGRATE_DATABASE_URL, else DATABASE_URL: a table of core that lacks
 * a policy core's migrations create (a dump restored in part, a DROP POLICY by hand). The expected policies come from the
 * migration files of the installed core, so there is no list here to keep up to date. The script says nothing where it could
 * be wrong (a database half migrated, a table that is not there, a policy the project replaced with one of its own).
 * A core older than this check says nothing about them.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getCoreDir } from '../../utils/paths.js'
import type { HealthCheckResult } from '../index.js'
import { readProjectEnv, resolveDatabaseUrl } from './database.js'

const CODE = 'NS_CORE_POLICY_MISSING'

interface Missing {
  table: string
  policy: string
  command: string
  file: string
}

export async function checkCorePolicies(coreDir = getCoreDir()): Promise<HealthCheckResult> {
  const name = 'Core policies'
  const script = join(coreDir, 'scripts', 'db', 'check-core-policies.mjs')
  if (!existsSync(script)) return { name, status: 'pass', message: 'Not checked: this @nextsparkjs/core has no check for it' }
  const databaseUrl = await resolveDatabaseUrl()
  // the Database check already says when there is no DATABASE_URL
  if (!databaseUrl) return { name, status: 'pass', message: 'Not checked: DATABASE_URL not configured' }

  // The ledger is for the migration role, which is not the one DATABASE_URL connects as after the runtime cutover
  const migrateUrl = process.env.MIGRATE_DATABASE_URL || (await readProjectEnv())['MIGRATE_DATABASE_URL']
  const run = spawnSync(process.execPath, [script], {
    env: { ...process.env, DATABASE_URL: databaseUrl, ...(migrateUrl ? { MIGRATE_DATABASE_URL: migrateUrl } : {}) },
    encoding: 'utf8',
    timeout: 30000,
  })
  const [message = '', json = ''] = (run.stdout || '').trim().split('\n').map(line => line.trim())
  if (run.status === 0) return { name, status: 'pass', message }
  if (run.status === 1) {
    let missing: Missing[] = []
    try {
      const parsed = JSON.parse(json) as Missing[]
      if (Array.isArray(parsed)) missing = parsed.filter(item => item && typeof item.policy === 'string' && typeof item.file === 'string')
    } catch {
      // no list, no verdict
    }
    if (missing.length) {
      const files = [...new Set(missing.map(item => item.file))]
      return {
        name,
        status: 'warn',
        code: CODE,
        message: `${CODE}: ${message}`,
        fix: `Run the CREATE POLICY of ${files.join(', ')} for ${missing.length === 1 ? 'it' : 'them'} (node_modules/@nextsparkjs/core/migrations), as the owner of the table. A policy of your own on the table for the same command already stands in for one that is missing`,
      }
    }
  }
  // the RLS check already warns about a database it cannot read
  return { name, status: 'pass', message: `Not checked: ${message || 'the check did not finish'}` }
}
