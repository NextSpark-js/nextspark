-- Migration: 052_subscriptions_paid_needs_live_team.sql
-- Description: A paid subscription cannot be inserted, or moved into active, trialing or past_due, on a team that is deleted (#738).
--
-- TeamService.delete refuses a team whose paid subscription still bills, and soft-deletes the team in a transaction that
-- locks the team row (FOR UPDATE). Every writer that activates a subscription (the Stripe, Polar, Paddle and
-- LemonSqueezy webhooks, SubscriptionService, a project's own code) has to meet that lock, or a canceled paid
-- subscription can be reactivated on a team that is being deleted and the purge then drops the link to the provider's
-- subscription while it keeps charging. The trigger takes the same lock (FOR SHARE) in the writer's transaction and
-- refuses when the team is deleted, so the two serialize whichever goes first.
--
-- Only the move into a billing state is checked: renewals and cancellations of a row that was already billing are not.

CREATE OR REPLACE FUNCTION public.subscriptions_paid_needs_live_team()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  team_deleted TIMESTAMPTZ;
  plan_type TEXT;
BEGIN
  IF NEW.status NOT IN ('active', 'trialing', 'past_due') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status IN ('active', 'trialing', 'past_due')
     AND OLD."planId" IS NOT DISTINCT FROM NEW."planId"
     AND OLD."teamId" IS NOT DISTINCT FROM NEW."teamId" THEN
    RETURN NEW;
  END IF;

  SELECT type INTO plan_type FROM public."plans" WHERE id = NEW."planId";
  IF plan_type IS NULL OR plan_type = 'free' THEN
    RETURN NEW;
  END IF;

  SELECT "deletedAt" INTO team_deleted FROM public."teams" WHERE id = NEW."teamId" FOR SHARE;
  IF team_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'Team % is deleted: a paid subscription cannot be activated on it', NEW."teamId"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_paid_needs_live_team';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS subscriptions_paid_needs_live_team ON public."subscriptions";
CREATE TRIGGER subscriptions_paid_needs_live_team
BEFORE INSERT OR UPDATE OF status, "planId", "teamId" ON public."subscriptions"
FOR EACH ROW EXECUTE FUNCTION public.subscriptions_paid_needs_live_team();
