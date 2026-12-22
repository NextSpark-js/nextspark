-- Migration: 100_personal_teams_subscriptions_sample_data.sql
-- nextspark:sample-data
-- Description: the personal sample teams that 092_billing_sample_data.sql left without a subscription get the free plan
--
-- 092 says a trigger, create_default_subscription, gives every team one. There is no such trigger: the app creates the
-- subscription when it creates a team. A team inserted by a migration with none is refused every create that a plan
-- limits (429 QUOTA_EXCEEDED). A team that has an active subscription by now keeps it.

INSERT INTO public."subscriptions" (
  id, "teamId", "planId", status, "currentPeriodStart", "currentPeriodEnd", "billingInterval", "createdAt"
)
SELECT 'sub-' || substr(t.id, 6), t.id, p.id, 'active', NOW(), NOW() + INTERVAL '100 years', 'monthly', NOW()
FROM public."teams" t
JOIN public."plans" p ON p.slug = 'free'
WHERE t.id IN (
    'team-personal-james-002',
    'team-personal-diego-003',
    'team-personal-michael-004',
    'team-personal-ana-005',
    'team-personal-emily-006',
    'team-personal-sofia-007',
    'team-personal-sarah-008'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public."subscriptions" s
    WHERE s."teamId" = t.id AND s.status IN ('active', 'trialing', 'past_due')
  )
ON CONFLICT (id) DO NOTHING;
