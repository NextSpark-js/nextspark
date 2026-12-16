/**
 * applyThemeStyles writes the light config.colors inline on <html>. In dark mode that
 * beats the `.dark` block of styles/globals.css, so a page painted dark by the theme
 * script turned light on hydration. In dark without `darkColors` nothing is written
 * inline; with `darkColors` those win; shadows follow the same rule.
 */
import { applyThemeStyles, cleanupThemeObserver } from '@nextsparkjs/core/lib/theme/theme-styles'
import type { ThemeConfig } from '@nextsparkjs/core/types/theme'

const root = document.documentElement
const prop = (name: string) => root.style.getPropertyValue(name)
const flush = () => new Promise(resolve => setTimeout(resolve, 0)) // MutationObserver callbacks are microtasks

const theme = (config: Record<string, unknown>, defaultMode?: string): ThemeConfig =>
  ({ name: 't', styles: { globals: 'globals.css' }, defaultMode, config } as unknown as ThemeConfig)

const light = { background: 'white', primary: 'red' }

beforeEach(() => {
  cleanupThemeObserver()
  root.className = ''
  root.removeAttribute('style')
})
afterAll(() => cleanupThemeObserver())

describe('applyThemeStyles colors', () => {
  it('writes config.colors in light', () => {
    applyThemeStyles(theme({ colors: light }))
    expect(prop('--background')).toBe('white')
    expect(prop('--theme-color-primary')).toBe('red')
  })

  it('writes nothing inline in dark without darkColors, so .dark decides', () => {
    root.classList.add('dark')
    applyThemeStyles(theme({ colors: light }))
    expect(prop('--background')).toBe('')
    expect(prop('--theme-color-background')).toBe('')
    expect(prop('--primary')).toBe('')
  })

  it('writes darkColors in dark when the theme declares them', () => {
    root.classList.add('dark')
    applyThemeStyles(theme({ colors: light, darkColors: { background: 'black' } }))
    expect(prop('--background')).toBe('black')
    expect(prop('--primary')).toBe('')
  })

  it('follows a live switch of the class, both ways', async () => {
    applyThemeStyles(theme({ colors: light }))
    expect(prop('--background')).toBe('white')
    root.classList.add('dark')
    await flush()
    expect(prop('--background')).toBe('')
    root.classList.remove('dark')
    await flush()
    expect(prop('--background')).toBe('white')
  })

  it('leaves no darkColors-only key behind when going back to light', async () => {
    root.classList.add('dark')
    applyThemeStyles(theme({ colors: light, darkColors: { ring: 'blue' } }))
    expect(prop('--ring')).toBe('blue')
    root.classList.remove('dark')
    await flush()
    expect(prop('--ring')).toBe('')
    expect(prop('--background')).toBe('white')
  })
})

describe('applyThemeStyles shadows, fonts and spacing', () => {
  const config = {
    shadows: { 'shadow-md': '0 1px #000' },
    fonts: { sans: 'Inter' },
    spacing: { radius: '4px' },
  }

  it('shadows are written in light and not in dark (the .dark block redefines them)', async () => {
    applyThemeStyles(theme(config))
    expect(prop('--shadow-md')).toBe('0 1px #000')
    root.classList.add('dark')
    await flush()
    expect(prop('--shadow-md')).toBe('')
    root.classList.remove('dark')
    await flush()
    expect(prop('--shadow-md')).toBe('0 1px #000')
  })

  it('fonts and spacing do not depend on the mode', () => {
    root.classList.add('dark')
    applyThemeStyles(theme(config))
    expect(prop('--font-sans')).toBe('Inter')
    expect(prop('--theme-font-sans')).toBe('Inter')
    expect(prop('--radius')).toBe('4px')
  })
})

describe("applyThemeStyles with defaultMode 'dark'", () => {
  // The palette of such a project is in config.colors and is the dark one: updating core must not drop it
  it('keeps writing colors and shadows in dark when there are no darkColors', () => {
    root.classList.add('dark')
    applyThemeStyles(theme({ colors: light, shadows: { 'shadow-md': '0 1px #000' } }, 'dark'))
    expect(prop('--background')).toBe('white')
    expect(prop('--theme-color-primary')).toBe('red')
    expect(prop('--shadow-md')).toBe('0 1px #000')
  })

  it('writes darkColors in dark when the theme declares them', () => {
    root.classList.add('dark')
    applyThemeStyles(theme({ colors: light, darkColors: { background: 'black' } }, 'dark'))
    expect(prop('--background')).toBe('black')
    expect(prop('--primary')).toBe('')
  })

  it('writes colors in light, and clears nothing on a switch back to dark', async () => {
    applyThemeStyles(theme({ colors: light }, 'dark'))
    expect(prop('--background')).toBe('white')
    root.classList.add('dark')
    await flush()
    expect(prop('--background')).toBe('white')
  })

  it.each(['light', 'system', undefined])("a %s default mode without darkColors leaves dark to the .dark block", (mode) => {
    root.classList.add('dark')
    applyThemeStyles(theme({ colors: light, shadows: { 'shadow-md': '0 1px #000' } }, mode))
    expect(prop('--background')).toBe('')
    expect(prop('--shadow-md')).toBe('')
  })
})
