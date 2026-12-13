-- ============================================================================
-- Posts Migration: a slug is unique across the whole site (#721)
-- Blog theme: /posts/<slug> names one post. The slug was unique per author; it is
-- now unique across the whole site.
-- ============================================================================

-- A database that already has the same slug twice cannot take the index, so the
-- duplicates are renamed first. Per slug, the post that owns the public address
-- today keeps it: the one the public read picks (published, date come or empty,
-- newest first). Every other post with that slug (older ones, drafts, scheduled
-- ones) gets "<slug>-<first 8 characters of md5(id)>", so ids that share a prefix still
-- get different suffixes. No row is deleted and the address of the post that owns it
-- does not change; the renamed posts' "updatedAt" moves, by the trigger.
WITH ranked AS (
  SELECT "id",
    ROW_NUMBER() OVER (
      PARTITION BY "slug"
      ORDER BY ("status" = 'published' AND ("publishedAt" IS NULL OR "publishedAt" <= NOW())) DESC,
               "publishedAt" DESC NULLS LAST,
               "createdAt" DESC,
               "id" DESC
    ) AS "position"
  FROM "posts"
)
UPDATE "posts" p
SET "slug" = LEFT(p."slug", 240) || '-' || LEFT(MD5(p."id"), 8)
FROM ranked r
WHERE r."id" = p."id" AND r."position" > 1;

-- The site-wide rule. The per-author index is implied by it.
CREATE UNIQUE INDEX IF NOT EXISTS "posts_slug_key" ON "posts" ("slug");
DROP INDEX IF EXISTS "posts_slug_userId_idx";

COMMENT ON COLUMN "posts"."slug" IS 'URL-friendly identifier, unique across the site';
