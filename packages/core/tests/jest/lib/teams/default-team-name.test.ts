/** The personal team a user gets at sign-up is named in the project's default language (#649). */
import { describe, test, expect, jest } from '@jest/globals'

let mockDefaultLocale = 'en'
jest.mock('@/core/lib/config', () => ({
  get I18N_CONFIG() { return { defaultLocale: mockDefaultLocale } },
}))

import { defaultTeamName } from '@/core/lib/teams/default-team-name'

describe('defaultTeamName', () => {
  test.each([
    ['en', "Ada's Team", 'My Team'],
    ['es', 'Equipo de Ada', 'Mi equipo'],
    ['fr', 'Équipe de Ada', 'Mon équipe'],
    ['de', 'Team von Ada', 'Mein Team'],
    ['it', 'Team di Ada', 'Il mio team'],
    ['pt', 'Equipe de Ada', 'Minha equipe'],
  ])('%s', (locale, named, anonymous) => {
    expect(defaultTeamName('Ada', locale)).toBe(named)
    expect(defaultTeamName(null, locale)).toBe(anonymous)
  })

  test('a trailing or lone space is not a name', () => {
    expect(defaultTeamName('Ada ', 'es')).toBe('Equipo de Ada')
    expect(defaultTeamName(' ', 'es')).toBe('Mi equipo')
  })

  test('a regional locale uses the text of its base language', () => {
    expect(defaultTeamName('Ada', 'es-MX')).toBe('Equipo de Ada')
    expect(defaultTeamName(null, 'pt_BR')).toBe('Minha equipe')
  })

  test('a language with no text falls back to English', () => {
    expect(defaultTeamName('Ada', 'ja')).toBe("Ada's Team")
  })

  test('the default is the language of the project', () => {
    mockDefaultLocale = 'es'
    expect(defaultTeamName('Ada')).toBe('Equipo de Ada')
    mockDefaultLocale = 'en'
  })
})
