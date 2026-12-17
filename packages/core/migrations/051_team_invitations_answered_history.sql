-- Migration: 051_team_invitations_answered_history.sql
-- Description: an email address can answer more than one invitation to the same team.
--
-- unique_pending_invitation (teamId, email, status) is dropped: it allowed one accepted and one declined row per address
-- and team. The partial unique index idx_unique_pending_invitation (teamId, email) WHERE status = 'pending' (migration
-- 009) keeps one pending invitation per address and team, and stays.
-- Idempotent: the constraint is dropped only when it exists.

ALTER TABLE public."team_invitations" DROP CONSTRAINT IF EXISTS unique_pending_invitation;
