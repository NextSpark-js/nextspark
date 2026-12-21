import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { updateBillingConfig } from '../src/wizard/generators/theme-renamer.js'
import { silenceConsoleOutput } from './quiet-console.js'

silenceConsoleOutput()

const TEMPLATES = path.resolve(import.meta.dirname, '../../core/templates/projects')

/**
 * #739: the wizard writes `defaultPlan` with the plans of the billing model. `paid` has no plan without payment,
 * so `defaultPlan` is `null`; `free` and `freemium` keep `'free'`.
 */
for (const [model, expected] of [['free', /defaultPlan: 'free'/], ['freemium', /defaultPlan: 'free'/], ['paid', /defaultPlan: null/]] as const) {
  test(`the ${model} billing model writes ${expected.source} to billing.config.ts (#739)`, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-billing-default-'))
    fs.mkdirSync(path.join(root, 'config'))
    const file = path.join(root, 'config', 'billing.config.ts')
    fs.copyFileSync(path.join(TEMPLATES, 'starter', 'config', 'billing.config.ts'), file)
    const previous = process.cwd()
    process.chdir(root)
    try {
      await updateBillingConfig({ billingModel: model, currency: 'usd' } as never)
      const config = fs.readFileSync(file, 'utf8')
      assert.match(config, expected)
      assert.equal((config.match(/defaultPlan:/g) ?? []).length, 1)
    } finally {
      process.chdir(previous)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
}
