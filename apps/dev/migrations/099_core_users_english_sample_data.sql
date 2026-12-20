-- Migration: 099_core_users_english_sample_data.sql
-- nextspark:sample-data
-- Description: superadmin and developer keep English in this app
--
-- Core's 091_sample_users_language_sample_data.sql gives its two users the project's default language (#641), es here,
-- and this app's demo users mix es and en on purpose. Its Cypress suite signs in as these two and
-- reads English text, so they stay en.

UPDATE "users" SET language = 'en' WHERE email IN ('superadmin@nextspark.dev', 'developer@nextspark.dev');
