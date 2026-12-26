/**
 * The "plans" row of a plan of the billing config.
 *
 * Subscriptions reference a plan by the id of its row, and nothing else writes the plans of `config/billing.config.ts`
 * to the database: the row is created the first time a team needs it (a new team's default plan, a payment, a plan
 * change). A row that is already there, seeded by a migration or edited by hand, is left as it is.
 */

import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { queryOne } from '../db'

export interface PlanRow {
  id: string
  type: string
}

type QueryOne = <T>(text: string, params?: unknown[]) => Promise<T | null>

/**
 * The row of the plan `slug`, created from the billing config when it is missing. Null when neither has the plan.
 * `run` is the caller's transaction, on the service connection: row level security lets no user write a plan.
 */
export async function planRowOf(slug: string, run: QueryOne = queryOne): Promise<PlanRow | null> {
  const find = () => run<PlanRow>(`SELECT id, type FROM "plans" WHERE slug = $1`, [slug])
  const found = await find()
  if (found) return found

  const sortOrder = BILLING_REGISTRY.plans.findIndex(p => p.slug === slug)
  const plan = BILLING_REGISTRY.plans[sortOrder]
  if (!plan) return null

  const created = await run<PlanRow>(
    `INSERT INTO "plans" (slug, name, type, visibility, "priceMonthly", "priceYearly", currency, "trialDays", features, limits, "sortOrder")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (slug) DO NOTHING
     RETURNING id, type`,
    [
      slug,
      // The config's name is a message key, and this column is shown as it is (superadmin)
      slug.charAt(0).toUpperCase() + slug.slice(1),
      plan.type,
      plan.visibility ?? 'public',
      plan.price?.monthly ?? null,
      plan.price?.yearly ?? null,
      BILLING_REGISTRY.currency ?? 'usd',
      plan.trialDays ?? 0,
      JSON.stringify(plan.features),
      JSON.stringify(plan.limits),
      sortOrder,
    ]
  )
  // Null: another transaction created it meanwhile
  return created ?? find()
}
