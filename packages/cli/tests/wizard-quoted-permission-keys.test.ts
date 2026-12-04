import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { updateEntityPermissions } from '../src/wizard/generators/config-generator.js'
import type { WizardConfig } from '../src/wizard/types.js'

test('an entry whose key is quoted counts as present, and so does a quoted entities object (#652)', async () => {
  for (const quote of ["'", '"']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-quoted-permission-keys-'))
    const previous = process.cwd()
    try {
      fs.mkdirSync(path.join(dir, 'config'))
      const source = [
        'export const PERMISSIONS_CONFIG_OVERRIDES = {',
        `  ${quote}entities${quote}: {`,
        `    ${quote}pages${quote}: [`,
        "      { action: 'list', roles: ['owner'] },",
        '    ],',
        '  },',
        '}',
        '',
      ].join('\n')
      fs.writeFileSync(path.join(dir, 'config/permissions.config.ts'), source)
      process.chdir(dir)
      await updateEntityPermissions({ teamRoles: ['owner', 'admin'], contentFeatures: { pages: true, blog: true } } as WizardConfig)
      const result = fs.readFileSync(path.join(dir, 'config/permissions.config.ts'), 'utf8')
      assert.equal((result.match(/pages['"]?: \[/g) ?? []).length, 1, `${quote} keys: pages is not added twice`)
      assert.match(result, /posts: \[/, 'posts, which the config lacks, is added inside the quoted entities object')
    } finally {
      process.chdir(previous)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})
