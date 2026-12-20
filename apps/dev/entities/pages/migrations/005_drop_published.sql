-- Migration: 005_drop_published.sql
-- Description: Drop the unused "published" boolean of pages; "status" is the only publication state (#639)
-- The public read policy has used "status" since 003_add_status.sql, and nothing in the application
-- reads or writes "published". Dropping the column also drops the indexes that depend on it.
-- Idempotent: a missing table or column is not an error.

DO $$
BEGIN
  IF to_regclass('public.pages') IS NOT NULL THEN
    ALTER TABLE public.pages DROP COLUMN IF EXISTS published;
  END IF;
END $$;
