/**
 * Browser-only application of the current project's theme variables.
 *
 * This module deliberately has no registry or service imports. ThemeProvider
 * is mounted in the root client boundary, so one server registry import here
 * would make dashboard and development configuration reachable from every
 * public route.
 */

import type { ThemeConfig } from '../../types/theme'

let darkModeObserver: MutationObserver | null = null

function isDarkMode(): boolean {
  return typeof window !== 'undefined' && document.documentElement.classList.contains('dark')
}

/**
 * Colors and shadows are the per-mode variables. In dark mode `config.darkColors` wins
 * when the theme declares it; otherwise the property is cleared (`setProperty(name, '')`
 * removes it), so the `.dark` block of `styles/globals.css` decides. Writing the light
 * `config.colors` (or `config.shadows`) inline there would beat that block, and a page
 * painted dark by the theme script would turn light on hydration. A theme whose
 * `defaultMode` is 'dark' keeps writing its `colors` in dark: that palette is the dark one.
 */
function applyCurrentModeColors(theme: ThemeConfig): void {
  const { colors, darkColors, shadows } = theme.config ?? {}
  const { style } = document.documentElement
  const dark = isDarkMode()
  const own = theme.defaultMode === 'dark'
  const palette = dark ? darkColors ?? (own ? colors : undefined) : colors
  // setProperty(name, '') removes the property, so the key of the other mode is cleared on a switch
  for (const key in { ...colors, ...darkColors }) {
    const value = palette?.[key] ?? ''
    style.setProperty(`--${key}`, value)
    style.setProperty(`--theme-color-${key}`, value)
  }
  for (const key in shadows) style.setProperty(`--${key}`, dark && !own ? '' : shadows[key])
}

function setupDarkModeObserver(theme: ThemeConfig): void {
  if (typeof window === 'undefined') return

  darkModeObserver?.disconnect()
  darkModeObserver = null

  darkModeObserver = new MutationObserver((mutations) => {
    if (mutations.some(mutation => mutation.attributeName === 'class')) {
      applyCurrentModeColors(theme)
    }
  })
  darkModeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
}

export function applyThemeStyles(theme: ThemeConfig): void {
  if (typeof window === 'undefined') return

  try {
    const root = document.documentElement
    applyCurrentModeColors(theme)
    setupDarkModeObserver(theme)

    for (const [key, value] of Object.entries(theme.config?.fonts ?? {})) {
      root.style.setProperty(`--font-${key}`, String(value))
      root.style.setProperty(`--theme-font-${key}`, String(value))
    }
    for (const [key, value] of Object.entries(theme.config?.spacing ?? {})) {
      root.style.setProperty(`--${key}`, String(value))
    }
  } catch (error) {
    console.error('[Theme] Error applying theme styles:', error)
  }
}

export function cleanupThemeObserver(): void {
  darkModeObserver?.disconnect()
  darkModeObserver = null
}
