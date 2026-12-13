/**
 * Billing question. Free is the default; freemium and paid are experimental and turn the billing routes on.
 */

import { select } from '@inquirer/prompts'
import { showSection, showInfo } from '../banner.js'
import type { BillingModel } from '../types.js'
import { DEFAULT_BILLING_MODEL } from '../defaults.js'

const BILLING_MODEL_OPTIONS = [
  {
    name: 'Free (No payments)',
    value: 'free' as BillingModel,
    description: 'All features are free. No payment processing needed.',
  },
  {
    name: 'Freemium (Free + Paid tiers) (experimental)',
    value: 'freemium' as BillingModel,
    description: 'Free tier with optional paid upgrades (Free + Pro plans). Turns the billing routes on.',
  },
  {
    name: 'Paid (Subscription required) (experimental)',
    value: 'paid' as BillingModel,
    description: 'Subscription-based access with optional trial period. Turns the billing routes on.',
  },
]

export async function promptBillingConfig(step: number, total: number): Promise<BillingModel> {
  showSection('Billing', step, total)

  const billingModel = await select({
    message: 'What billing model do you want to use?',
    choices: BILLING_MODEL_OPTIONS,
    default: DEFAULT_BILLING_MODEL,
  })

  const selected = BILLING_MODEL_OPTIONS.find(o => o.value === billingModel)
  if (selected) showInfo(selected.description)
  showInfo('You can customize plans, pricing and currency in billing.config.ts')

  return billingModel
}
