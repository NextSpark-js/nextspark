/**
 * Starter Theme Configuration
 *
 * Theme visual configuration: colors, typography, spacing, and component overrides.
 * This file defines the look and feel of your theme.
 */

import type { ThemeConfig } from '@nextsparkjs/core/types/theme'

export const starterThemeConfig: ThemeConfig = {
  // ==========================================
  // BASIC IDENTIFICATION
  // ==========================================
  name: 'starter',
  displayName: 'Starter',
  version: '1.0.0',
  description: 'Minimal starter theme for NextSpark',
  author: 'NextSpark Team',

  // ==========================================
  // PLUGINS (Optional)
  // ==========================================
  plugins: [],

  // ==========================================
  // THEME MODE (Optional)
  // ==========================================
  // defaultMode: 'system',                    // 'light' | 'dark' | 'system'
  // forcedThemeRoutes: { '/login': 'light' }, // force a theme on route prefixes (longest wins)

  // ==========================================
  // STYLES CONFIGURATION
  // ==========================================
  styles: {
    // Marks the project theme as styled: the browser then applies `config.colors`, `fonts`, `spacing` and `shadows`
    // below. The stylesheet itself is always styles/globals.css (imported by the root layout); to split it, `@import` the
    // other files from it.
    globals: 'globals.css',
  },

  // ==========================================
  // THEME CONFIGURATION
  // ==========================================
  // Colors come from globals.css - no need to define here
  // This section is for typography and spacing overrides
  config: {
    // ------------------------------------------
    // TYPOGRAPHY
    // ------------------------------------------
    fonts: {
      sans: 'system-ui, -apple-system, sans-serif',
      serif: 'Georgia, serif',
      mono: 'ui-monospace, monospace',
    },

    // ------------------------------------------
    // SPACING (Border Radius)
    // ------------------------------------------
    spacing: {
      radius: '0.5rem',
      'radius-sm': 'calc(0.5rem - 4px)',
      'radius-md': 'calc(0.5rem - 2px)',
      'radius-lg': '0.5rem',
      'radius-xl': 'calc(0.5rem + 4px)',
    },
  },

  // ==========================================
  // COMPONENT OVERRIDES (Optional)
  // ==========================================
  components: {
    overrides: {
      // Override core shadcn/ui components with theme-specific versions:
      // '@nextsparkjs/core/components/ui/button': () => import('../components/overrides/Button').then(m => m.Button),
    },
    custom: {
      // Custom theme-specific components:
      // CustomHeader: () => import('../components/custom/CustomHeader').then(m => m.CustomHeader),
    },
  },
}

export default starterThemeConfig
