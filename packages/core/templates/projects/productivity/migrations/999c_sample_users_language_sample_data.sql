-- Migration: 999c_sample_users_language_sample_data.sql
-- Description: the productivity sample users take the project default language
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
    'lambda.admin@nextspark.dev',
    'lambda.member@nextspark.dev',
    'lambda.owner@nextspark.dev',
    'mu.admin@nextspark.dev',
    'mu.member@nextspark.dev',
    'mu.owner@nextspark.dev',
    'nu.admin@nextspark.dev',
    'nu.member@nextspark.dev',
    'nu.owner@nextspark.dev',
    'omicron.admin@nextspark.dev',
    'omicron.member@nextspark.dev',
    'omicron.owner@nextspark.dev',
    'pi.admin@nextspark.dev',
    'pi.member@nextspark.dev',
    'pi.owner@nextspark.dev',
    'prod_admin_member_lucas@nextspark.dev',
    'prod_member_diana@nextspark.dev',
    'prod_member_marcos@nextspark.dev',
    'prod_owner_patricia@nextspark.dev',
    'rho.admin@nextspark.dev',
    'rho.member@nextspark.dev',
    'rho.owner@nextspark.dev',
    'sigma.admin@nextspark.dev',
    'sigma.member@nextspark.dev',
    'sigma.owner@nextspark.dev',
    'tau.admin@nextspark.dev',
    'tau.member@nextspark.dev',
    'tau.owner@nextspark.dev',
    'upsilon.admin@nextspark.dev',
    'upsilon.member@nextspark.dev',
    'upsilon.owner@nextspark.dev',
    'xi.admin@nextspark.dev',
    'xi.member@nextspark.dev',
    'xi.owner@nextspark.dev'
  );
