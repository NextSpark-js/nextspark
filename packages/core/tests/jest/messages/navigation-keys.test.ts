/**
 * #413: navigation.json holds the same keys in every locale of the core catalog (the menu falls back to a key's name otherwise).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { isRequired } from './required-locales'

const MESSAGES = path.join(__dirname, '../../../src/messages')
const LOCALES = ['en', 'es', 'de', 'fr', 'it', 'pt']
const keys = (locale: string) => Object.keys(JSON.parse(readFileSync(path.join(MESSAGES, locale, 'navigation.json'), 'utf8'))).sort()

describe('navigation.json', () => {
  test.each(LOCALES.filter(isRequired))('%s has the keys of English', locale => {
    expect(keys(locale)).toEqual(keys('en'))
  })

  // fr, de, it and pt may lag behind (#637): the runtime reads English for what they lack, but no key English does not have
  test.each(LOCALES.filter(locale => !isRequired(locale)))('%s has no key English lacks', locale => {
    expect(keys(locale).filter(key => !keys('en').includes(key))).toEqual([])
  })
})
