/**
 * #637: a key a locale lacks, in any layer (core, theme), is read in English, per key; the keys the locale has win.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals'

const THEME: Record<string, Record<string, unknown>> = {
  en: { fallbackTest: { title: 'Welcome', subtitle: 'Hello there' } },
  es: { fallbackTest: { title: 'Bienvenido', subtitle: 'Hola' } },
  fr: { fallbackTest: { title: 'Bienvenue' } },
}
jest.mock('@/core/lib/services/translation.service', () => ({
  TranslationService: {
    load: async (_theme: string, locale: string) => THEME[locale] ?? {},
    loadAllEntities: async () => ({}),
  },
}))
// fr core lacks `common.save`, a key the real English catalog has
jest.mock('@/core/messages/fr/index', () => ({ __esModule: true, default: { fallbackCore: { kept: 'Gardé' } } }))
jest.mock('@/core/messages/en/index', () => ({ __esModule: true, default: { fallbackCore: { kept: 'Kept', save: 'Save' } } }))

import { loadMergedTranslations } from '@/core/lib/translations/registry'

beforeEach(() => { delete (globalThis as Record<string, unknown>).__nextspark_translations_cache })

describe('loadMergedTranslations locale fallback', () => {
  test('a theme key fr lacks reads English, the key fr has keeps its text', async () => {
    const messages = await loadMergedTranslations('fr')
    expect(messages.fallbackTest).toEqual({ title: 'Bienvenue', subtitle: 'Hello there' })
  })

  test('a core key fr lacks reads English, the key fr has keeps its text', async () => {
    const messages = await loadMergedTranslations('fr')
    expect(messages.fallbackCore).toEqual({ kept: 'Gardé', save: 'Save' })
  })

  test('a complete locale is not changed by English', async () => {
    expect((await loadMergedTranslations('es')).fallbackTest).toEqual({ title: 'Bienvenido', subtitle: 'Hola' })
  })

  test('English is English', async () => {
    expect((await loadMergedTranslations('en')).fallbackTest).toEqual({ title: 'Welcome', subtitle: 'Hello there' })
  })

  test('a regional locale reads its language first, then English', async () => {
    expect((await loadMergedTranslations('fr-CA' as never)).fallbackTest).toEqual({ title: 'Bienvenue', subtitle: 'Hello there' })
  })
})
