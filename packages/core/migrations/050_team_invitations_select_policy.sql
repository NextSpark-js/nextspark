-- Migration: 050_team_invitations_select_policy.sql
-- Description: who sees a team's invitations: the invitee, and the owners and admins of the team.
--
-- invitations_select_policy follows the update and delete policies of the table: a row is visible to the person it
-- is addressed to (their email, compared without case) and to the owners and admins of its team. Other members, viewers and the roles a project defines read an
-- invitation through the API, which checks team.members.invite first and then reads on the service connection; code of
-- your own that reads team_invitations on the connection of the user, with a role that is not owner or admin, does the
-- same after its own permission check.
--
-- Nothing else changes: the insert, update and delete policies, the triggers and the functions that read the table
-- (auth_can_join_team and the claim trigger run as the owner of the function) are as they were. The helpers are called
-- as (SELECT public.helper()), the form 043 left every policy in, so each runs once per statement.
-- Idempotent: the policy is dropped and created again.

DROP POLICY IF EXISTS "invitations_select_policy" ON public."team_invitations";
CREATE POLICY "invitations_select_policy" ON public."team_invitations"
  FOR SELECT TO authenticated
  USING (
    lower(email) = (SELECT public.get_auth_user_email())
    OR "teamId" IN (
      SELECT "teamId" FROM public."team_members"
      WHERE "userId" = (SELECT public.get_auth_user_id())
      AND role IN ('owner', 'admin')
    )
  );
