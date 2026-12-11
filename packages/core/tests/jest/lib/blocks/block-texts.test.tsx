import { render, screen } from '@testing-library/react'
import { resolveBlockTexts } from '@/core/lib/blocks/block-texts.server'
import { BlockTextsProvider, useLocalizedText } from '@/core/hooks/useLocalizedText'

jest.mock('@nextsparkjs/registries/block-texts', () => ({
  BLOCK_TEXTS: {
    hero: { name: { en: 'Hero Section', es: 'Sección hero' }, description: { en: 'Full width', es: 'Ancho completo' } },
    faq: { name: { es: 'Preguntas', pt: 'Perguntas' } },
    a: { name: { en: 'Same', es: 'Uno' } },
    b: { name: { en: 'Same', es: 'Dos' } },
  },
}))

describe('resolveBlockTexts (#696)', () => {
  test('resolves name and description for the locale of the request, keyed by the registry text', () => {
    const es = resolveBlockTexts('es', 'en')
    expect(es['Hero Section']).toBe('Sección hero')
    expect(es['Full width']).toBe('Ancho completo')
    expect(resolveBlockTexts('es-MX', 'en')['Hero Section']).toBe('Sección hero')
  })

  test('hands over nothing for English, nor for a language the block does not list (it falls back to English)', () => {
    expect(resolveBlockTexts('en', 'en')).toEqual({})
    expect(resolveBlockTexts('de', 'en')).toEqual({})
  })

  test('a block with no English text falls back to the default locale, then to the first one; the client keeps the first', () => {
    expect(resolveBlockTexts('pt', 'es').Preguntas).toBe('Perguntas')
    expect(resolveBlockTexts('de', 'pt').Preguntas).toBe('Perguntas')
    expect(resolveBlockTexts('de').Preguntas).toBeUndefined()
  })

  test('a registry text two blocks share with different translations stays in the registry language', () => {
    expect(resolveBlockTexts('es', 'en').Same).toBeUndefined()
  })
})

describe('useLocalizedText with block texts (#696)', () => {
  function Probe() {
    const text = useLocalizedText()
    return <p data-testid="out">{[text('Hero Section'), text('Full width'), text('CTA'), text({ en: 'E', es: 'S' }), text(undefined)].join('|')}</p>
  }

  test('reads the text the server resolved, and the registry text where there is none', () => {
    render(<BlockTextsProvider value={{ 'Hero Section': 'Sección hero' }}><Probe /></BlockTextsProvider>)
    expect(screen.getByTestId('out').textContent).toBe('Sección hero|Full width|CTA|E|')
  })

  test('without a provider it is the registry text', () => {
    render(<Probe />)
    expect(screen.getByTestId('out').textContent).toBe('Hero Section|Full width|CTA|E|')
  })
})
