-- Migration: 999c_sample_users_language_sample_data.sql
-- Description: the crm sample users take the project default language
--
-- The sample data wrote 'en' as the language of its users. The migration runner hands the project's
-- default language (i18n.defaultLocale of config/app.config.ts) in nextspark.default_locale; this gives
-- those users that language (#641). It is sample data: it runs only where the sample data runs, and a
-- run that does not apply sample data does not record it either.
-- Only the users named here, and only while their language is still 'en': a language chosen in a
-- profile, or set on purpose by the sample data, stays. A project whose default language is en, or a
-- run that does not set it, changes nothing. It can run again with the same result.

UPDATE "users"
SET language = COALESCE(NULLIF(current_setting('nextspark.default_locale', true), ''), 'en'), "updatedAt" = NOW()
WHERE language = 'en'
  AND COALESCE(NULLIF(current_setting('nextspark.default_locale', true), ''), 'en') <> 'en'
  AND email IN (
    'crm_admin_sofia@nextspark.dev',
    'crm_member_laura@nextspark.dev',
    'crm_member_miguel@nextspark.dev',
    'crm_owner_roberto@nextspark.dev'
  );
