-- Migration: 049_users_profile_field_lengths.sql
-- Description: brings existing names and avatars within the limits every write path now applies.
--
-- The name fields and the avatar of a user go into the session cookie. Before this release Better Auth's
-- /api/auth/update-user and /api/user/profile accepted names of any length, and a very long one made every request of
-- that user's browsers too large for the server to accept, so the user could not reach the app to shorten it.
-- - "firstName" and "lastName" are cut to 100 characters, the limit of PATCH /api/v1/users/:id. Setting them fires
--   trigger_sync_user_name (002), which rebuilds "name" from them.
-- - An "image" longer than 2048 characters (the avatar URL limit) is cleared.
-- Only rows past a limit are touched, so it is a no-op on a database that has none. Idempotent.

UPDATE public."users"
SET "firstName" = left("firstName", 100),
    "lastName" = left("lastName", 100),
    image = CASE WHEN length(image) > 2048 THEN NULL ELSE image END
WHERE length("firstName") > 100
   OR length("lastName") > 100
   OR length(name) > 201
   OR length(image) > 2048;
