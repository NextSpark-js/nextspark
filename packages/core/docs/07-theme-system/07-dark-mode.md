# Dark Mode Support

The theme system includes comprehensive dark mode support through core's theme provider, system preference detection, and user preference persistence.

## Overview

Dark mode features:

- **Automatic detection** - Respects system preferences
- **Manual toggle** - User-controlled theme switching
- **Persistence** - Preferences saved to localStorage and user profile
- **Zero flicker** - Prevents flash of unstyled content (FOUC)
- **CSS Variables** - Seamless color scheme switching

## Architecture

### Theme provider

Core's `ThemeProvider` (`@nextsparkjs/core/providers/theme-provider`) manages the mode. It is adapted from `next-themes` and keeps its props, its `useTheme()` value and its blocking script, but it reads `prefers-color-scheme` at the first render in the browser, so its context does not change right after hydration. A new context value at that moment would make React render again any part of the page that has not hydrated yet, losing what the visitor typed (#371). Read the mode with core's `useTheme()`: the hook of the `next-themes` package does not see this provider and returns no theme.

```text
ThemeProvider (core/providers/theme-provider.tsx)
  ↓
Application Components
  ↓
CSS Variables (.dark class applied to <html>)
```

## Setup

### Provider Configuration

**Location:** `app/layout.tsx`

```typescript
import { ThemeProvider as NextThemeProvider } from '@nextsparkjs/core/providers/theme-provider'
import { getThemeSettings, themeProviderProps } from '@nextsparkjs/core/lib/theme/get-default-theme-mode'

export default async function RootLayout({ children }) {
  const { defaultMode, allowUserToggle, forcedThemeRoutes } = await getThemeSettings()

  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <NextThemeProvider
          attribute="class"
          // defaultTheme, plus forcedTheme and no system tracking when allowUserToggle is false (#175, #371)
          {...themeProviderProps({ defaultMode, allowUserToggle })}
          // Force a theme on the routes declared in theme.config.ts
          forcedThemeRoutes={forcedThemeRoutes}
          disableTransitionOnChange
        >
          {children}
        </NextThemeProvider>
      </body>
    </html>
  )
}
```

**Provider Props:**

| Prop | Value | Purpose |
|------|-------|---------|
| `attribute` | `"class"` | Use `.dark` class for styling |
| `defaultTheme` | `defaultMode` | Initial theme from `theme.config.ts` |
| `forcedTheme` | `defaultMode` when `allowUserToggle` is `false` | Lock the theme, ignoring localStorage and OS preference |
| `enableSystem` | `allowUserToggle` | Resolve the "System" choice whenever users can toggle |
| `forcedThemeRoutes` | `theme.config.ts` → `forcedThemeRoutes` | Force a theme on specific routes (see [Forcing a Theme per Route](#forcing-a-theme-per-route)) |
| `disableTransitionOnChange` | `true` | Prevent jarring animations |

> **Tie `enableSystem` to `allowUserToggle`.** With the toggle allowed, ThemeToggle offers "System", and without `enableSystem` that choice writes a literal `class="system"` that matches nothing (#175). With the toggle disallowed the theme is forced, and `enableSystem` must be off so the OS cannot override it (#79).

### Preventing FOUC

**`suppressHydrationWarning` attribute:**

```tsx
<html lang="en" suppressHydrationWarning>
```

**Purpose:** Prevents React hydration warnings when the theme script modifies the DOM before React loads.

## CSS Variable Strategy

### Light Mode Variables

```css
/* styles/globals.css */

:root {
  /* Background & Foreground */
  --background: 0 0% 100%;          /* White */
  --foreground: 240 10% 3.9%;       /* Near black */
  
  /* Primary */
  --primary: 240 5.9% 10%;
  --primary-foreground: 0 0% 98%;
  
  /* Secondary */
  --secondary: 240 4.8% 95.9%;
  --secondary-foreground: 240 5.9% 10%;
  
  /* ... more variables */
}
```

### Dark Mode Overrides

```css
.dark {
  /* Background & Foreground (inverted) */
  --background: 240 10% 3.9%;       /* Dark gray */
  --foreground: 0 0% 98%;           /* Off white */
  
  /* Primary (adjusted) */
  --primary: 0 0% 98%;
  --primary-foreground: 240 5.9% 10%;
  
  /* Secondary (darkened) */
  --secondary: 240 3.7% 15.9%;
  --secondary-foreground: 0 0% 98%;
  
  /* ... more dark mode variables */
}
```

### How It Works

```tsx
// Component uses CSS variables
<div className="bg-background text-foreground">
  Content
</div>

// Light mode: bg-background resolves to white
// Dark mode: .dark class applied, bg-background resolves to dark gray
```

## Theme Toggle Component

### Using the Theme Toggle

**Location:** `core/components/app/misc/ThemeToggle.tsx`

It belongs in the areas with a session (the dashboard top bar and mobile bar use it). On a public page the theme is fixed (#510), so it renders nothing there, as on any forced route.

```tsx
import { ThemeToggle } from '@nextsparkjs/core/components/app/misc/ThemeToggle'

export function Header() {
  return (
    <header>
      <nav>
        {/* Other navigation items */}
        <ThemeToggle />
      </nav>
    </header>
  )
}
```

### ThemeToggle Implementation

```typescript
'use client'

import { Moon, Sun, Monitor } from 'lucide-react'
import { useTheme } from '@nextsparkjs/core/providers/theme-provider'
import { Button } from '@nextsparkjs/core/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@nextsparkjs/core/components/ui/dropdown-menu'
import { useEffect, useState } from 'react'

export function ThemeToggle() {
  const { setTheme, theme } = useTheme()
  const [mounted, setMounted] = useState(false)
  
  // Prevent hydration mismatch
  useEffect(() => {
    setMounted(true)
  }, [])
  
  if (!mounted) {
    return (
      <Button variant="ghost" size="icon" disabled>
        <Sun className="h-5 w-5" />
      </Button>
    )
  }
  
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon">
          <Sun className="h-5 w-5 rotate-0 scale-100 transition-transform dark:-rotate-90 dark:scale-0" />
          <Moon className="absolute h-5 w-5 rotate-90 scale-0 transition-transform dark:rotate-0 dark:scale-100" />
          <span className="sr-only">Toggle theme</span>
        </Button>
      </DropdownMenuTrigger>
      
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setTheme('light')}>
          <Sun className="mr-2 h-4 w-4" />
          <span>Light</span>
        </DropdownMenuItem>
        
        <DropdownMenuItem onClick={() => setTheme('dark')}>
          <Moon className="mr-2 h-4 w-4" />
          <span>Dark</span>
        </DropdownMenuItem>
        
        <DropdownMenuItem onClick={() => setTheme('system')}>
          <Monitor className="mr-2 h-4 w-4" />
          <span>System</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
```

**Key Features:**
- Icon animation on theme change
- Three modes: light, dark, system
- Dropdown menu interface
- Accessible with keyboard navigation

## System Preference Detection

### How It Works

When `enableSystem` is true:

```text
1. Check localStorage for saved preference
2. If no preference, detect system theme
3. Listen for system theme changes
4. Update theme automatically
```

**Media Query:**

```javascript
// Automatically handled by the theme provider
window.matchMedia('(prefers-color-scheme: dark)')
```

### User Experience

| User Setting | System Setting | Result |
|--------------|----------------|--------|
| Light | Dark | Light (user preference wins) |
| Dark | Light | Dark (user preference wins) |
| System | Dark | Dark (follows system) |
| System | Light | Light (follows system) |

## Persistence

### localStorage

Theme preference is automatically saved to `localStorage`:

```javascript
// Automatically saved by the theme provider
localStorage.setItem('theme', 'dark')
```

**Key:** `theme`  
**Values:** `'light'`, `'dark'`, `'system'`

### User Profile

For logged-in users, theme preference is also saved to their profile:

```typescript
// Handled by ThemeToggle component
async function handleThemeChange(newTheme: string) {
  setTheme(newTheme)
  
  if (hasSessionHint()) { // a browser last seen signed in (lib/auth/session-hint)
    await fetch('/api/user/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meta: {
          uiPreferences: {
            theme: newTheme
          }
        }
      }),
    })
  }
}
```

**Across devices** (in the areas with a session; public pages ignore it, see [Default Theme Mode](#default-theme-mode)): the root layout renders the configured `defaultMode` and never reads the account. The server copies the saved preference into a readable cookie, `nextspark.account_theme` (`light`, `dark` or `system`; `SameSite=Lax`, scoped to the base path, `Secure` exactly when the session cookie is), and the areas with a session apply it before their first paint (#495):

- It is written whenever Better Auth issues a session, so by every sign-in method (email and password, email code, magic link, OAuth callback), from one read of the account's `uiPreferences`. An account with no saved theme expires it, so the previous account's theme does not stay behind. It is written again when the user saves a theme (`PATCH /api/user/profile` with `meta.uiPreferences.theme`), and sign-out expires it.
- Only the dashboard, superadmin and devtools read it, through the `ThemeArea` their layouts wrap their pages in (`providers/theme-area.tsx`). Public and auth pages, the root layout and its inline theme script do not change: their HTML and JavaScript are the same with or without the cookie.
- In a browser with no stored theme and on a route whose theme is not forced, the area makes the cookie's theme the stored choice: a small inline script at the top of the area applies it while a full page load is parsed, and a layout effect applies it on a client navigation into the area (the sign-in form goes from `/login` to the dashboard), before the area paints.

Precedence in the areas: a forced theme, then the stored choice (`localStorage`), then the account theme cookie, then `defaultMode`. Public pages do not use it: they have one theme, or the device's with `defaultMode: 'system'` (#510), and nothing looks the saved preference up after hydration any more. A session issued before the cookie existed gets it the next time Better Auth renews the session (`auth.session.updateAge`, a day by default); until then the area uses the stored choice or `defaultMode`.

## Default Theme Mode

### Server-Side Settings

**Function:** `getThemeSettings()`

**Location:** `core/lib/theme/get-default-theme-mode.ts`

```typescript
export async function getThemeSettings(): Promise<ThemeSettings> {
  const themeConfig = ThemeService.getByName(projectThemeName)
  const appConfig = ThemeService.getAppConfig(projectThemeName)

  // app.config.ts → ui.theme.allowUserToggle (default: true)
  const allowUserToggle = appConfig?.ui?.theme?.allowUserToggle ?? true

  // theme.config.ts → defaultMode (default: 'system') and forcedThemeRoutes
  const defaultMode = themeConfig?.defaultMode || 'system'
  const forcedThemeRoutes = themeConfig?.forcedThemeRoutes

  return { defaultMode, allowUserToggle, forcedThemeRoutes }
}
```

It reads configuration only: no session, no request data, no request back to the app. That keeps the root layout from making every page dynamic, and it costs nothing per render.

**Where the rendered theme comes from** (all applied by the theme script before first paint):

On public pages (every route outside `/dashboard`, `/devtools` and `/superadmin`, auth pages included), #510:
1. A route in `forcedThemeRoutes`, or `defaultMode` when `allowUserToggle` is `false` (forced)
2. The public theme: `defaultMode` when it is `light` or `dark`; when it is `'system'` (the default), the device's own scheme, applied by the theme script before first paint, so the page is the same prerendered HTML for everyone and the script picks the colors. The visitor's stored choice and their account's theme are not read: public pages have no theme toggle. With JavaScript turned off nothing applies the scheme and the page stays light. Set `defaultMode: 'light'` (or `'dark'`) to keep one theme for every visitor.

In the areas with a session (dashboard, devtools, superadmin):
1. A route in `forcedThemeRoutes`, or `defaultMode` when `allowUserToggle` is `false` (forced)
2. The visitor's stored choice (`localStorage`, from ThemeToggle)
3. The signed-in account's saved theme (the `nextspark.account_theme` cookie, #495)
4. Theme config `defaultMode`, falling back to `'system'` (the device's scheme)

Neither the server render nor the root layout reads the pathname for this. The root provider derives the public theme from `defaultTheme` and knows the three area prefixes itself (with the base path), so the server sends nothing more; the inline theme script compares the browser's location with them, and so does the provider's first render in the browser, which changes only what is applied to `<html>`, never what is rendered, so public pages stay static or partially prerendered. On a client navigation the area layouts tell the provider through `ThemeArea`, which wraps each area; inside it `useTheme()` answers without the public theme, so ThemeToggle shows there and stays hidden on public pages.

A signed-in user's saved preference is not read while rendering: the areas with a session apply it from a cookie, see [User Profile](#user-profile).

`getDefaultThemeMode()` still exists but is **deprecated**: it returns only `defaultMode` and drops `allowUserToggle`, which is how the root layout once ended up hardcoding `enableSystem` (#79).

## Forcing a Theme per Route

Some routes should always render in one theme no matter what the visitor prefers: auth and marketing pages in light, an embeddable widget in dark. Declare them in `theme.config.ts`:

```typescript
export const myThemeConfig: ThemeConfig = {
  // ...
  forcedThemeRoutes: {
    '/login': 'light',
    '/signup': 'light',
    '/embed': 'dark',
  },
}
```

**Matching rules:**

- Keys are route prefixes matched at segment boundaries: `'/login'` covers `/login` and `/login/verify`, but not `/login-help`.
- `'/'` matches every route.
- The longest matching prefix wins, so `'/embed/preview': 'light'` can override `'/embed': 'dark'`.
- Query strings, hashes and trailing slashes are ignored.

**How it works:** `getThemeSettings()` reads the map from the project theme and the root layout passes it to `NextThemeProvider` as `forcedThemeRoutes`. The provider (`core/providers/theme-provider.tsx`) resolves it against `usePathname()` on every render and feeds the result to its `forcedTheme` on the **single root instance**. Because the same provider renders the blocking script and hydrates, there is no light → dark → light flash, and client-side navigations into or out of a forced route switch themes without a reload.

Do **not** nest a second `ThemeProvider` or inject your own `<script>` in a nested layout for this: both fight the root provider over the same `<html>` element and produce exactly that flash.

On a forced route `useTheme().forcedTheme` is set; `setTheme()` still stores the user's choice, which applies again once they reach a non-forced route.

## useTheme Hook

### Using the Hook

```tsx
'use client'

import { useTheme } from '@nextsparkjs/core/providers/theme-provider'

export function MyComponent() {
  const { theme, setTheme, systemTheme } = useTheme()
  
  return (
    <div>
      <p>Current theme: {theme}</p>
      <p>System theme: {systemTheme}</p>
      <button onClick={() => setTheme('dark')}>
        Switch to Dark
      </button>
    </div>
  )
}
```

### Hook API

| Property | Type | Description |
|----------|------|-------------|
| `theme` | `string` | Current theme (`'light'`, `'dark'`, `'system'`) |
| `setTheme` | `function` | Change theme |
| `systemTheme` | `string` | System preference (`'light'` or `'dark'`) |
| `themes` | `string[]` | Available themes |
| `resolvedTheme` | `string` | Actual theme applied (`'light'` or `'dark'`) |

## Styling for Dark Mode

### Tailwind Dark Mode Classes

```tsx
<div className="bg-white dark:bg-gray-900 text-black dark:text-white">
  Content adapts to dark mode
</div>
```

### Using CSS Variables (Recommended)

```tsx
<div className="bg-background text-foreground">
  Automatically adapts via CSS variables
</div>
```

**Why CSS variables are better:**
- Single source of truth
- Easier theme customization
- No class duplication
- Better maintainability

### Custom Dark Mode Styles

```css
/* Component-specific dark mode */
.my-component {
  background-color: hsl(var(--background));
}

.dark .my-component {
  border: 2px solid hsl(var(--primary));
}
```

## Testing Dark Mode

### Manual Testing

```tsx
// Add test buttons in development
'use client'

import { useTheme } from '@nextsparkjs/core/providers/theme-provider'

export function ThemeDebugger() {
  const { theme, systemTheme, resolvedTheme } = useTheme()
  
  return (
    <div className="fixed bottom-4 right-4 p-4 bg-card border rounded-lg">
      <p>Theme: {theme}</p>
      <p>System: {systemTheme}</p>
      <p>Resolved: {resolvedTheme}</p>
    </div>
  )
}
```

### Automated Testing

```typescript
// tests/dark-mode.test.tsx
import { render } from '@testing-library/react'
import { ThemeProvider } from '@nextsparkjs/core/providers/theme-provider'

describe('Dark Mode', () => {
  it('applies dark class when theme is dark', () => {
    render(
      <ThemeProvider attribute="class" defaultTheme="dark">
        <div data-testid="content" className="bg-background">
          Content
        </div>
      </ThemeProvider>
    )
    
    expect(document.documentElement).toHaveClass('dark')
  })
})
```

## Common Patterns

### Conditional Rendering

```tsx
'use client'

import { useTheme } from '@nextsparkjs/core/providers/theme-provider'

export function ThemedImage() {
  const { theme } = useTheme()
  
  return (
    <img
      src={theme === 'dark' ? '/logo-dark.svg' : '/logo-light.svg'}
      alt="Logo"
    />
  )
}
```

### Dynamic Styles

```tsx
'use client'

import { useTheme } from '@nextsparkjs/core/providers/theme-provider'

export function ThemedComponent() {
  const { resolvedTheme } = useTheme()
  
  const backgroundColor = resolvedTheme === 'dark' 
    ? '#1a1a1a' 
    : '#ffffff'
  
  return (
    <div style={{ backgroundColor }}>
      Content
    </div>
  )
}
```

### Chart Color Adaptation

```tsx
'use client'

import { useTheme } from '@nextsparkjs/core/providers/theme-provider'

export function ThemedChart() {
  const { resolvedTheme } = useTheme()
  
  const colors = resolvedTheme === 'dark'
    ? ['#60a5fa', '#34d399', '#fbbf24']
    : ['#3b82f6', '#10b981', '#f59e0b']
  
  return <Chart colors={colors} />
}
```

## Accessibility

### Screen Reader Support

```tsx
<Button variant="ghost" size="icon">
  <Sun className="h-5 w-5" />
  <span className="sr-only">Toggle theme</span>
</Button>
```

### Keyboard Navigation

The ThemeToggle dropdown menu is fully keyboard accessible:
- **Tab** - Focus toggle button
- **Enter/Space** - Open menu
- **Arrow Keys** - Navigate options
- **Enter** - Select option
- **Esc** - Close menu

## Troubleshooting

### Flash of Unstyled Content

**Issue:** Brief flash of wrong theme on page load

**Solution:**

```tsx
// Add suppressHydrationWarning
<html suppressHydrationWarning>
  {children}
</html>
```

### Theme Not Persisting

**Issue:** Theme resets on page reload

**Solution:** Check localStorage:

```javascript
// In browser console
localStorage.getItem('theme')  // Should return 'light', 'dark', or 'system'
```

### Wrong Theme on First Load

**Issue:** Server and client theme mismatch

**Solution:** Ensure `mounted` check:

```tsx
const [mounted, setMounted] = useState(false)
useEffect(() => setMounted(true), [])
if (!mounted) return null
```

## Best Practices

### 1. Use CSS Variables

```tsx
// ✅ Good - Adapts automatically
<div className="bg-background text-foreground" />

// ❌ Bad - Requires dark: prefix everywhere
<div className="bg-white dark:bg-gray-900" />
```

### 2. Test Both Modes

Always test components in both light and dark mode during development.

### 3. Consider Contrast

Ensure sufficient contrast in both themes:
- Light mode: Dark text on light background
- Dark mode: Light text on dark background

### 4. Avoid Hardcoded Colors

```tsx
// ❌ Bad
<div style={{ backgroundColor: '#ffffff' }} />

// ✅ Good
<div className="bg-background" />
```

## Next Steps

1. **[Theme Registry](./08-theme-registry.md)** - Understanding the registry
2. **[Creating Custom Themes](./09-creating-custom-themes.md)** - Build your theme

---

> 💡 **Tip**: Dark mode is automatically handled by CSS variables. Focus on defining good color palettes in both `:root` and `.dark` selectors.
