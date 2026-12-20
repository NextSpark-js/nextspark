/**
 * Theme Type Definitions
 *
 * Central type definitions for the theme system.
 * Used across theme registry, loaders, and components.
 */

import type React from 'react'

/**
 * Theme configuration interface
 */
export interface ThemeConfig {
  name: string
  displayName: string
  version: string
  description?: string
  author?: string
  enabled?: boolean
  /** Default theme mode - controls the theme provider */
  defaultMode?: 'light' | 'dark' | 'system'
  /**
   * Force a theme on specific routes, ignoring user and system preference.
   * Keys are route prefixes matched at segment boundaries (the longest match
   * wins); values are the theme to force. The root ThemeProvider passes the
   * resolved value to the theme provider's `forcedTheme`, so the route renders with
   * that theme from the first paint and on client-side navigations.
   * @example { '/login': 'light', '/signup': 'light', '/embed': 'dark' }
   */
  forcedThemeRoutes?: Record<string, 'light' | 'dark'>
  dependencies?: string[]
  plugins?: string[]
  styles?: {
    /** Any value marks the theme as styled: the browser then applies `config.colors`, `fonts`, `spacing` and `shadows`. The stylesheet is always `styles/globals.css`, imported by the root layout. */
    globals?: string
    /** @deprecated No effect: no file is loaded from this key. `@import` the file from `styles/globals.css`. */
    components?: string
    /** @deprecated No effect: declare custom properties in `styles/globals.css`. */
    variables?: Record<string, string>
  }
  colors?: ThemeColors
  typography?: ThemeTypography
  spacing?: ThemeSpacing
  components?: Record<string, any>
  config?: Record<string, any>
  [key: string]: any  // Allow additional properties for extensibility
}

/**
 * Theme color configuration
 */
export interface ThemeColors {
  primary?: string
  secondary?: string
  accent?: string
  background?: string
  foreground?: string
  muted?: string
  border?: string
  [key: string]: string | undefined
}

/**
 * Theme typography configuration
 */
export interface ThemeTypography {
  fontFamily?: {
    sans?: string
    serif?: string
    mono?: string
  }
  fontSize?: Record<string, string>
  fontWeight?: Record<string, number>
  lineHeight?: Record<string, string>
}

/**
 * Theme spacing configuration
 */
export interface ThemeSpacing {
  unit?: number
  scale?: Record<string, string>
  radius?: Record<string, string>
}

/**
 * Component override configuration
 */
export interface ComponentOverride {
  path: string
  component: React.ComponentType<any>
  priority?: number
  [key: string]: any
}
