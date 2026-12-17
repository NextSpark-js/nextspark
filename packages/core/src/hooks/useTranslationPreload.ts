/**
 * @deprecated Both hooks do nothing: translations are not fetched ahead of navigation. They are kept, with their
 * signatures, so that code which still calls them compiles; remove the calls.
 */

export function useTranslationPreload(_context: 'dashboard' | 'auth' | 'auto' = 'auto'): void {}

export function useNavigationPreload(): { preloadForRoute: (pathname: string) => Promise<void> } {
  return { preloadForRoute: async () => {} }
}
