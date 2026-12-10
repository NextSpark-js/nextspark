import { render, screen } from '@testing-library/react'
import { resolveBlockTexts } from '@/core/lib/blocks/block-texts.server'
import { BlockTextsProvider, useBlockText } from '@/core/components/dashboard/block-editor/block-texts'

jest.mock('@nextsparkjs/registries/block-texts', () => ({
  BLOCK_TEXTS: {
    hero: { name: { en: 'Hero Section', es: 'Sección hero' }, description: { en: 'Full width', es: 'Ancho completo' } },
    faq: { name: { es: 'Preguntas', pt: 'Perguntas' } },
  },
}))

describe('resolveBlockTexts (#696)', () => {
  test('resolves name and description for the locale of the request', () => {
    expect(resolveBlockTexts('es', 'en').hero).toEqual({ name: 'Sección hero', description: 'Ancho completo' })
    expect(resolveBlockTexts('es-MX', 'en').hero).toEqual({ name: 'Sección hero', description: 'Ancho completo' })
  })

  test('hands over nothing for English, nor for a language the block does not list (it falls back to English)', () => {
    expect(resolveBlockTexts('en', 'en').hero).toBeUndefined()
    expect(resolveBlockTexts('de', 'en').hero).toBeUndefined()
  })

  test('a block with no English text falls back to the default locale, then to the first one; the client keeps the first', () => {
    expect(resolveBlockTexts('pt', 'es').faq).toEqual({ name: 'Perguntas' })
    expect(resolveBlockTexts('de', 'pt').faq).toEqual({ name: 'Perguntas' })
    expect(resolveBlockTexts('de').faq).toBeUndefined()
  })

  test('a block whose text is the one the client registry keeps has no entry', () => {
    expect(Object.keys(resolveBlockTexts('es', 'en'))).toEqual(['hero'])
  })
})

describe('useBlockText (#696)', () => {
  const block = { slug: 'hero', name: 'Hero Section', description: 'Full width' }
  const plain = { slug: 'cta', name: 'CTA', description: 'Call to action' }
  function Probe() {
    const text = useBlockText()
    return <p data-testid="out">{[text(block, 'name'), text(block, 'description'), text(plain, 'name')].join('|')}</p>
  }

  test('reads the text the server resolved, and the registry text where there is none', () => {
    render(<BlockTextsProvider value={{ hero: { name: 'Sección hero' } }}><Probe /></BlockTextsProvider>)
    expect(screen.getByTestId('out').textContent).toBe('Sección hero|Full width|CTA')
  })

  test('without a provider it is the registry text', () => {
    render(<Probe />)
    expect(screen.getByTestId('out').textContent).toBe('Hero Section|Full width|CTA')
  })
})
