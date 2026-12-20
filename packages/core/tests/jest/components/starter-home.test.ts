/**
 * #649: the home of the starter welcomes to the project by its name (it said "Welcome to Starter"), and its features
 * section shows the three features its catalog describes (it was an empty heading).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

const STARTER = path.join(__dirname, '../../../templates/projects/starter')
const LANGS = ['en', 'es', 'de', 'fr', 'it', 'pt']
const home = (lang: string) => JSON.parse(readFileSync(path.join(STARTER, 'messages', lang, 'home.json'), 'utf8'))

test.each(LANGS)('%s: the welcome takes the name of the project', (lang) => {
  const { title } = home(lang).hero
  expect(title).toContain('{appName}')
  expect(title).not.toContain('Starter')
})

test('the page passes the name of the project and lists the features', () => {
  const page = readFileSync(path.join(STARTER, 'templates/(public)/page.tsx'), 'utf8')
  expect(page.match(/t\('hero\.title', \{ appName: APP_NAME \}\)/g)).toHaveLength(2)
  expect(page).not.toContain('Feature cards would go here')
  for (const key of ['tasks', 'analytics', 'teams']) {
    expect(page).toContain(`t('features.items.${key}.title')`)
    for (const lang of LANGS) expect(typeof home(lang).features.items[key].description).toBe('string')
  }
})
