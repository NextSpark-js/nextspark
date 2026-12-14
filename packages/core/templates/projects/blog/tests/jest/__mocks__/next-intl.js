/**
 * `next-intl` for the project's own tests: it ships as ESM, which this jest does not load, and the components under
 * test only need a translator. A key reads as itself, so a test can look for it.
 */
module.exports = {
  useTranslations: () => key => key,
  useLocale: () => 'en',
}
