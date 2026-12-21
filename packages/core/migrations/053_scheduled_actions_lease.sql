-- Migration: 053_scheduled_actions_lease.sql
-- Description: scheduled_actions."leaseExpiresAt" is when a claimed (running) action is presumed dead (#740).
--
-- The processor claims a row in one statement (status 'running', attempts + 1) and sets "leaseExpiresAt" to the moment
-- it claimed plus the timeout in force for that action type (the handler's own timeout, else scheduledActions.defaultTimeout)
-- plus a margin. At the start of each run the processor returns the running rows whose lease has passed to 'pending' (when
-- attempts are left) or marks them 'failed'. The lease is stored, not recomputed from the handler registry, so a deploy that
-- changes a handler's timeout or removes the handler cannot make a row that an older instance is still running look expired.
-- A running row without a lease (claimed before this migration) is treated as "startedAt" + the default timeout + the margin.
--
-- - Nullable, no default: a pending, completed or failed row has no lease.
-- - The partial index serves the reaper's lookup of expired leases and stays tiny: only running rows are in it.
-- - RLS and grants are unchanged and cover the column (see 048): the row policy is FOR ALL ... can_bypass_rls() and the
--   privileges of nextspark_app (022) are table-level.
-- Forward-only and idempotent.

ALTER TABLE public."scheduled_actions"
  ADD COLUMN IF NOT EXISTS "leaseExpiresAt" TIMESTAMPTZ;

COMMENT ON COLUMN public."scheduled_actions"."leaseExpiresAt" IS 'When a running action is presumed dead: claim time + the timeout resolved at that moment + a margin. Set by the claim, cleared when the action leaves running. The reaper returns it to pending, or fails it, once this has passed';

CREATE INDEX IF NOT EXISTS idx_scheduled_actions_running_lease
  ON public."scheduled_actions"("leaseExpiresAt")
  WHERE status = 'running';
