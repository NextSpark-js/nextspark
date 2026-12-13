/**
 * `next-intl` for the tests of the blog template's client pages: `useTranslations` answers from the template's own
 * catalog (`messages/<locale>.json`), plurals included, one translator per namespace as the real hook does.
 * Use as `jest.mock('next-intl', () => jest.requireActual('./helpers/blog-intl').blogIntl('en'))`.
 */
const path = require('path')
const { format } = jest.requireActual('../../__mocks__/next-intl-server.js')

function blogIntl(locale) {
  const messages = require(path.join(__dirname, '../../../../templates/projects/blog/messages', `${locale}.json`))
  const translators = new Map()
  const useTranslations = namespace => {
    if (!translators.has(namespace)) {
      const root = namespace.split('.').reduce((node, part) => node?.[part], messages)
      translators.set(namespace, (key, params) => {
        const value = key.split('.').reduce((node, part) => node?.[part], root)
        if (typeof value !== 'string') throw new Error(`missing key "${key}" in "${namespace}" (${locale})`)
        return format(value, params, locale)
      })
    }
    return translators.get(namespace)
  }
  return { useLocale: () => locale, useTranslations }
}

module.exports = { blogIntl }
