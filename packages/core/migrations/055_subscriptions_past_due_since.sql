-- Migration: 055_subscriptions_past_due_since.sql
-- Description: subscriptions."pastDueSince" is when the subscription became past_due: its grace period counts from there.
--
-- The lifecycle job counted the grace period from "updatedAt", which any change of the row moves: another failed retry of
-- the provider, or the team cancelling and resuming, started it again. A trigger keeps the column, so every writer (the
-- webhooks of the four gateways, SubscriptionService, a project's own code) is covered:
-- - set when the status becomes past_due, unchanged while it stays past_due, NULL in any other status;
-- - an expired subscription stays expired when its provider reports it past_due again: only a payment, or a new
--   subscription bound to the row, brings it back.
--
-- The rows that are past_due already keep the date the job used until now, "updatedAt".
-- Forward-only and idempotent.

ALTER TABLE public."subscriptions"
  ADD COLUMN IF NOT EXISTS "pastDueSince" TIMESTAMPTZ;

COMMENT ON COLUMN public."subscriptions"."pastDueSince" IS 'When the subscription became past_due; its grace period counts from here. Kept by a trigger, NULL in any other status';

UPDATE public."subscriptions" SET "pastDueSince" = "updatedAt" WHERE status = 'past_due' AND "pastDueSince" IS NULL;

CREATE OR REPLACE FUNCTION public.subscriptions_grace_period()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'expired' AND NEW.status = 'past_due'
     AND OLD."externalSubscriptionId" IS NOT DISTINCT FROM NEW."externalSubscriptionId" THEN
    NEW.status := 'expired';
  END IF;

  IF NEW.status <> 'past_due' THEN
    NEW."pastDueSince" := NULL;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'past_due' THEN
    NEW."pastDueSince" := COALESCE(OLD."pastDueSince", now());
  ELSIF TG_OP = 'UPDATE' THEN
    NEW."pastDueSince" := now();
  ELSE
    NEW."pastDueSince" := COALESCE(NEW."pastDueSince", now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS subscriptions_grace_period ON public."subscriptions";
CREATE TRIGGER subscriptions_grace_period
BEFORE INSERT OR UPDATE ON public."subscriptions"
FOR EACH ROW EXECUTE FUNCTION public.subscriptions_grace_period();
