/**
 * App role Health Check
 *
 * Runs core's scripts/db/check-app-role.mjs against DATABASE_URL: the policies are written TO authenticated, so
 * nextspark_app has to be a member of it that inherits (migration 022 skips that GRANT when the migration role cannot
 * run it), and a database restored into a cluster without authenticated or anon has lost the policies that name them.
 * Missing roles or policies are a warning that says what to do; the check never says whether this connection works.
 * A core older than this check says nothing about them.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getCoreDir } from '../../utils/paths.js'
import type { HealthCheckResult } from '../index.js'
import { resolveDatabaseUrl } from './database.js'

const CODE = 'NS_APP_ROLE_NOT_AUTHENTICATED'
const MISSING_CODE = 'NS_APP_ROLE_MISSING'

export async function checkAppRole(coreDir = getCoreDir()): Promise<HealthCheckResult> {
  const name = 'App role'
  const script = join(coreDir, 'scripts', 'db', 'check-app-role.mjs')
  if (!existsSync(script)) return { name, status: 'pass', message: 'Not checked: this @nextsparkjs/core has no check for it' }
  const databaseUrl = await resolveDatabaseUrl()
  // the Database check already says when there is no DATABASE_URL
  if (!databaseUrl) return { name, status: 'pass', message: 'Not checked: DATABASE_URL not configured' }

  const run = spawnSync(process.execPath, [script], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: 'utf8',
    timeout: 30000,
  })
  const [message = '', statement = ''] = (run.stdout || '').trim().split('\n').map(line => line.trim())
  if (run.status === 0) return { name, status: 'pass', message }
  // exit 1 with no statement is not a verdict (a crash also exits 1): never a warning with an empty fix
  if (run.status === 1 && statement) {
    return {
      name,
      status: 'warn',
      code: CODE,
      message: `${CODE}: ${message}`,
      fix: `As a superuser, run: ${statement}`,
    }
  }
  // exit 4: roles or policies are missing. A warning only: it says what is missing, not whether this connection works.
  // As with exit 1, no statement means no verdict.
  if (run.status === 4 && statement) {
    return {
      name,
      status: 'warn',
      code: MISSING_CODE,
      message: `${MISSING_CODE}: ${message}`,
      fix: statement,
    }
  }
  // the RLS check already warns about a database it cannot read
  return { name, status: 'pass', message: `Not checked: ${message || 'the check did not finish'}` }
}
